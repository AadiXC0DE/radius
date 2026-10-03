import AppKit

/// One passive selection surface, shared by pointer and keyboard navigation.
/// Row contents and hit targets never move with the glass underneath them.
@MainActor
final class RadiusNativeOmniboxSelectionHighlight: NSView {
  private let motion: RadiusTabMotionCoordinator
  private static let motionKey = "omnibox-selection"

  init(rowClock: RadiusRowAnimationClock? = nil) {
    motion = RadiusTabMotionCoordinator(rowClock: rowClock)
    super.init(frame: .zero)
    wantsLayer = true
    layer?.cornerRadius = 11
    layer?.masksToBounds = true
    layer?.actions = ["position": NSNull(), "bounds": NSNull(),
      "backgroundColor": NSNull(), "borderColor": NSNull(), "borderWidth": NSNull()]
    isHidden = true
    setAccessibilityElement(false)
    setAccessibilityIdentifier("radius.omnibar.selection-highlight")
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  func update(frame: CGRect, color: CGColor, borderColor: CGColor, borderWidth: CGFloat,
              animated: Bool, reducedMotion: Bool) {
    let wasVisible = !isHidden
    isHidden = false
    layer?.backgroundColor = color
    layer?.borderColor = borderColor
    layer?.borderWidth = borderWidth
    motion.setFrameEased(frame, for: self, key: Self.motionKey,
      animated: animated && wasVisible,
      durationMilliseconds: RadiusNativeMotionConfiguration.interactionDurationMilliseconds,
      configuration: .radiusDefaults.respectingReducedMotion(reducedMotion),
      preserveActiveAnimation: true)
  }

  func reset() {
    motion.removeAll()
    isHidden = true
  }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    if window == nil { reset() }
  }
}
