import AppKit
import RadiusBrowserBridge

/// A newly visible guest needs a presentation receipt. A continuously visible
/// guest keeps Chromium's retained frame during resize, navigation and reflow.
struct RadiusNativeViewportPresentationGate {
  struct Pane: Equatable {
    let tabID: Int
    let frame: CGRect
    var corners: NativeBrowserViewportCorners = .square
  }
  private(set) var sequence = -1
  private(set) var panes: [Pane] = []
  private(set) var presented: Set<Int> = []

  mutating func prepare(sequence: Int, panes: [Pane]) {
    presented.formIntersection(panes.map(\.tabID))
    self.sequence = sequence
    self.panes = panes
  }

  mutating func acknowledge(sequence: Int, tabID: Int) -> Bool {
    guard sequence == self.sequence, panes.contains(where: { $0.tabID == tabID }) else { return false }
    presented.insert(tabID)
    return true
  }

  var pending: [Pane] { panes.filter { !presented.contains($0.tabID) } }
}

/// Electron owns pixel coverage in the compositor transaction that installs
/// each pane's surface. AppKit only gates input until that transaction presents;
/// an opaque second cover would hide retained pixels for another display frame.
@MainActor
final class RadiusNativeViewportLoadingView: NSView {
  private let shape = CAShapeLayer()
  override var isFlipped: Bool { true }
  // Covered pages must not receive a click before their pixels are exposed.
  override func hitTest(_ point: NSPoint) -> NSView? {
    bounds.contains(convert(point, from: superview)) ? self : nil
  }
  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    layer?.masksToBounds = true
    layer?.mask = shape
    setAccessibilityElement(true)
    setAccessibilityLabel("Loading page")
    setAccessibilityIdentifier("radius.native-shell.viewport-loading")
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  func update(corners: NativeBrowserViewportCorners) {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    layer?.backgroundColor = NSColor.clear.cgColor
    shape.frame = bounds
    shape.path = RadiusNativeBrowserCardContentClip(frame: bounds, corners: corners).path(in: bounds)
  }
}
