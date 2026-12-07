import AppKit
import QuartzCore

/// Separate vector objects preserve their paths, materials and hit-independent
/// hover poses. No NSImage or full-scene bitmap is scaled into the empty pane.
@MainActor
final class RadiusNativeBlankPageArtworkView: NSView {
  private static let terminalRestingAngle: CGFloat = 12
  private let scene = CALayer()
  private let ground = CAGradientLayer()
  private let terminal = CALayer()
  private let folder = CALayer()
  private let terminalShadow = CALayer()
  private let folderShadow = CALayer()
  private var tracking: NSTrackingArea?
  private var accessibilityObserver: NSObjectProtocol?
  private var renderedSize: CGSize = .zero
  private var renderedScale: CGFloat = 0
  private(set) var hovered = false
  private var pointer = CGPoint.zero
  private var reducedMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
  private var sceneScale: CGFloat { min(bounds.width / 400, bounds.height / 300) }
  override var isFlipped: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    wantsLayer = true
    layer?.addSublayer(scene)
    for child in [ground, terminalShadow, terminal, folderShadow, folder] { scene.addSublayer(child) }
    ground.type = .radial
    ground.startPoint = .init(x: 0.5, y: 0.5)
    ground.endPoint = .init(x: 1, y: 1)
    ground.colors = [Self.color(0x486270, 0.12), Self.color(0x486270, 0.035), Self.color(0x486270, 0)]
    ground.locations = [0, 0.5, 1]
    setAccessibilityHidden(true)
    accessibilityObserver = NSWorkspace.shared.notificationCenter.addObserver(
      forName: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil, queue: .main
    ) { [weak self] _ in self?.setReducedMotion(NSWorkspace.shared.accessibilityDisplayShouldReduceMotion) }
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  deinit {
    if let accessibilityObserver { NSWorkspace.shared.notificationCenter.removeObserver(accessibilityObserver) }
  }

  override func viewDidChangeBackingProperties() { super.viewDidChangeBackingProperties(); needsLayout = true }
  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    needsLayout = true
    if window == nil { setHover(false, animated: false) }
  }
  override func viewDidHide() { super.viewDidHide(); setHover(false, animated: false) }
  override func setFrameSize(_ size: NSSize) { super.setFrameSize(size); needsLayout = true }

  override func updateTrackingAreas() {
    super.updateTrackingAreas()
    if let tracking { removeTrackingArea(tracking) }
    let area = NSTrackingArea(rect: .zero,
      options: [.mouseEnteredAndExited, .mouseMoved, .activeInKeyWindow, .inVisibleRect], owner: self, userInfo: nil)
    addTrackingArea(area); tracking = area
  }
  override func mouseEntered(with event: NSEvent) { setHover(true) }
  override func mouseExited(with event: NSEvent) { setHover(false) }
  override func mouseMoved(with event: NSEvent) {
    guard !bounds.isEmpty else { return }
    let point = convert(event.locationInWindow, from: nil)
    pointer = .init(x: max(-0.5, min(0.5, point.x / bounds.width - 0.5)),
      y: max(-0.5, min(0.5, point.y / bounds.height - 0.5)))
    // Pointer tracking is immediate; it is not an 80 ms delayed interaction.
    applyPose(animated: false, perspectiveOnly: true)
  }

  func setHover(_ value: Bool, animated: Bool = true) {
    hovered = value
    if !value { pointer = .zero }
    applyPose(animated: animated)
  }
  func setReducedMotion(_ value: Bool) {
    reducedMotion = value
    applyPose(animated: false)
  }

  override func layout() {
    super.layout()
    let backingScale = window?.backingScaleFactor ?? 2
    guard bounds.size != renderedSize || backingScale != renderedScale else { return }
    renderedSize = bounds.size; renderedScale = backingScale
    let s = sceneScale
    guard s > 0 else { return }
    CATransaction.begin(); CATransaction.setDisableActions(true)
    layer?.contentsScale = backingScale
    scene.bounds = .init(x: 0, y: 0, width: 400 * s, height: 300 * s)
    scene.position = .init(x: bounds.midX, y: bounds.midY)
    ground.frame = .init(x: 115 * s, y: 220 * s, width: 176 * s, height: 38 * s)
    for (object, shadow, size, units, draw) in [
      (terminal, terminalShadow, CGFloat(144), CGFloat(100), Self.drawTerminal),
      (folder, folderShadow, CGFloat(164), CGFloat(24), Self.drawFolder)
    ] {
      object.sublayers?.forEach { $0.removeFromSuperlayer() }
      object.bounds = .init(x: 0, y: 0, width: size * s, height: size * s)
      shadow.bounds = object.bounds
      // Bake size into paths. Scaling a 24-point layer into a 144-point icon
      // would simply recreate the low-resolution rasterization problem.
      let builder = RadiusNativeBlankPageVectorBuilder(layer: object, scale: size * s / units,
        contentsScale: backingScale * 2)
      draw(builder)
      shadow.shadowPath = builder.silhouette
      shadow.shadowColor = Self.color(0x263D50)
      shadow.shadowOpacity = 0.15
      shadow.shadowOffset = .init(width: 0, height: 8 * s)
      shadow.shadowRadius = 6 * s
      shadow.contentsScale = backingScale
    }
    CATransaction.commit()
    applyPose(animated: false)
  }

  private func applyPose(animated: Bool, perspectiveOnly: Bool = false) {
    let s = sceneScale, active = hovered && !reducedMotion
    var perspective = CATransform3DIdentity
    perspective.m34 = -1 / 700
    if active {
      perspective = CATransform3DRotate(perspective, -pointer.y * 7 * .pi / 180, 1, 0, 0)
      perspective = CATransform3DRotate(perspective, pointer.x * 9 * .pi / 180, 0, 1, 0)
    }
    set(scene, key: "transform", value: NSValue(caTransform3D: perspective), animated: animated && !reducedMotion)
    guard !perspectiveOnly else { return }
    for (object, shadow, center, angle, dx, dy, turn) in [
      (terminal, terminalShadow, CGPoint(x: 251, y: 125), Self.terminalRestingAngle, CGFloat(7), CGFloat(-7), CGFloat(5)),
      (folder, folderShadow, CGPoint(x: 170, y: 176), CGFloat(-10), CGFloat(-7), CGFloat(-5), CGFloat(-4))
    ] {
      let radians = angle * .pi / 180
      let position = CGPoint(x: (center.x + (active ? dx * cos(radians) - dy * sin(radians) : 0)) * s,
        y: (center.y + (active ? dx * sin(radians) + dy * cos(radians) : 0)) * s)
      let transform = CATransform3DMakeRotation((angle + (active ? turn : 0)) * .pi / 180, 0, 0, 1)
      for target in [object, shadow] {
        set(target, key: "position", value: NSValue(point: position), animated: animated && !reducedMotion)
        set(target, key: "transform", value: NSValue(caTransform3D: transform), animated: animated && !reducedMotion)
      }
    }
  }

  private func set(_ target: CALayer, key: String, value: Any, animated: Bool) {
    let animationKey = "radius.empty-state.\(key)"
    let start = target.presentation()?.value(forKeyPath: key)
      ?? (target.animation(forKey: animationKey) as? CABasicAnimation)?.fromValue
      ?? target.value(forKeyPath: key)
    CATransaction.begin(); CATransaction.setDisableActions(true)
    target.removeAnimation(forKey: animationKey)
    target.setValue(value, forKeyPath: key)
    if animated, let start {
      let animation = CABasicAnimation(keyPath: key)
      animation.fromValue = start; animation.toValue = value
      animation.duration = RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000
      animation.timingFunction = CAMediaTimingFunction(name: .easeOut)
      target.add(animation, forKey: animationKey)
    }
    CATransaction.commit()
  }

  private static func color(_ hex: UInt32, _ alpha: CGFloat = 1) -> CGColor {
    CGColor(srgbRed: CGFloat((hex >> 16) & 255) / 255,
      green: CGFloat((hex >> 8) & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: alpha)
  }
  private static func fill(_ path: CGPath, _ hex: UInt32, in c: RadiusNativeBlankPageVectorBuilder, alpha: CGFloat = 1) {
    c.shape(path, fill: color(hex, alpha))
  }
  private static func stroke(_ path: CGPath, _ hex: UInt32, width: CGFloat,
    in c: RadiusNativeBlankPageVectorBuilder, alpha: CGFloat = 1) {
    c.shape(path, fill: nil, stroke: color(hex, alpha), width: width)
  }
  private static func line(_ points: [CGPoint]) -> CGPath {
    let path = CGMutablePath(); path.addLines(between: points); return path
  }
  private static func rounded(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ r: CGFloat) -> CGPath {
    CGPath(roundedRect: .init(x: x, y: y, width: w, height: h), cornerWidth: r, cornerHeight: r, transform: nil)
  }
  private static func gradient(_ path: CGPath, colors: [UInt32], locations: [CGFloat],
    start: CGPoint, end: CGPoint, in c: RadiusNativeBlankPageVectorBuilder) {
    c.gradient(path, colors: colors.map { color($0) }, locations: locations, start: start, end: end)
  }

  static func terminalIcon(tilt: CGFloat) -> NSImage {
    let size = CGSize(width: 100, height: 100)
    return NSImage(size: size, flipped: true) { _ in
      guard let context = NSGraphicsContext.current?.cgContext else { return false }
      let object = CALayer()
      object.bounds = CGRect(origin: .zero, size: size)
      let builder = RadiusNativeBlankPageVectorBuilder(layer: object, scale: 1, contentsScale: 4)
      drawTerminal(builder)
      context.saveGState()
      context.translateBy(x: size.width / 2, y: size.height / 2)
      context.rotate(by: tilt * .pi / 180)
      context.translateBy(x: -size.width / 2, y: -size.height / 2)
      object.render(in: context)
      context.restoreGState()
      return true
    }
  }

  private static func drawTerminal(_ c: RadiusNativeBlankPageVectorBuilder) {
    fill(rounded(9, 19, 84, 70, 12), 0x97A5AF, in: c)
    let bezel = rounded(7, 13, 84, 71, 12)
    gradient(bezel, colors: [0xFFFFFF, 0xE9EEEE, 0xB2BEC6, 0xF6F8F8, 0xAAB7C0],
      locations: [0, 0.25, 0.55, 0.75, 1], start: .init(x: 7, y: 13), end: .init(x: 91, y: 84), in: c)
    stroke(bezel, 0xE9EEF2, width: 1.2, in: c)
    let screen = rounded(11, 17, 76, 62, 8.5)
    gradient(screen, colors: [0x3A4249, 0x171C21], locations: [0, 1],
      start: .init(x: 11, y: 17), end: .init(x: 71.8, y: 79), in: c)
    stroke(screen, 0x52606A, width: 0.8, in: c)
    stroke(line([.init(x: 12, y: 31), .init(x: 86, y: 31)]), 0x5B666F, width: 0.7, in: c)
    for x: CGFloat in [20, 27, 34] {
      fill(CGPath(ellipseIn: .init(x: x - 1.8, y: 22.2, width: 3.6, height: 3.6), transform: nil), 0x84909A, in: c)
    }
    stroke(line([.init(x: 25, y: 44), .init(x: 34, y: 52), .init(x: 25, y: 60)]), 0xF2F7FA, width: 3.2, in: c)
    stroke(line([.init(x: 44, y: 61), .init(x: 57, y: 61)]), 0xF2F7FA, width: 3.2, in: c)
    stroke(line([.init(x: 19, y: 18), .init(x: 78, y: 18)]), 0xFFFFFF, width: 1, in: c, alpha: 0.13)
  }

  /// Native paths and stops match shared/icons/project-folder-open.svg (24 × 24).
  private static func drawFolder(_ c: RadiusNativeBlankPageVectorBuilder) {
    let base = CGMutablePath()
    base.move(to: .init(x: 2, y: 10)); base.addLine(to: .init(x: 22, y: 10))
    base.addLine(to: .init(x: 22, y: 18.75))
    base.addCurve(to: .init(x: 19.75, y: 21), control1: .init(x: 22, y: 19.993), control2: .init(x: 20.993, y: 21))
    base.addLine(to: .init(x: 4.25, y: 21))
    base.addCurve(to: .init(x: 2, y: 18.75), control1: .init(x: 3.007, y: 21), control2: .init(x: 2, y: 19.993))
    base.closeSubpath(); fill(base, 0x125C90, in: c, alpha: 0.18)
    let back = CGMutablePath()
    back.move(to: .init(x: 2, y: 6))
    back.addCurve(to: .init(x: 4, y: 4), control1: .init(x: 2, y: 4.895), control2: .init(x: 2.895, y: 4))
    back.addLine(to: .init(x: 9.1, y: 4))
    back.addCurve(to: .init(x: 10.51, y: 4.59), control1: .init(x: 9.63, y: 4), control2: .init(x: 10.14, y: 4.21))
    back.addLine(to: .init(x: 12, y: 6)); back.addLine(to: .init(x: 20, y: 6))
    back.addCurve(to: .init(x: 22, y: 8), control1: .init(x: 21.105, y: 6), control2: .init(x: 22, y: 6.895))
    back.addLine(to: .init(x: 22, y: 18))
    back.addCurve(to: .init(x: 20, y: 20), control1: .init(x: 22, y: 19.105), control2: .init(x: 21.105, y: 20))
    back.addLine(to: .init(x: 4, y: 20))
    back.addCurve(to: .init(x: 2, y: 18), control1: .init(x: 2.895, y: 20), control2: .init(x: 2, y: 19.105))
    back.closeSubpath()
    gradient(back, colors: [0x74CFF4, 0x238CC7], locations: [0, 1],
      start: .init(x: 12, y: 3.5), end: .init(x: 12, y: 20), in: c)
    stroke(back, 0x238BBD, width: 0.6, in: c)
    let lip = CGMutablePath()
    lip.move(to: .init(x: 3, y: 6))
    lip.addCurve(to: .init(x: 4, y: 5), control1: .init(x: 3, y: 5.448), control2: .init(x: 3.448, y: 5))
    lip.addLine(to: .init(x: 8.9, y: 5))
    lip.addCurve(to: .init(x: 9.61, y: 5.29), control1: .init(x: 9.17, y: 5), control2: .init(x: 9.42, y: 5.1))
    lip.addLine(to: .init(x: 11.7, y: 7)); lip.addLine(to: .init(x: 20, y: 7))
    stroke(lip, 0xD2F2FF, width: 0.6, in: c, alpha: 0.7)
    fill(CGPath(rect: .init(x: 3.75, y: 8.25, width: 16.5, height: 8.5), transform: nil), 0x166FA8, in: c, alpha: 0.34)
    let front = CGMutablePath()
    front.move(to: .init(x: 3, y: 9.5)); front.addLine(to: .init(x: 21, y: 9.5))
    front.addCurve(to: .init(x: 22.28, y: 11.02), control1: .init(x: 21.807, y: 9.5), control2: .init(x: 22.417, y: 10.227))
    front.addLine(to: .init(x: 21.08, y: 17.92))
    front.addCurve(to: .init(x: 18.62, y: 20), control1: .init(x: 20.875, y: 19.122), control2: .init(x: 19.839, y: 20))
    front.addLine(to: .init(x: 5.38, y: 20))
    front.addCurve(to: .init(x: 2.92, y: 17.92), control1: .init(x: 4.161, y: 20), control2: .init(x: 3.125, y: 19.122))
    front.addLine(to: .init(x: 1.72, y: 11.02))
    front.addCurve(to: .init(x: 3, y: 9.5), control1: .init(x: 1.583, y: 10.227), control2: .init(x: 2.193, y: 9.5))
    front.closeSubpath()
    gradient(front, colors: [0xA1E3FB, 0x64C8F1, 0x3AABE3], locations: [0, 0.45, 1],
      start: .init(x: 12, y: 9.5), end: .init(x: 12, y: 20), in: c)
    stroke(front, 0x2B99CE, width: 0.6, in: c)
    stroke(line([.init(x: 3, y: 10.2), .init(x: 21, y: 10.2)]), 0xE0F7FF, width: 0.6, in: c, alpha: 0.85)
    stroke(line([.init(x: 5.3, y: 19.25), .init(x: 18.7, y: 19.25)]), 0x218BC4, width: 0.5, in: c, alpha: 0.35)
  }
}

@MainActor
private final class RadiusNativeBlankPageVectorBuilder {
  let layer: CALayer
  let scale: CGFloat
  let contentsScale: CGFloat
  let silhouette = CGMutablePath()
  init(layer: CALayer, scale: CGFloat, contentsScale: CGFloat) {
    self.layer = layer; self.scale = scale; self.contentsScale = contentsScale
  }
  private func scaled(_ path: CGPath) -> CGPath {
    var transform = CGAffineTransform(scaleX: scale, y: scale)
    return path.copy(using: &transform)!
  }
  func shape(_ path: CGPath, fill: CGColor?, stroke: CGColor? = nil, width: CGFloat = 0) {
    let shape = CAShapeLayer()
    shape.frame = layer.bounds; shape.path = scaled(path)
    shape.fillColor = fill; shape.strokeColor = stroke; shape.lineWidth = width * scale
    shape.lineCap = .round; shape.lineJoin = .round; shape.contentsScale = contentsScale
    layer.addSublayer(shape)
    if fill != nil { silhouette.addPath(scaled(path)) }
  }
  func gradient(_ path: CGPath, colors: [CGColor], locations: [CGFloat], start: CGPoint, end: CGPoint) {
    let gradient = CAGradientLayer(), mask = CAShapeLayer()
    gradient.frame = layer.bounds; mask.frame = layer.bounds
    mask.path = scaled(path); mask.fillColor = NSColor.black.cgColor
    mask.contentsScale = contentsScale; gradient.contentsScale = contentsScale
    gradient.mask = mask; gradient.colors = colors; gradient.locations = locations.map { NSNumber(value: Double($0)) }
    gradient.startPoint = .init(x: start.x * scale / layer.bounds.width, y: start.y * scale / layer.bounds.height)
    gradient.endPoint = .init(x: end.x * scale / layer.bounds.width, y: end.y * scale / layer.bounds.height)
    layer.addSublayer(gradient); silhouette.addPath(scaled(path))
  }
}
