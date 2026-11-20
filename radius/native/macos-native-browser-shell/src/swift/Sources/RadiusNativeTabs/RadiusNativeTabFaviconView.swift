import AppKit
import QuartzCore

/// Continuous activity uses a readable 900 ms revolution, independently of the
/// shared 80 ms duration for short interaction transitions.
enum RadiusNativeChatActivityMotion {
  static let duration: CFTimeInterval = 0.9
  static let animationKey = "radius.chat-activity"

  static func animation(epoch: CFTimeInterval) -> CABasicAnimation {
    let rotation = CABasicAnimation(keyPath: "transform.rotation.z")
    rotation.fromValue = 0
    rotation.toValue = Double.pi * 2
    rotation.duration = duration
    rotation.beginTime = epoch
    rotation.repeatCount = .infinity
    rotation.timingFunction = CAMediaTimingFunction(name: .linear)
    return rotation
  }
}

/// Favicons retain their identity while activity is presented separately.
final class RadiusNativeTabFaviconView: NSView {
  private let imageView = NSImageView()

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

  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    addSubview(imageView)
    imageView.wantsLayer = true
    imageView.layer?.masksToBounds = true
    imageView.setAccessibilityElement(false)
    setAccessibilityElement(false)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override var isFlipped: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  override func layout() {
    super.layout()
    imageView.frame = bounds
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    // Preserve the native favicon silhouette, including imported icons.
    imageView.layer?.cornerRadius = RadiusNativeFaviconFallbackResolver.resolve(
      active: false, dark: false, containerSize: min(bounds.width, bounds.height)).cornerRadius
    CATransaction.commit()
  }
}

/// Compositor-owned trailing activity; no timers, renderer frames, or repeated
/// favicon/whole-shell publications. The indicator never intercepts tab input.
final class RadiusNativeChatActivityView: NSView {
  private let activityLayer = CAShapeLayer()
  private var streaming = false
  private var reducedMotion = false
  private var epoch: CFTimeInterval = 0
  private weak var observedWindow: NSWindow?
  private weak var observedClipView: NSClipView?

  var isStreaming: Bool { streaming }
  var isAnimating: Bool { activityLayer.animation(forKey: RadiusNativeChatActivityMotion.animationKey) != nil }

  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    setAccessibilityElement(false)
    activityLayer.name = RadiusNativeChatActivityMotion.animationKey
    activityLayer.isHidden = true
    activityLayer.fillColor = nil
    activityLayer.lineCap = .round
    activityLayer.lineWidth = 1.5
    activityLayer.strokeEnd = 0.75
    layer?.addSublayer(activityLayer)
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
    activityLayer.isHidden = !streaming
    let color = dark ? NSColor.white : NSColor(srgbRed: 34 / 255, green: 32 / 255, blue: 26 / 255, alpha: 1)
    activityLayer.strokeColor = color.withAlphaComponent(0.65).cgColor
    CATransaction.commit()
    refreshAnimation()
  }

  override func layout() {
    super.layout()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    let side = max(0, min(14, bounds.width, bounds.height))
    activityLayer.bounds = CGRect(x: 0, y: 0, width: side, height: side)
    activityLayer.position = CGPoint(x: bounds.midX, y: bounds.midY)
    activityLayer.path = CGPath(ellipseIn: activityLayer.bounds.insetBy(dx: 1.5, dy: 1.5), transform: nil)
    activityLayer.contentsScale = window?.backingScaleFactor ?? 2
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
    if animate {
      if !isAnimating {
        activityLayer.add(RadiusNativeChatActivityMotion.animation(
          epoch: activityLayer.convertTime(epoch, from: nil)), forKey: RadiusNativeChatActivityMotion.animationKey)
      }
    } else {
      activityLayer.removeAnimation(forKey: RadiusNativeChatActivityMotion.animationKey)
    }
  }
}
