import AppKit
import QuartzCore

/// Continuous activity, not an interaction transition: keep the existing chat
/// SVG's 900 ms cycle and 120 ms stagger instead of flashing at the 80 ms UI
/// transition rate. Geometry and easing match createChatPageStreamingFaviconSvg.
enum RadiusNativeChatActivityMotion {
  static let duration: CFTimeInterval = 0.9
  static let stagger: CFTimeInterval = 0.12
  static let animationKey = "radius.chat-activity"

  static func animation(index: Int, epoch: CFTimeInterval) -> CAAnimationGroup {
    let bounce = CAKeyframeAnimation(keyPath: "transform.translation.y")
    bounce.values = [0, -8, 0, 0]
    bounce.keyTimes = [0, 0.35, 0.7, 1]
    bounce.timingFunctions = [
      CAMediaTimingFunction(controlPoints: 0.33, 0, 0.67, 1),
      CAMediaTimingFunction(controlPoints: 0.33, 0, 0.67, 1),
      CAMediaTimingFunction(name: .linear),
    ]
    let opacity = CAKeyframeAnimation(keyPath: "opacity")
    opacity.values = [0.45, 1, 0.45, 0.45]
    opacity.keyTimes = bounce.keyTimes
    bounce.duration = duration
    opacity.duration = duration
    let group = CAAnimationGroup()
    group.animations = [bounce, opacity]
    group.duration = duration
    group.beginTime = epoch + Double(index) * stagger
    group.repeatCount = .infinity
    group.fillMode = .backwards
    return group
  }
}

/// NSImage rasterizes SVG favicons, including their SMIL animation. Keep normal
/// favicons as images, but draw chat activity with compositor-owned dot layers.
/// No timers, renderer frames, or repeated favicon/whole-shell publications.
final class RadiusNativeTabFaviconView: NSView {
  private let imageView = NSImageView()
  private let activityLayer = CALayer()
  private let dots = (0..<3).map { _ in CAShapeLayer() }
  private var streaming = false
  private var reducedMotion = false
  private var epoch: CFTimeInterval = 0
  private weak var observedWindow: NSWindow?
  private weak var observedClipView: NSClipView?

  var image: NSImage? {
    get { imageView.image }
    set { imageView.image = newValue }
  }
  var contentTintColor: NSColor? {
    get { imageView.contentTintColor }
    set { imageView.contentTintColor = newValue }
  }
  var imageScaling: NSImageScaling {
    get { imageView.imageScaling }
    set { imageView.imageScaling = newValue }
  }
  var isStreaming: Bool { streaming }
  var isAnimating: Bool { dots.contains { $0.animation(forKey: RadiusNativeChatActivityMotion.animationKey) != nil } }

  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    addSubview(imageView)
    imageView.wantsLayer = true
    imageView.layer?.masksToBounds = true
    imageView.setAccessibilityElement(false)
    setAccessibilityElement(false)
    activityLayer.name = RadiusNativeChatActivityMotion.animationKey
    activityLayer.isHidden = true
    // The flipped NSView already provides SVG's top-down coordinates. Flipping
    // this layer again would invert the bounce, sending the dots downward.
    layer?.addSublayer(activityLayer)
    for (index, dot) in dots.enumerated() {
      dot.bounds = CGRect(x: 0, y: 0, width: 6.8, height: 6.8)
      dot.position = CGPoint(x: 8 + index * 8, y: 20)
      dot.path = CGPath(ellipseIn: dot.bounds, transform: nil)
      dot.opacity = 0.45
      activityLayer.addSublayer(dot)
    }
    NSWorkspace.shared.notificationCenter.addObserver(self,
      selector: #selector(refreshAnimation),
      name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil)
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override var isFlipped: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  deinit {
    NotificationCenter.default.removeObserver(self)
    NSWorkspace.shared.notificationCenter.removeObserver(self)
  }

  func setActivity(_ status: RadiusNativeTabFaviconStatus?, dark: Bool, reducedMotion: Bool = false) {
    let next = status == .streaming
    if next && !streaming { epoch = CACurrentMediaTime() }
    streaming = next
    self.reducedMotion = reducedMotion
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    imageView.isHidden = streaming
    activityLayer.isHidden = !streaming
    let color = dark ? NSColor.white : NSColor(srgbRed: 34 / 255, green: 32 / 255, blue: 26 / 255, alpha: 1)
    for dot in dots { dot.fillColor = color.cgColor }
    CATransaction.commit()
    refreshAnimation()
  }

  override func layout() {
    super.layout()
    imageView.frame = bounds
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    // Use the same silhouette as a missing favicon, including imported icons.
    // Only the image is clipped; streaming activity retains its full bounds.
    imageView.layer?.cornerRadius = RadiusNativeFaviconFallbackResolver.resolve(
      active: false, dark: false, containerSize: min(bounds.width, bounds.height)).cornerRadius
    activityLayer.bounds = CGRect(x: 0, y: 0, width: 32, height: 32)
    activityLayer.position = CGPoint(x: bounds.midX, y: bounds.midY)
    let scale = max(0, min(bounds.width, bounds.height)) / 32
    activityLayer.setAffineTransform(CGAffineTransform(scaleX: scale, y: scale))
    CATransaction.commit()
    refreshAnimation()
  }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    NotificationCenter.default.removeObserver(self)
    observedWindow = window
    observedClipView = enclosingScrollView?.contentView
    if let observedWindow {
      NotificationCenter.default.addObserver(self, selector: #selector(refreshAnimation),
        name: NSWindow.didChangeOcclusionStateNotification, object: observedWindow)
    }
    if let observedClipView {
      NotificationCenter.default.addObserver(self, selector: #selector(refreshAnimation),
        name: NSView.boundsDidChangeNotification, object: observedClipView)
    }
    refreshAnimation()
  }
  override func viewDidHide() { super.viewDidHide(); synchronizeAnimation(presented: false) }
  override func viewDidUnhide() { super.viewDidUnhide(); refreshAnimation() }

  @objc private func refreshAnimation() {
    synchronizeAnimation(presented: window?.isVisible == true
      && window?.occlusionState.contains(.visible) == true
      && !isHiddenOrHasHiddenAncestor && !visibleRect.isEmpty)
  }

  func synchronizeAnimation(presented: Bool) {
    let animate = streaming && presented && !reducedMotion
      && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    for (index, dot) in dots.enumerated() {
      if animate {
        if dot.animation(forKey: RadiusNativeChatActivityMotion.animationKey) == nil {
          dot.add(RadiusNativeChatActivityMotion.animation(index: index,
            epoch: dot.convertTime(epoch, from: nil)), forKey: RadiusNativeChatActivityMotion.animationKey)
        }
      } else {
        dot.removeAnimation(forKey: RadiusNativeChatActivityMotion.animationKey)
      }
    }
  }
}
