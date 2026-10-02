import AppKit
import QuartzCore

struct RadiusNativeOmniboxGlowState {
  var radius: CGFloat = RadiusNativeOmniboxGlowView.restingRadius
  var spread: CGFloat = 0
  var opacity: Float = 0
}

/// Compositor-owned halo, clipped out of the card so it never fogs the glass or
/// text. Its generous paint-only gutter leaves room for the maximum bloom.
final class RadiusNativeOmniboxGlowView: NSView {
  static let gutter: CGFloat = 80
  static let restingRadius: CGFloat = 28
  static let peakRadius: CGFloat = 44
  static let peakSpread: CGFloat = 6
  static let animationKey = "radius.omnibox.actions-glow"
  let glowLayer = CALayer()
  private let outsideMask = CAShapeLayer()
  private var card = CGRect.zero
  private var cornerRadius: CGFloat = 12

  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    layer?.addSublayer(glowLayer)
    layer?.mask = outsideMask
    outsideMask.fillRule = .evenOdd
    outsideMask.fillColor = NSColor.black.cgColor
    glowLayer.shadowOffset = .zero
    setAccessibilityIdentifier("radius.omnibar.actions-glow")
    setAccessibilityElement(false)
    setAccessibilityHidden(true)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override var isFlipped: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  func update(card: CGRect, theme: RadiusNativeOmniboxPanelTheme) {
    self.card = card
    cornerRadius = theme.cornerRadius
    CATransaction.begin(); CATransaction.setDisableActions(true)
    glowLayer.frame = bounds
    glowLayer.shadowPath = path(spread: 0)
    glowLayer.shadowRadius = Self.restingRadius
    glowLayer.shadowOpacity = theme.actionsAccent == nil ? 0 : Float(theme.shadow.alpha)
    // Keep the previous hue while exiting; its model opacity is already zero.
    if let accent = theme.actionsAccent { glowLayer.shadowColor = accent.withAlpha(1).chromeCGColor }
    outsideMask.frame = bounds
    let mask = CGMutablePath()
    mask.addRect(bounds)
    mask.addPath(path(spread: 0))
    outsideMask.path = mask
    CATransaction.commit()
  }

  func capture() -> RadiusNativeOmniboxGlowState {
    let visible = glowLayer.presentation() ?? glowLayer
    let spread = ((visible.shadowPath?.boundingBoxOfPath.width ?? card.width) - card.width) / 2
    return .init(radius: visible.shadowRadius, spread: spread, opacity: visible.shadowOpacity)
  }

  func animate(from previous: RadiusNativeOmniboxGlowState, entering: Bool) {
    let targetOpacity = glowLayer.shadowOpacity
    let radius = keyframes("shadowRadius", values: [previous.radius, Self.peakRadius, Self.restingRadius])
    let spread = keyframes("shadowPath", values: [path(spread: previous.spread),
      path(spread: Self.peakSpread), path(spread: 0)])
    let opacity = keyframes("shadowOpacity", values: [previous.opacity,
      entering ? min(1, targetOpacity * 1.15) : previous.opacity * 0.65, targetOpacity])
    let group = CAAnimationGroup()
    group.animations = [radius, spread, opacity]
    group.duration = RadiusNativeOmniboxActionsMotion.duration
    glowLayer.add(group, forKey: Self.animationKey)
  }

  func settle() { glowLayer.removeAnimation(forKey: Self.animationKey) }

  func reset() {
    settle()
    CATransaction.begin(); CATransaction.setDisableActions(true)
    glowLayer.shadowOpacity = 0
    CATransaction.commit()
  }

  private func path(spread: CGFloat) -> CGPath {
    RadiusNativeOmniboxPanelPath.rounded(card.insetBy(dx: -spread, dy: -spread), radius: cornerRadius + spread)
  }

  private func keyframes(_ key: String, values: [Any]) -> CAKeyframeAnimation {
    let animation = CAKeyframeAnimation(keyPath: key)
    animation.values = values
    animation.keyTimes = [0, 0.55, 1]
    animation.timingFunctions = [.init(name: .easeOut), .init(name: .easeInEaseOut)]
    animation.duration = RadiusNativeOmniboxActionsMotion.duration
    return animation
  }
}
