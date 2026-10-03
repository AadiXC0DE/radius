import CoreGraphics
import XCTest
@testable import RadiusNativeTabs

final class RadiusDragAutoscrollTests: XCTestCase {
  private let size = CGSize(width: 240, height: 400)

  private func scrolling(y: CGFloat) throws -> RadiusDragAutoscrollState {
    var state = RadiusDragAutoscrollState()
    state.update(point: CGPoint(x: 100, y: y), viewportSize: size)
    XCTAssertTrue(state.delayElapsed(token: try XCTUnwrap(state.pendingToken)))
    return state
  }

  func testEdgeBoundsAndMinimumViewportAreExplicit() {
    for y: CGFloat in [0, 60, 340, 399] {
      var state = RadiusDragAutoscrollState()
      state.update(point: CGPoint(x: 100, y: y), viewportSize: size)
      XCTAssertNotNil(state.pendingToken)
      XCTAssertNil(state.pointsPerDeliveredTick)
    }
    for y: CGFloat in [-1, 61, 200, 339, 400] {
      var state = RadiusDragAutoscrollState()
      state.update(point: CGPoint(x: 100, y: y), viewportSize: size)
      XCTAssertEqual(state.phase, .idle)
    }
    for height: CGFloat in [0, 100, 240] {
      var state = RadiusDragAutoscrollState()
      state.update(point: CGPoint(x: 100, y: 10), viewportSize: CGSize(width: 240, height: height))
      XCTAssertEqual(state.phase, .idle)
    }
    var state = RadiusDragAutoscrollState()
    state.update(point: CGPoint(x: 100, y: 10), viewportSize: CGSize(width: 240, height: 240.1))
    XCTAssertNotNil(state.pendingToken)
    XCTAssertEqual(RadiusDragAutoscrollState.delay, .milliseconds(250))
  }

  func testInvalidCoordinatesAndHorizontalExitCancel() throws {
    for point in [CGPoint(x: -1, y: 10), CGPoint(x: 240, y: 10),
                  CGPoint(x: CGFloat.nan, y: 10), CGPoint(x: 100, y: CGFloat.infinity)] {
      var state = try scrolling(y: 10)
      state.update(point: point, viewportSize: size)
      XCTAssertEqual(state.phase, .idle)
    }
  }

  func testSameEdgeUpdatesKeepDeadlineAndResumeAtLatestPoint() throws {
    var state = RadiusDragAutoscrollState()
    state.update(point: CGPoint(x: 100, y: 50), viewportSize: size)
    let token = try XCTUnwrap(state.pendingToken)
    for y in stride(from: 49, through: 20, by: -1) {
      state.update(point: CGPoint(x: 100, y: y), viewportSize: size)
      XCTAssertEqual(state.pendingToken, token)
    }
    XCTAssertTrue(state.delayElapsed(token: token))
    XCTAssertEqual(state.phase, .scrolling(region: .top,
      initialPoint: CGPoint(x: 100, y: 20), speed: -1))
    XCTAssertFalse(state.delayElapsed(token: token))
  }

  func testChangingEdgeCancelsBeforeASeparateNewEntry() throws {
    var state = RadiusDragAutoscrollState()
    state.update(point: CGPoint(x: 100, y: 50), viewportSize: size)
    let old = try XCTUnwrap(state.pendingToken)
    state.update(point: CGPoint(x: 100, y: 350), viewportSize: size)
    XCTAssertEqual(state.phase, .idle)
    XCTAssertFalse(state.delayElapsed(token: old))
    state.update(point: CGPoint(x: 100, y: 350), viewportSize: size)
    let new = try XCTUnwrap(state.pendingToken)
    XCTAssertNotEqual(old, new)
    XCTAssertFalse(state.delayElapsed(token: old))
    XCTAssertTrue(state.delayElapsed(token: new))
    XCTAssertEqual(state.pointsPerDeliveredTick, 1)
  }

  func testTopSpeedIsPerDeliveredTickAndSaturatesAtFourOutwardPoints() throws {
    var state = try scrolling(y: 50)
    for (y, speed): (CGFloat, CGFloat) in [(50, -1), (49, -2.75), (48, -4.5), (46, -8), (5, -8)] {
      state.update(point: CGPoint(x: 100, y: y), viewportSize: size)
      XCTAssertEqual(try XCTUnwrap(state.pointsPerDeliveredTick), speed, accuracy: 0.0001)
    }
    // No wall-clock argument exists; repeated delivered callbacks use the same
    // displacement instead of adding time catch-up bursts after a stalled frame.
    XCTAssertEqual((0..<3).reduce(CGFloat.zero) { result, _ in
      result + (state.pointsPerDeliveredTick ?? 0)
    }, -24)
  }

  func testBottomSpeedHasTheOppositeSign() throws {
    var state = try scrolling(y: 350)
    for (y, speed): (CGFloat, CGFloat) in [(350, 1), (351, 2.75), (352, 4.5), (354, 8), (399, 8)] {
      state.update(point: CGPoint(x: 100, y: y), viewportSize: size)
      XCTAssertEqual(try XCTUnwrap(state.pointsPerDeliveredTick), speed, accuracy: 0.0001)
    }
  }

  func testInwardRetreatBoundaryIsTwentyPointsAndDoesNotRebase() throws {
    var top = try scrolling(y: 20)
    top.update(point: CGPoint(x: 100, y: 40), viewportSize: size)
    XCTAssertEqual(top.pointsPerDeliveredTick, -1)
    top.update(point: CGPoint(x: 100, y: 41), viewportSize: size)
    XCTAssertEqual(top.phase, .idle)
    var bottom = try scrolling(y: 380)
    bottom.update(point: CGPoint(x: 100, y: 360), viewportSize: size)
    XCTAssertEqual(bottom.pointsPerDeliveredTick, 1)
    bottom.update(point: CGPoint(x: 100, y: 359), viewportSize: size)
    XCTAssertEqual(bottom.phase, .idle)
  }

  func testLiveScrollCancelsWaitAndEndDoesNotRestartIt() throws {
    var state = RadiusDragAutoscrollState()
    state.update(point: CGPoint(x: 100, y: 20), viewportSize: size)
    let token = try XCTUnwrap(state.pendingToken)
    state.liveScrollBegan()
    XCTAssertFalse(state.delayElapsed(token: token))
    state.update(point: CGPoint(x: 100, y: 20), viewportSize: size)
    XCTAssertEqual(state.phase, .idle)
    state.liveScrollEnded()
    XCTAssertEqual(state.phase, .idle)
    state.update(point: CGPoint(x: 100, y: 20), viewportSize: size)
    XCTAssertNotNil(state.pendingToken)
  }

  func testCancelAndResizeCannotResurrectAStaleTask() throws {
    var state = RadiusDragAutoscrollState()
    state.update(point: CGPoint(x: 100, y: 20), viewportSize: size)
    let token = try XCTUnwrap(state.pendingToken)
    state.cancel()
    XCTAssertFalse(state.delayElapsed(token: token))
    state = try scrolling(y: 350)
    state.update(point: CGPoint(x: 100, y: 350), viewportSize: CGSize(width: 240, height: 240))
    XCTAssertEqual(state.phase, .idle)
  }

  private func item(_ id: Int, y: CGFloat, kind: RadiusTabPresentationKind = .tab) -> RadiusTabPresentationItem {
    RadiusTabPresentationItem(id: "row:\(id)", kind: kind, tabIds: [id],
      groupId: kind == .groupHeader ? "group:\(id)" : nil, title: "Tab \(id)",
      active: id == 1, pinned: kind == .pinnedTab, collapsed: false,
      frame: CGRect(x: 8, y: y, width: 220, height: 30))
  }

  func testOnlyDocumentGeometryMovesAndStableIdentityOrderIsPreserved() {
    let original = [item(1, y: 10, kind: .pinnedTab), item(2, y: 100), item(3, y: 140, kind: .groupHeader)]
    let ids = Set(["row:2", "row:3"])
    let moved = RadiusDragScrollGeometry.translated(original, by: CGPoint(x: 0, y: -40), documentIDs: ids)
    XCTAssertEqual(moved.map(\.id), original.map(\.id))
    XCTAssertEqual(moved.map(\.tabIds), original.map(\.tabIds))
    XCTAssertEqual(moved.map(\.groupId), original.map(\.groupId))
    XCTAssertEqual(moved[0], original[0])
    XCTAssertEqual(moved[1].frame, original[1].frame.offsetBy(dx: 0, dy: -40))
    XCTAssertEqual(RadiusDragScrollGeometry.translated(moved, by: CGPoint(x: 0, y: 40), documentIDs: ids), original)
  }

  func testStationaryPointerRetargetsAfterDocumentScroll() throws {
    let items = [item(1, y: 0), item(2, y: 40), item(3, y: 80)]
    var machine = RadiusTabInteractionMachine()
    machine.begin(item: items[0], point: CGPoint(x: 100, y: 15))
    let point = CGPoint(x: 100, y: 65)
    XCTAssertEqual(machine.update(point: point, items: items)?.itemID, "row:2")
    let ids = Set(items.map(\.id)), delta = CGPoint(x: 0, y: -40)
    let scrolled = RadiusDragScrollGeometry.translated(items, by: delta, documentIDs: ids)
    var oldBehavior = machine
    XCTAssertEqual(oldBehavior.update(point: point, items: scrolled)?.itemID, "row:2")
    machine.scrollContentMoved(by: delta, itemIDs: ids)
    XCTAssertEqual(machine.update(point: point, items: scrolled)?.itemID, "row:3")
    XCTAssertEqual(machine.end()?.itemID, "row:3")
  }

  func testGroupPointerAnchorDoesNotFollowTheScrollingDocument() {
    let items = [item(1, y: 0, kind: .groupHeader), item(2, y: 60, kind: .groupHeader),
                 item(3, y: 120, kind: .groupHeader)]
    var machine = RadiusTabInteractionMachine()
    machine.begin(item: items[0], point: CGPoint(x: 100, y: 15))
    let point = CGPoint(x: 100, y: 90)
    XCTAssertEqual(machine.update(point: point, items: items)?.itemID, "row:2")
    let ids = Set(items.map(\.id)), delta = CGPoint(x: 0, y: -60)
    machine.scrollContentMoved(by: delta, itemIDs: ids)
    let scrolled = RadiusDragScrollGeometry.translated(items, by: delta, documentIDs: ids)
    XCTAssertEqual(machine.update(point: point, items: scrolled)?.itemID, "row:3")
  }

  func testPlacementHysteresisRespondsToScrollWithoutMovingThePointer() throws {
    let items = [item(1, y: 100), item(2, y: 140), item(3, y: 180)]
    let state = RadiusNativeBrowserShellState(shellId: "scroll-placement",
      tabs: (1...3).map { RadiusNativeTab(tabId: $0, title: "Tab \($0)") })
    var machine = RadiusTabDragPlacementMachine()
    machine.begin(source: items[0], draggedTabIds: [1], state: state, point: CGPoint(x: 100, y: 115))
    let point = CGPoint(x: 100, y: 160)
    func update(_ machine: inout RadiusTabDragPlacementMachine, _ rows: [RadiusTabPresentationItem]) -> RadiusTabDragPlacementDecision? {
      machine.update(point: point, draggedFrame: CGRect(x: 8, y: point.y - 15, width: 220, height: 30),
        state: state, items: rows, projectsHeaderTop: 30, projectsBoundaryMaxY: 60, sidebarWidth: 240)
    }
    let before = try XCTUnwrap(update(&machine, items))
    XCTAssertEqual(before.placement, .normal(orderIndex: 1))
    let delta = CGPoint(x: 0, y: -70)
    let scrolled = RadiusDragScrollGeometry.translated(items, by: delta, documentIDs: Set(items.map(\.id)))
    var oldBehavior = machine
    XCTAssertEqual(update(&oldBehavior, scrolled)?.placement, before.placement)
    machine.scrollContentMoved(by: delta)
    XCTAssertNotEqual(update(&machine, scrolled)?.placement, before.placement)
  }
}
