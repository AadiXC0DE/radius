import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeTabScrollHoverTests: XCTestCase {
  private final class HoverWindow: NSWindow {
    var pointer = NSPoint(x: -100, y: -100)
    var reportsKey = true
    override var isKeyWindow: Bool { reportsKey }
    override var mouseLocationOutsideOfEventStream: NSPoint { pointer }
  }

  private func descendants(_ view: NSView) -> [NSView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }

  private func withShell(_ body: (RadiusNativeBrowserShellController, HoverWindow,
    NSView, NSScrollView, [RadiusNativeTabRowView], () -> [[String: Any]]) throws -> Void) throws {
    _ = NSApplication.shared
    let window = HoverWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 640),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let canvas = try XCTUnwrap(window.contentView)
    let source = NSView(frame: canvas.bounds)
    canvas.addSubview(source)
    let suite = "TabScrollHover.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    let state = RadiusNativeBrowserShellState(shellId: suite, activeTabId: 1,
      sidebarWidth: 340, singlePaneLayout: .init(enabled: true, targetWebContentsId: 1),
      tabs: (1...60).map { .init(tabId: $0, title: "Test tab \($0)",
        url: "https://example.test/\($0)", active: $0 == 1) },
      splitLayout: .init(slots: (1...60).map { .init(id: "slot-\($0)", root:
        .leaf(id: "cell-\($0)", tabId: $0)) }, activeSlotId: "slot-1", focusedCellId: "cell-1"))
    var intents: [[String: Any]] = []
    let controller = RadiusNativeBrowserShellController(sourceView: source, state: state,
      intentHandler: { intents.append($0) }, sidebarPreferenceStore: .init(defaults: defaults))
    controller.debugSetReducedMotion(true)
    XCTAssertTrue(controller.attach())
    canvas.layoutSubtreeIfNeeded()
    let rows = descendants(canvas).compactMap { $0 as? RadiusNativeTabRowView }
      .filter { $0.item.kind == .tab }.sorted { $0.item.tabIds[0] < $1.item.tabIds[0] }
    XCTAssertEqual(rows.count, 60)
    let scroll = try XCTUnwrap(rows[1].enclosingScrollView)
    defer {
      controller.detach(); window.close(); defaults.removePersistentDomain(forName: suite)
    }
    try body(controller, window, canvas, scroll, rows, { intents })
    XCTAssertFalse(window.isVisible, "Never show a window or move the user's pointer")
  }

  private func enter(_ row: RadiusNativeTabRowView, window: HoverWindow) throws -> NSEvent {
    window.pointer = row.convert(.init(x: 50, y: row.bounds.midY), to: nil)
    let event = try XCTUnwrap(NSEvent.enterExitEvent(with: .mouseEntered,
      location: window.pointer, modifierFlags: [], timestamp: 1,
      windowNumber: window.windowNumber, context: nil, eventNumber: 1,
      trackingNumber: 0, userData: nil))
    row.mouseEntered(with: event)
    return event
  }

  private func closeVisible(_ row: RadiusNativeTabRowView) throws -> Bool {
    let button = try XCTUnwrap(row.subviews.compactMap { $0 as? RadiusNativeTabChromeButton }.first)
    return !button.isHidden && button.alphaValue > 0.5
  }

  func testEnteringAnotherRowWithoutAnExitClearsThePreviousHover() throws {
    try withShell { _, window, _, _, rows, intents in
      let staleEvent = try enter(rows[1], window: window)
      _ = try enter(rows[2], window: window)
      XCTAssertFalse(try closeVisible(rows[1]))
      XCTAssertTrue(try closeVisible(rows[2]))
      rows[1].mouseEntered(with: staleEvent)
      XCTAssertFalse(try closeVisible(rows[1]), "Queued tracking events must use the live pointer")
      XCTAssertTrue(try closeVisible(rows[2]))
      XCTAssertFalse(intents().contains { $0["action"] as? String == "activate-tab" })
    }
  }

  func testScrollingWithAStationaryPointerTransfersHoverToExactlyOneVisibleRow() throws {
    try withShell { _, window, _, scroll, rows, _ in
      _ = try enter(rows[2], window: window)
      let pointer = window.pointer
      for offset in [38.0, 76, 190, 380, 760, 380, 38, 0] {
        scroll.contentView.scroll(to: .init(x: 0, y: offset))
        scroll.reflectScrolledClipView(scroll.contentView)
        let expected = rows.filter {
          $0.bounds.intersection($0.visibleRect).contains($0.convert(pointer, from: nil))
        }
        let hovered = try rows.filter { try closeVisible($0) }
        XCTAssertEqual(hovered.map(\.item.id), expected.map(\.item.id), "Scroll offset \(offset)")
        XCTAssertLessThanOrEqual(hovered.count, 1)
        XCTAssertEqual(window.pointer, pointer)
      }
    }
  }

  func testWindowDeactivationClearsPointerHoverWithoutChangingSelection() throws {
    try withShell { _, window, _, _, rows, _ in
      _ = try enter(rows[2], window: window)
      window.reportsKey = false
      NotificationCenter.default.post(name: NSWindow.didResignKeyNotification, object: window)
      XCTAssertFalse(try closeVisible(rows[2]))
      XCTAssertTrue(rows[0].item.active)
      XCTAssertFalse(rows[2].item.active)
    }
  }

  func testTrackingAreasAreBoundedToEachRowEvenWhenShadowsDoNotClip() throws {
    try withShell { _, _, _, scroll, rows, _ in
      for offset in [0.0, 100, 500] {
        scroll.contentView.scroll(to: .init(x: 0, y: offset))
        for row in rows {
          row.updateTrackingAreas()
          let area = try XCTUnwrap(row.trackingAreas.first { $0.owner as AnyObject? === row })
          XCTAssertFalse(area.options.contains(.inVisibleRect))
          let expected = row.bounds.intersection(row.visibleRect)
          XCTAssertEqual(area.rect, expected.isEmpty ? .zero : expected)
          XCTAssertLessThanOrEqual(area.rect.height, row.bounds.height)
        }
      }
    }
  }

  func testScrollingWhilePointerIsInPageClearsHoverAndPreservesGlassSelection() throws {
    try withShell { _, window, canvas, scroll, rows, _ in
      _ = try enter(rows[2], window: window)
      window.pointer = canvas.convert(.init(x: 700, y: 300), to: nil)
      scroll.contentView.scroll(to: .init(x: 0, y: 80))
      XCTAssertTrue(try rows.allSatisfy { try !closeVisible($0) })
      XCTAssertTrue(rows[0].isAccessibilitySelected())
      let selection = try XCTUnwrap(descendants(canvas).first {
        $0.identifier?.rawValue == "radius.tab.selection-glide.document"
      })
      XCTAssertEqual(selection.alphaValue, 1)
      XCTAssertEqual(selection.frame, rows[0].frame)
    }
  }

  func testOverlayHitsAndLateExitCannotLeaveAnOldRowHovered() throws {
    try withShell { _, window, canvas, _, rows, _ in
      let stale = try enter(rows[1], window: window)
      _ = try enter(rows[2], window: window)
      rows[1].mouseExited(with: stale)
      XCTAssertTrue(try closeVisible(rows[2]))
      let overlay = NSView(frame: rows[2].convert(rows[2].bounds, to: canvas))
      canvas.addSubview(overlay, positioned: .above, relativeTo: nil)
      rows[2].updateTrackingAreas()
      XCTAssertFalse(try closeVisible(rows[2]))
      overlay.removeFromSuperview()
      rows[2].updateTrackingAreas()
      XCTAssertTrue(try closeVisible(rows[2]))
    }
  }

  func testDetachingClearsRowHoverAndCallbacksCannotReviveIt() throws {
    try withShell { controller, window, _, _, rows, _ in
      let event = try enter(rows[2], window: window)
      controller.detach()
      XCTAssertFalse(try closeVisible(rows[2]))
      rows[2].mouseEntered(with: event)
      XCTAssertFalse(try closeVisible(rows[2]))
    }
  }

  func testPointerHoverDoesNotTakeKeyboardFocusFromAnotherRow() throws {
    try withShell { _, window, _, _, rows, _ in
      _ = try enter(rows[1], window: window)
      XCTAssertTrue(window.makeFirstResponder(rows[1]))
      _ = try enter(rows[2], window: window)
      XCTAssertTrue(window.firstResponder === rows[1])
      XCTAssertEqual(rows[1].debugBackgroundOpacity, 0, "Focus is not retained pointer hover")
      XCTAssertTrue(try closeVisible(rows[2]))
      XCTAssertTrue(rows[0].isAccessibilitySelected())
    }
  }

  func testSplitSegmentsShareRowHoverAndClearTheirOwnStaleTarget() throws {
    let window = HoverWindow(contentRect: .init(x: 0, y: 0, width: 340, height: 100),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let row = RadiusNativeTabRowView(item: .init(id: "split", kind: .tab,
      tabIds: [2, 3], groupId: nil, title: "Split", active: false, pinned: false,
      collapsed: false, segments: [2, 3].map {
        .init(id: "cell-\($0)", tabId: $0, title: "Tab \($0)", active: false,
          loading: false, audible: false, muted: false, favicons: [])
      }, frame: .init(x: 5, y: 20, width: 330, height: 34)))
    row.motionConfiguration = row.motionConfiguration.respectingReducedMotion(true)
    window.contentView?.addSubview(row)
    row.layoutSubtreeIfNeeded()
    var events: [String] = []
    row.onHoverSplitSegment = { segment, _, hovered in events.append("\(segment.tabId):\(hovered)") }
    row.onPointerHoverChanged = { [weak row, weak window] in
      row?.reconcilePointerHover(at: window?.mouseLocationOutsideOfEventStream)
    }
    _ = try enter(row, window: window)
    let second = try XCTUnwrap(row.contextMenuSourceView(forTabId: 3))
    window.pointer = second.convert(.init(x: second.bounds.midX, y: second.bounds.midY), to: nil)
    let event = try XCTUnwrap(NSEvent.enterExitEvent(with: .mouseEntered,
      location: window.pointer, modifierFlags: [], timestamp: 1, windowNumber: window.windowNumber,
      context: nil, eventNumber: 1, trackingNumber: 0, userData: nil))
    second.mouseEntered(with: event)
    row.contextMenuSourceView(forTabId: 2)?.mouseExited(with: event)
    XCTAssertEqual(events, ["2:true", "2:false", "3:true"])
    row.reconcilePointerHover(at: nil)
    XCTAssertEqual(events.last, "3:false")
    for segment in [2, 3] {
      let view = try XCTUnwrap(row.contextMenuSourceView(forTabId: segment))
      XCTAssertTrue(view.subviews.compactMap { $0 as? RadiusNativeTabChromeButton }
        .allSatisfy { $0.isHidden || $0.alphaValue < 0.01 })
    }
    XCTAssertFalse(window.isVisible)
  }
}
