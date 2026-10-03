import AppKit
import QuartzCore

/// Only presentation layers move. Project commands, row frames and the trailing
/// button's hit target remain unchanged throughout enter/leave/interruption.
@MainActor
final class RadiusNativeProjectHeaderHover {
  static let duration: CFTimeInterval = RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000
  private let title: NSView
  private let icon: NSView
  private let background: NSView
  private var pose: Pose?

  private struct Pose: Equatable {
    let bounds: CGRect
    let active: Bool
    let color: CGColor
  }

  init(title: NSView, icon: NSView, background: NSView) {
    self.title = title; self.icon = icon; self.background = background
    for view in [title, icon, background] { view.wantsLayer = true }
  }

  func update(bounds: CGRect, active: Bool, hoverColor: NSColor, animated: Bool, reducedMotion: Bool) {
    let next = Pose(bounds: bounds, active: active,
      color: (active ? hoverColor : hoverColor.withAlphaComponent(0)).cgColor)
    guard next != pose else {
      if reducedMotion { settle() }
      return // Layout/metadata reconciliation must not restart an ongoing hover.
    }
    let animate = animated && !reducedMotion && pose?.bounds == bounds
      && title.window != nil && !title.inLiveResize
    let targets: [(NSView, String)] = [(title, "position"), (title, "bounds.size"),
      (icon, "position"), (icon, "opacity"), (background, "backgroundColor")]
    let from = targets.map { view, property -> Any? in
      guard let layer = view.layer else { return nil }
      // A reversal before the first commit has no presentation layer yet.
      // Retain that pending animation's starting value instead of jumping to
      // its model-layer destination, which has not been shown.
      return layer.presentation()?.value(forKeyPath: property)
        ?? (layer.animation(forKey: Self.key(property)) as? CABasicAnimation)?.fromValue
        ?? layer.value(forKeyPath: property)
    }
    pose = next
    settle()
    CATransaction.begin(); CATransaction.setDisableActions(true)
    title.frame = CGRect(x: active ? 28 : 8, y: 0,
      width: max(0, bounds.width - (active ? 86 : 66)), height: bounds.height)
    icon.frame = CGRect(x: active ? 7 : 3, y: (bounds.height-16)/2, width: 16, height: 16)
    icon.layer?.opacity = active ? 1 : 0
    background.layer?.backgroundColor = next.color
    if animate {
      let now = CACurrentMediaTime()
      for (index, target) in targets.enumerated() {
        guard let layer = target.0.layer, let start = from[index],
          let end = layer.value(forKeyPath: target.1) else { continue }
        let animation = CABasicAnimation(keyPath: target.1)
        animation.fromValue = start; animation.toValue = end
        animation.duration = Self.duration
        animation.beginTime = layer.convertTime(now, from: nil)
        animation.timingFunction = target.1 == "position" || target.1 == "bounds.size"
          ? CAMediaTimingFunction(controlPoints: 0.22, 1, 0.36, 1)
          : CAMediaTimingFunction(controlPoints: 0.25, 0.1, 0.25, 1)
        layer.add(animation, forKey: Self.key(target.1))
      }
    }
    CATransaction.commit()
  }

  func reset() { settle(); pose = nil }

  private static func key(_ property: String) -> String { "radius.project-hover." + property }
  private func settle() {
    for (view, keys) in [(title, ["position", "bounds.size"]), (icon, ["position", "opacity"]),
      (background, ["backgroundColor"])] {
      for key in keys { view.layer?.removeAnimation(forKey: Self.key(key)) }
    }
  }
}
