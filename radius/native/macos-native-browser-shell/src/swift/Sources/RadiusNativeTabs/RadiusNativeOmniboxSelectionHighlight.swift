import AppKit

/// One passive selection surface, shared by pointer and keyboard navigation.
/// Row contents and hit targets never move with the glass underneath them.
@MainActor
final class RadiusNativeOmniboxSelectionHighlight: NSView {
  init() {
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

  func update(frame: CGRect, color: CGColor, borderColor: CGColor, borderWidth: CGFloat) {
    // Selection follows input immediately, without scheduling animation frames.
    self.frame = frame
    isHidden = false
    layer?.backgroundColor = color
    layer?.borderColor = borderColor
    layer?.borderWidth = borderWidth
  }

  func reset() {
    isHidden = true
  }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    if window == nil { reset() }
  }
}
