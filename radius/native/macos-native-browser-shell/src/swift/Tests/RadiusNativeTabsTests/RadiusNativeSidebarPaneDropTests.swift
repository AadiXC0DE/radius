import AppKit
import RadiusPaneKit
import XCTest
@testable import RadiusNativeTabs

@MainActor final class RadiusNativeSidebarPaneDropTests: XCTestCase {
  private func placement(width: CGFloat = 900, sourcePinned: Bool = false) -> RadiusNativeSidebarPanePlacement {
    let slot = RadiusNativeTabSlot(id: "target", root: .leaf(id: "target-cell", tabId: 2))
    let bounds = CGRect(x: 300, y: 20, width: width, height: 700)
    let state = RadiusNativeBrowserShellState(nativeRevision: 5, nativeLayoutRevision: 7,
      shellId: "test", activeTabId: 2,
      tabs: [.init(tabId: 1, title: "Source", pinned: sourcePinned), .init(tabId: 2, title: "Target")])
    return .init(state: state, slot: slot, bounds: bounds, frames: ["target-cell": bounds], source: 1)
  }
  func testAllEdgesAndCenterResolveWithoutMutatingSnapshot() throws {
    for (point, zone) in [(CGPoint(x: 320, y: 350), PaneDropZone.left),
                         (.init(x: 1180, y: 350), .right), (.init(x: 700, y: 30), .top),
                         (.init(x: 700, y: 700), .bottom), (.init(x: 700, y: 350), .center)] {
      var machine = placement()
      let original = machine.state
      let drop = try XCTUnwrap(machine.resolve(point))
      XCTAssertEqual(drop.zone, zone); XCTAssertEqual(drop.source, 1); XCTAssertEqual(drop.target, 2)
      XCTAssertEqual(drop.layoutRevision, 7); XCTAssertEqual(drop.presentationRevision, 5)
      XCTAssertTrue(machine.bounds.contains(drop.indicator))
      XCTAssertEqual(machine.state, original)
    }
  }
  func testStationarySamplesAndOnePixelBoundaryReversalsStayAccepted() throws {
    var machine = placement()
    let first = try XCTUnwrap(machine.resolve(.init(x: 520, y: 350)))
    XCTAssertEqual(first.zone, .left)
    for _ in 0..<100 {
      XCTAssertEqual(machine.resolve(.init(x: 526, y: 350)), first)
      XCTAssertEqual(machine.resolve(.init(x: 524, y: 350)), first)
    }
    XCTAssertEqual(machine.resolve(.init(x: 550, y: 350))?.zone, .center)
  }
  func testInvalidMembershipAndUndersizedEdgesAreNotDestinations() {
    var pinned = placement(sourcePinned: true)
    XCTAssertNil(pinned.resolve(.init(x: 310, y: 350)))
    var narrow = placement(width: 160)
    XCTAssertNil(narrow.resolve(.init(x: 305, y: 350)))
    XCTAssertNil(narrow.resolve(.init(x: 200, y: 350)))
  }
  func testSidebarPaneCommitCannotFallThroughToWindow() throws {
    var geometry = placement()
    let drop = try XCTUnwrap(geometry.resolve(.init(x: 320, y: 350)))
    let coordinator = RadiusNativeDragCoordinator()
    let session = try XCTUnwrap(coordinator.begin(source: .sidebar, tabIDs: [1]))
    session.prepare(); XCTAssertTrue(session.prepared())
    XCTAssertTrue(session.accept(.paneInsertion(drop)))
    XCTAssertTrue(session.claimFloating())
    XCTAssertFalse(session.beginCommit(.window))
    XCTAssertTrue(session.beginCommit(.panes))
    XCTAssertFalse(session.acceptsPointer)
    session.committed(); XCTAssertEqual(session.phase, .settling(.panes))
  }
  func testPressSelectsDragSourceOnceAndReleaseDoesNotRepeatIt() {
    let item = RadiusTabPresentationItem(id: "row", kind: .tab, tabIds: [1], groupId: nil,
      title: "Source", active: false, pinned: false, collapsed: false,
      frame: .init(x: 0, y: 0, width: 240, height: 34))
    let row = RadiusNativeTabRowView(item: item)
    var activated = 0, drags = 0
    row.onActivate = { _ in activated += 1 }
    row.onBeginDrag = { _, _ in drags += 1 }
    func event(_ type: NSEvent.EventType, _ x: CGFloat) -> NSEvent {
      NSEvent.mouseEvent(with: type, location: .init(x: x, y: 15), modifierFlags: [],
        timestamp: 0, windowNumber: 0, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!
    }
    row.mouseDown(with: event(.leftMouseDown, 40))
    XCTAssertEqual(activated, 1, "A press selects the tab at once")
    row.mouseUp(with: event(.leftMouseUp, 40))
    XCTAssertEqual(activated, 1, "The click release must not select it a second time")
    row.mouseDown(with: event(.leftMouseDown, 40))
    row.mouseDragged(with: event(.leftMouseDragged, 100))
    row.mouseUp(with: event(.leftMouseUp, 100))
    XCTAssertEqual(activated, 2); XCTAssertEqual(drags, 1)
  }
}
