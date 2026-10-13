import AppKit
import QuartzCore

/// Keep NSView's model geometry visible for text rasterization. AppKit owns a
/// backing layer's position/transform and may reset them during layout; the
/// container's sublayerTransform is presentation-only and moves the complete
/// child backing tree, not just the page background.
@MainActor
final class RadiusNativeSpaceLayerContainer: NSView {
  override var isFlipped: Bool { true }
  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    clipsToBounds = false
    layer?.masksToBounds = false
    layer?.actions = ["sublayerTransform": NSNull()]
    setAccessibilityElement(false)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  func translateChildren(x: CGFloat) {
    layer?.sublayerTransform = CATransform3DMakeTranslation(x, 0, 0)
  }
  override func hitTest(_ point: NSPoint) -> NSView? {
    let hit = super.hitTest(point)
    return hit === self ? nil : hit
  }
}
