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

/// Browser navigation is contained in the favicon slot. Chat activity remains
/// a separate trailing affordance in RadiusNativeChatActivityView.
final class RadiusNativeTabFaviconView: NSView {
  private let imageView = NSImageView()
  private let imageMask = CAShapeLayer()
  private let ringContainer = CALayer()
  private let ring = CAShapeLayer()
  private(set) var isLoading = false
  private var reducedMotion = false
  private var epoch: CFTimeInterval = 0
  private var laidOutSize: CGSize?
  var isAnimating: Bool { ring.animation(forKey: RadiusNativeFaviconLoadingMotion.sweepKey) != nil }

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
    imageMask.fillColor = NSColor.black.cgColor
    imageView.layer?.mask = imageMask
    ringContainer.isHidden = true
    ring.fillColor = nil
    ring.lineCap = .round
    ring.strokeEnd = 0.75
    ring.name = "radius.favicon.loading-ring"
    ringContainer.addSublayer(ring)
    layer?.addSublayer(ringContainer)
    imageView.setAccessibilityElement(false)
    setAccessibilityElement(false)
    NSWorkspace.shared.notificationCenter.addObserver(self,
      selector: #selector(refreshAnimation),
      name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override var isFlipped: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  override func layout() {
    super.layout()
    guard laidOutSize != bounds.size else { return }
    laidOutSize = bounds.size
    removeReveal()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    imageView.layer?.transform = CATransform3DIdentity
    imageView.frame = bounds
    // Preserve the native favicon silhouette, including imported icons.
    imageView.layer?.cornerRadius = RadiusNativeFaviconFallbackResolver.resolve(
      active: false, dark: false, containerSize: min(bounds.width, bounds.height)).cornerRadius
    ringContainer.frame = bounds
    ring.frame = ringContainer.bounds
    let side = min(bounds.width, bounds.height)
    let stroke = side * 2/16
    ring.lineWidth = stroke
    let circle = CGRect(x: (bounds.width-side)/2+stroke/2,
      y: (bounds.height-side)/2+stroke/2, width: side-stroke, height: side-stroke)
    let path = CGMutablePath()
    path.addArc(center: CGPoint(x: circle.midX, y: circle.midY), radius: max(0,circle.width/2),
      startAngle: 0, endAngle: .pi*2, clockwise: false)
    ring.path = path
    ring.contentsScale = window?.backingScaleFactor ?? 2
    applyImageGeometry()
    CATransaction.commit()
    refreshAnimation()
  }

  func setLoading(_ loading: Bool, hasFavicon: Bool, dark: Bool, reducedMotion: Bool = false) {
    let changed = loading != isLoading
    if loading && changed { epoch = CACurrentMediaTime() }
    isLoading = loading
    self.reducedMotion = reducedMotion
    updateAppearance(dark: dark)
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    ringContainer.isHidden = !loading
    imageView.isHidden = loading && !hasFavicon
    if changed {
      removeReveal()
      applyImageGeometry()
      if !loading && !shouldReduceMotion && isPresented {
        let reveal = RadiusNativeFaviconLoadingMotion.reveal(side: min(bounds.width,bounds.height),
          from: RadiusNativeFaviconLoadingMotion.loadingScale,
          anchor: imageView.layer?.anchorPoint ?? .zero)
        imageView.layer?.add(reveal.transform, forKey: RadiusNativeFaviconLoadingMotion.revealKey)
        imageMask.add(reveal.mask, forKey: RadiusNativeFaviconLoadingMotion.revealKey)
      }
    }
    CATransaction.commit()
    refreshAnimation()
  }

  /// Page-color changes can arrive without a navigation/metadata update. Keep
  /// appearance independent of loading, clipping, Reduced Motion and phase.
  func updateAppearance(dark: Bool) {
    let color = dark ? NSColor.white : NSColor(srgbRed: 34/255, green: 32/255, blue: 26/255, alpha: 1)
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    ring.strokeColor = color.withAlphaComponent(0.65).cgColor
    CATransaction.commit()
  }

  private var shouldReduceMotion: Bool {
    reducedMotion || NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
  }
  private var isPresented: Bool {
    window?.isVisible == true && window?.occlusionState.contains(.visible) == true
      && !isHiddenOrHasHiddenAncestor && !visibleRect.isEmpty
  }
  private func applyImageGeometry() {
    let diameter = isLoading ? RadiusNativeFaviconLoadingMotion.loadingScale
      : RadiusNativeFaviconLoadingMotion.revealedDiameter
    imageView.layer?.transform = RadiusNativeFaviconLoadingMotion.imageTransform(
      side: min(bounds.width,bounds.height), scale: min(diameter,1),
      anchor: imageView.layer?.anchorPoint ?? .zero)
    imageMask.path = RadiusNativeFaviconLoadingMotion.maskPath(
      side: min(bounds.width,bounds.height), diameter: diameter)
  }
  private func removeReveal() {
    imageView.layer?.removeAnimation(forKey: RadiusNativeFaviconLoadingMotion.revealKey)
    imageMask.removeAnimation(forKey: RadiusNativeFaviconLoadingMotion.revealKey)
  }
  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    NotificationCenter.default.removeObserver(self)
    if let window {
      NotificationCenter.default.addObserver(self, selector: #selector(refreshAnimation),
        name: NSWindow.didChangeOcclusionStateNotification, object: window)
    }
    if let clip = enclosingScrollView?.contentView {
      NotificationCenter.default.addObserver(self, selector: #selector(refreshAnimation),
        name: NSView.boundsDidChangeNotification, object: clip)
    }
    refreshAnimation()
  }
  override func viewDidHide() { super.viewDidHide(); synchronizeAnimation(presented: false) }
  override func viewDidUnhide() { super.viewDidUnhide(); refreshAnimation() }
  @objc private func refreshAnimation() { synchronizeAnimation(presented: isPresented) }

  func synchronizeAnimation(presented: Bool) {
    if isLoading && presented && !shouldReduceMotion {
      if !isAnimating {
        ringContainer.add(RadiusNativeFaviconLoadingMotion.rotation(
          epoch: ringContainer.convertTime(epoch, from: nil)), forKey: RadiusNativeFaviconLoadingMotion.rotationKey)
        ring.add(RadiusNativeFaviconLoadingMotion.sweep(
          epoch: ring.convertTime(epoch, from: nil)), forKey: RadiusNativeFaviconLoadingMotion.sweepKey)
      }
    } else {
      ringContainer.removeAnimation(forKey: RadiusNativeFaviconLoadingMotion.rotationKey)
      ring.removeAnimation(forKey: RadiusNativeFaviconLoadingMotion.sweepKey)
    }
    if !presented || shouldReduceMotion { removeReveal() }
  }
  deinit {
    NotificationCenter.default.removeObserver(self)
    NSWorkspace.shared.notificationCenter.removeObserver(self)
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
