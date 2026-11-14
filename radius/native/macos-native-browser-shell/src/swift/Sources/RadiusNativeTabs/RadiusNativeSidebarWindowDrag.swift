import AppKit

/// A fail-closed input gate, not a second window-motion implementation. Once
/// accepted, AppKit/Window Server owns dragging, Spaces and completion.
enum RadiusNativeSidebarWindowDragPolicy {
  struct Context: Equatable, Sendable {
    var isPrimaryMouseDown = false
    var isControlClick = false
    var hasFiniteLocation = false
    var eventMatchesWindow = false
    var ownsBackgroundHit = false
    var ownerEnabled = false
    var viewVisible = false
    var windowVisible = false
    var windowMovable = false
    var windowMiniaturized = false
    var windowFullscreen = false
    var hasModalOrSheet = false
  }

  static func allows(_ context: Context) -> Bool {
    context.isPrimaryMouseDown && !context.isControlClick &&
      context.hasFiniteLocation && context.eventMatchesWindow &&
      context.ownsBackgroundHit && context.ownerEnabled && context.viewVisible &&
      context.windowVisible && context.windowMovable &&
      !context.windowMiniaturized && !context.windowFullscreen && !context.hasModalOrSheet
  }
}

@MainActor
enum RadiusNativeSidebarWindowDrag {
  typealias Handler = (NSView, NSEvent) -> Bool

  /// Called only by one of the explicit background receivers below. Re-hit-test
  /// the complete content tree so forwarded control/row events cannot become a
  /// window drag, including overlay scrollbars and sibling resize handles.
  static func begin(from view: NSView, event: NSEvent, ownerEnabled: Bool) -> Bool {
    guard let window = view.window, let content = window.contentView else { return false }
    let location = event.locationInWindow
    let finite = location.x.isFinite && location.y.isFinite
    var visible = !view.isHiddenOrHasHiddenAncestor
    var ancestor: NSView? = view
    while let current = ancestor {
      visible = visible && current.alphaValue.isFinite && current.alphaValue > 0.01
      ancestor = current.superview
    }
    var ownsHit = false
    if finite {
      let local = view.convert(location, from: nil)
      // hitTest takes a point in the receiver's SUPERview coordinates.
      let point = content.superview.map { $0.convert(location, from: nil) }
        ?? content.convert(location, from: nil)
      ownsHit = view.visibleRect.contains(local) && content.hitTest(point) === view
    }
    let context = RadiusNativeSidebarWindowDragPolicy.Context(
      isPrimaryMouseDown: event.type == .leftMouseDown && event.buttonNumber == 0,
      isControlClick: event.modifierFlags.contains(.control),
      hasFiniteLocation: finite,
      eventMatchesWindow: event.window === window,
      ownsBackgroundHit: ownsHit,
      ownerEnabled: ownerEnabled,
      viewVisible: visible,
      windowVisible: window.isVisible,
      windowMovable: window.isMovable,
      windowMiniaturized: window.isMiniaturized,
      windowFullscreen: window.styleMask.contains(.fullScreen),
      hasModalOrSheet: window.attachedSheet != nil || window.sheetParent != nil || NSApp.modalWindow != nil
    )
    guard RadiusNativeSidebarWindowDragPolicy.allows(context) else { return false }
    // AppKit requires the ORIGINAL mouseDown, returns immediately, and may not
    // deliver mouseUp. Retain no gesture state and do not wait for completion.
    window.performDrag(with: event)
    return true
  }
}

@MainActor
final class RadiusNativeShellMaterialView: NSView {
  var floatingCornerRadius: CGFloat = 0
  var onPresentationGeometryChanged: (() -> Void)?
  var onMouseEntered: (() -> Void)?
  var onMouseExited: (() -> Void)?
  var onBackgroundMouseDown: RadiusNativeSidebarWindowDrag.Handler?
  private var trackingAreaRef: NSTrackingArea?

  override var isFlipped: Bool { true }
  override func setFrameOrigin(_ newOrigin: NSPoint) {
    let changed = frame.origin != newOrigin
    super.setFrameOrigin(newOrigin)
    if changed { onPresentationGeometryChanged?() }
  }
  override func setFrameSize(_ newSize: NSSize) {
    let changed = frame.size != newSize
    super.setFrameSize(newSize)
    if changed { onPresentationGeometryChanged?() }
  }
  override var alphaValue: CGFloat {
    didSet { if alphaValue != oldValue { onPresentationGeometryChanged?() } }
  }
  override func hitTest(_ point: NSPoint) -> NSView? {
    if floatingCornerRadius > 0,
      !CGPath(roundedRect: bounds, cornerWidth: floatingCornerRadius,
        cornerHeight: floatingCornerRadius, transform: nil).contains(convert(point, from: superview)) {
      return nil
    }
    return super.hitTest(point)
  }
  override var mouseDownCanMoveWindow: Bool { false }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func shouldDelayWindowOrdering(for event: NSEvent) -> Bool { true }
  override func mouseDown(with event: NSEvent) {
    if onBackgroundMouseDown?(self, event) != true { super.mouseDown(with: event) }
  }

  override func updateTrackingAreas() {
    if let trackingAreaRef { removeTrackingArea(trackingAreaRef) }
    let area = NSTrackingArea(
      rect: bounds,
      options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect],
      owner: self,
      userInfo: nil
    )
    addTrackingArea(area)
    trackingAreaRef = area
    super.updateTrackingAreas()
  }

  override func mouseEntered(with event: NSEvent) { onMouseEntered?() }
  override func mouseExited(with event: NSEvent) { onMouseExited?() }
}

@MainActor
final class RadiusNativeShellDocumentView: NSView {
  var onBackgroundMouseDown: RadiusNativeSidebarWindowDrag.Handler?
  override var isFlipped: Bool { true }
  override var mouseDownCanMoveWindow: Bool { false }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func shouldDelayWindowOrdering(for event: NSEvent) -> Bool { true }
  override func mouseDown(with event: NSEvent) {
    if onBackgroundMouseDown?(self, event) != true { super.mouseDown(with: event) }
  }
  override func isAccessibilityElement() -> Bool { true }
  override func accessibilityRole() -> NSAccessibility.Role? { .list }
  override func accessibilityLabel() -> String? { "Open tabs" }
  override func accessibilityChildren() -> [Any]? {
    // The controller supplies semantic order, including pins hosted outside
    // the scroll document. Do not replace it with subview insertion order.
    super.accessibilityChildren() ?? subviews.filter { !$0.isHidden }
  }
}

/// A short document leaves a blank clip region below its final row. Preserve
/// native scrolling and hit-testing; handle only a mouseDown that hit this view.
@MainActor
final class RadiusNativeShellClipView: NSClipView {
  var onBackgroundMouseDown: RadiusNativeSidebarWindowDrag.Handler?
  override func constrainBoundsRect(_ proposedBounds: NSRect) -> NSRect {
    var constrained = super.constrainBoundsRect(proposedBounds)
    // Only the whole-space pager owns horizontal motion. A legacy scrollbar
    // or an in-flight sidebar resize can make the document wider than its
    // viewport; that must not turn individual tab rows into scrollable content.
    constrained.origin.x = 0
    return constrained
  }
  override func scroll(to newOrigin: NSPoint) {
    // Precise scrolling can apply an unconstrained origin before asking for
    // its settled bounds. Enforce the axis at the write, not one frame later.
    super.scroll(to: .init(x: 0, y: newOrigin.y))
  }
  override var mouseDownCanMoveWindow: Bool { false }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func shouldDelayWindowOrdering(for event: NSEvent) -> Bool { true }
  override func mouseDown(with event: NSEvent) {
    if onBackgroundMouseDown?(self, event) != true { super.mouseDown(with: event) }
  }
}

@MainActor
final class RadiusNativeShellScrollView: NSScrollView {
  var onBackgroundMouseDown: RadiusNativeSidebarWindowDrag.Handler?
  var onScrollInput: (() -> Void)?
  var contentHitWidth: CGFloat?
  override func scrollWheel(with event: NSEvent) {
    onScrollInput?()
    super.scrollWheel(with: event)
  }
  override func hitTest(_ point: NSPoint) -> NSView? {
    // The wider transparent clip joins moving pages; the fixed glass gutter
    // still belongs to the sidebar background for dragging and pointer input.
    if let contentHitWidth, convert(point, from: superview).x >= contentHitWidth { return nil }
    return super.hitTest(point)
  }
  // This scroller shares phased input with a MainActor-owned space pager.
  // AppKit's concurrent responsive-scrolling path must not claim that stream
  // independently. Declare the contract explicitly rather than relying on a
  // scrollWheel override to disable responsive scrolling as a side effect.
  override class var isCompatibleWithResponsiveScrolling: Bool { false }
  override var mouseDownCanMoveWindow: Bool { false }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func shouldDelayWindowOrdering(for event: NSEvent) -> Bool { true }
  override func mouseDown(with event: NSEvent) {
    if onBackgroundMouseDown?(self, event) != true { super.mouseDown(with: event) }
  }
}
