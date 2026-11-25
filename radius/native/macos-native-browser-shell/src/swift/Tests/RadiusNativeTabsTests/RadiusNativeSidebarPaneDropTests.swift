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
  func testEveryPointIsASplitSideWithoutMutatingSnapshot() throws {
    // The middle of the page is the nearer side, never a whole-page swap.
    for (point, zone) in [(CGPoint(x: 320, y: 350), PaneDropZone.left),
                         (.init(x: 1180, y: 350), .right), (.init(x: 700, y: 30), .top),
                         (.init(x: 700, y: 700), .bottom), (.init(x: 700, y: 350), .left),
                         (.init(x: 800, y: 350), .right)] {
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
    // The left/right boundary is the page's vertical midline (x 750).
    let first = try XCTUnwrap(machine.resolve(.init(x: 740, y: 350)))
    XCTAssertEqual(first.zone, .left)
    for _ in 0..<100 {
      XCTAssertEqual(machine.resolve(.init(x: 751, y: 350)), first)
      XCTAssertEqual(machine.resolve(.init(x: 749, y: 350)), first)
    }
    XCTAssertEqual(machine.resolve(.init(x: 770, y: 350))?.zone, .right)
  }

  func testNoPointOnThePageIsAWholePageSwap() throws {
    var machine = placement()
    for x in stride(from: CGFloat(305), to: 1200, by: 25) {
      for y in stride(from: CGFloat(25), to: 720, by: 25) {
        let drop = try XCTUnwrap(machine.resolve(.init(x: x, y: y)))
        XCTAssertNotEqual(drop.zone, .center)
        XCTAssertLessThan(drop.indicator.width * drop.indicator.height,
          machine.bounds.width * machine.bounds.height * 0.75, "the cue shows the new pane, not the page")
      }
    }
  }

  func testSideBySideOwnsMostOfThePageAndStackedOnlyItsTopAndBottom() throws {
    // At the horizontal centre, top only wins within the top quarter of the page.
    var machine = placement()
    XCTAssertEqual(machine.resolve(.init(x: 740, y: 20 + 0.2 * 700))?.zone, .top)
    machine = placement()
    XCTAssertEqual(machine.resolve(.init(x: 740, y: 20 + 0.3 * 700))?.zone, .left)
    machine = placement()
    XCTAssertEqual(machine.resolve(.init(x: 740, y: 20 + 0.8 * 700))?.zone, .bottom)
    machine = placement()
    XCTAssertEqual(machine.resolve(.init(x: 740, y: 20 + 0.7 * 700))?.zone, .left)
  }

  func testACornerDoesNotDependOnWhichSideWasEnteredFirst() throws {
    let corner = CGPoint(x: 330, y: 40)
    var fromTop = placement()
    XCTAssertEqual(fromTop.resolve(.init(x: 700, y: 40))?.zone, .top)
    var fromLeft = placement()
    XCTAssertEqual(fromLeft.resolve(.init(x: 330, y: 350))?.zone, .left)
    XCTAssertEqual(fromTop.resolve(corner)?.zone, fromLeft.resolve(corner)?.zone)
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
