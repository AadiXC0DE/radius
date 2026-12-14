import AppKit

/// Only the existing glass ABOVE the browser card is window chrome. Never
/// infer that a blank-looking portion of a webpage is safe to steal input from.
enum RadiusNativePageTopWindowDragGeometry {
  static func frame(in bounds: CGRect, browserCard: CGRect?, windowControlsHeader: Bool = false, hidden: Bool) -> CGRect {
    guard !hidden, let card = browserCard,
      [bounds.minX, bounds.minY, bounds.width, bounds.height,
        card.minX, card.minY, card.width, card.height].allSatisfy(\.isFinite),
      !bounds.isEmpty, !card.isEmpty
    else { return .zero }
    let left = max(bounds.minX + (windowControlsHeader ? 82 : 0), card.minX)
    let right = min(bounds.maxX, card.maxX)
    let bottom = min(bounds.maxY, min(card.minY,
      bounds.minY + RadiusNativeBrowserGeometryEngine.outerInset + (windowControlsHeader ? RadiusNativeShellProtocol.windowControlsHeaderHeight : 0)))
    guard right > left, bottom > bounds.minY else { return .zero }
    return CGRect(x: left, y: bounds.minY, width: right - left, height: bottom - bounds.minY)
  }
}

/// Transparent, chrome-only receiver. The shared gate rechecks the complete
/// native hit tree before handing the original mouseDown to AppKit.
@MainActor
final class RadiusNativePageTopWindowDragView: NSView {
  var onBackgroundMouseDown: RadiusNativeSidebarWindowDrag.Handler?

  override init(frame: NSRect) {
    super.init(frame: frame)
    setAccessibilityHidden(true)
    setAccessibilityIdentifier("radius.native-shell.page-top-window-drag")
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override var isFlipped: Bool { true }
  override var mouseDownCanMoveWindow: Bool { false }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func shouldDelayWindowOrdering(for event: NSEvent) -> Bool { true }
  override func mouseDown(with event: NSEvent) {
    if onBackgroundMouseDown?(self, event) != true { super.mouseDown(with: event) }
  }
}
