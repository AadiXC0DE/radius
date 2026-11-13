import AppKit
import QuartzCore

/// A passive trailing-edge affordance. It never participates in hit testing
/// or presents the draft until the gesture's release has been accepted.
final class RadiusNativeSpaceCreationEdgeView: NSView {
  private let glow = CAGradientLayer()
  private let indicator = NSView()
  private let circle = CAShapeLayer()
  private let progressRing = CAShapeLayer()
  private let plus = CAShapeLayer()
  private var excess: CGFloat = 0
  private var dark = false
  private var accent = NSColor.controlAccentColor
  private var armed = false
  var reducedMotion = false
  override var isFlipped: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    layer?.masksToBounds = true
    layer?.addSublayer(glow)
    indicator.wantsLayer = true
    indicator.layer?.addSublayer(circle)
    indicator.layer?.addSublayer(progressRing)
    indicator.layer?.addSublayer(plus)
    circle.name = "creation.fill"
    progressRing.name = "creation.progress"
    plus.name = "creation.plus"
    indicator.setAccessibilityElement(false)
    addSubview(indicator)
    glow.type = .radial
    glow.startPoint = .init(x: 0.5, y: 0.5)
    glow.endPoint = .init(x: 0, y: 1)
    progressRing.fillColor = NSColor.clear.cgColor
    progressRing.lineWidth = 2.5
    progressRing.lineCap = .round
    plus.fillColor = NSColor.clear.cgColor
    plus.lineWidth = 2
    plus.lineCap = .round
    setAccessibilityHidden(true)
    isHidden = true
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  static func themeAccent(look: RadiusNativeSpaceLook?, fallback: NSColor) -> NSColor {
    guard let look, look.valid, let color = look.colors.first else { return fallback }
    return NSColor.radiusHex(color.hex, fallback: fallback)
  }

  func update(excess: CGFloat, dark: Bool, accent: NSColor) {
    let wasArmed = armed
    self.excess = max(0, excess); self.dark = dark; self.accent = accent
    armed = excess >= RadiusNativeSpaceCreationOverdrag.activationDistance
    isHidden = excess <= 0
    layoutCue()
    if !armed || reducedMotion { indicator.layer?.removeAnimation(forKey: "creation-armed") }
    if armed && !wasArmed, !reducedMotion, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
      let bounce = CAKeyframeAnimation(keyPath: "transform.scale")
      bounce.values = [1, 1.15, 1]
      bounce.keyTimes = [0, 0.5, 1]
      bounce.duration = RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000
      indicator.layer?.add(bounce, forKey: "creation-armed")
    }
  }
  override func layout() { super.layout(); layoutCue() }

  private func layoutCue() {
    let reveal = min(1, excess / RadiusNativeSpaceCreationOverdrag.revealDistance)
    let progress = min(1, excess / RadiusNativeSpaceCreationOverdrag.activationDistance)
    CATransaction.begin(); CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    // Arc's 30pt plus/ring travels from just outside the trailing edge to a
    // 12pt inset. Every sample is applied directly, including reversals.
    indicator.frame = CGRect(x: bounds.maxX + 5 - 47 * reveal,
      y: bounds.midY - 15, width: 30, height: 30)
    let rect = CGRect(x: 0, y: 0, width: 30, height: 30)
    // Keep the radial source on the page side of the clipping edge. The
    // sidebar sees its falloff emerging from behind the browser card.
    glow.frame = CGRect(x: (bounds.maxX - 10) * (1 - reveal) + 12, y: 0,
      width: bounds.width * 2, height: bounds.height)
    glow.colors = [accent.withAlphaComponent(0.22).cgColor, accent.withAlphaComponent(0).cgColor]
    glow.opacity = Float(reveal)
    circle.path = CGPath(ellipseIn: rect, transform: nil)
    let ink = (accent.blended(withFraction: 0.25, of: dark ? .white : .black) ?? accent)
      .usingColorSpace(.sRGB) ?? accent
    circle.fillColor = ink.withAlphaComponent(0.12 * reveal).cgColor
    let path = CGMutablePath()
    path.addArc(center: .init(x: rect.midX, y: rect.midY), radius: armed ? 1.25 : 13.75,
      startAngle: -.pi / 2, endAngle: .pi * 1.5, clockwise: false)
    progressRing.path = path
    progressRing.lineWidth = armed ? 27.5 : 2.5
    progressRing.strokeColor = ink.withAlphaComponent((armed ? 1 : 0.8) * reveal).cgColor
    progressRing.strokeEnd = progress
    // Draw around the same geometric center as the ring; SF Symbols carry
    // alignment padding that NSImageView can include in its centering.
    let plusPath = CGMutablePath()
    plusPath.move(to: .init(x: rect.midX - 7, y: rect.midY))
    plusPath.addLine(to: .init(x: rect.midX + 7, y: rect.midY))
    plusPath.move(to: .init(x: rect.midX, y: rect.midY - 7))
    plusPath.addLine(to: .init(x: rect.midX, y: rect.midY + 7))
    plus.path = plusPath
    func linear(_ channel: CGFloat) -> CGFloat {
      channel <= 0.04045 ? channel / 12.92 : pow((channel + 0.055) / 1.055, 2.4)
    }
    let rgb = ink.usingColorSpace(.sRGB) ?? .black
    let luminance = 0.2126 * linear(rgb.redComponent) + 0.7152 * linear(rgb.greenComponent)
      + 0.0722 * linear(rgb.blueComponent)
    let foreground: NSColor = (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? .black : .white
    plus.strokeColor = (armed ? foreground : ink).cgColor
    plus.opacity = Float(reveal)
  }
}
