import XCTest
@testable import RadiusNativeTabs

final class RadiusNativePaneInteractionStateTests: XCTestCase {
  typealias Machine = RadiusNativeDragSession
  private func row(_ id: String, _ tabs: [Int], _ y: CGFloat, group: String? = nil) -> RadiusTabPresentationItem {
    .init(id: id, kind: .tab, tabIds: tabs, groupId: group, title: id,
      active: false, pinned: false, collapsed: false, frame: .init(x: 8, y: y, width: 302, height: 34))
  }
  private var geometry: RadiusNativePaneSidebarGeometry {
    .init(bounds: .init(x: 0, y: 80, width: 320, height: 400), items: [
      row("source", [1, 2], 100), row("next", [3], 140), row("grouped", [4], 180, group: "g")])
  }
  private func dragging() -> Machine {
    var m = Machine(); XCTAssertTrue(m.press()); m.prepare(); XCTAssertTrue(m.prepared()); return m
  }
  func testLifecycleRejectsLatePreparationAndDuplicateRelease() throws {
    var m = Machine()
    XCTAssertFalse(m.prepared())
    XCTAssertFalse(m.beginCommit(.sidebar))
    XCTAssertTrue(m.press()); XCTAssertFalse(m.press()); XCTAssertFalse(m.presenting)
    m.prepare(); m.queueRelease(.init(x: 100, y: 110))
    XCTAssertEqual(m.pendingRelease, .init(x: 100, y: 110))
    XCTAssertTrue(m.prepared()); XCTAssertNil(m.pendingRelease)
    let target = try XCTUnwrap(geometry.destination(at: .init(x: 100, y: 110), sourceTabID: 1, previous: m.destination))
    XCTAssertTrue(m.accept(target))
    XCTAssertTrue(m.beginCommit(.sidebar)); XCTAssertFalse(m.acceptsPointer)
    XCTAssertFalse(m.beginCommit(.sidebar))
    XCTAssertFalse(m.accept(.content(nil))); XCTAssertEqual(m.destination, target)
    m.committed(); XCTAssertTrue(m.awaitingSidebar); XCTAssertTrue(m.presenting)
    m.reset(); XCTAssertFalse(m.presenting); XCTAssertFalse(m.prepared())
    XCTAssertFalse(m.accept(target)); XCTAssertEqual(m.destination, .content(nil))
  }
  func testCancellationNeverResumesOnTimerOrPointer() {
    var m = dragging(); m.returnToSource()
    XCTAssertFalse(m.acceptsPointer); XCTAssertTrue(m.presenting)
    XCTAssertFalse(m.prepared()); XCTAssertFalse(m.beginCommit(.panes))
    m.queueRelease(.zero); XCTAssertNil(m.pendingRelease)
    m.reset(); XCTAssertTrue(m.press())
  }
  func testSidebarOwnsBoundaryJitterAndStationarySamples() throws {
    var m = dragging()
    let entered = try XCTUnwrap(geometry.destination(at: .init(x: 319, y: 110), sourceTabID: 1, previous: m.destination))
    XCTAssertTrue(m.accept(entered))
    for x in (0..<100).map({ $0.isMultiple(of: 2) ? 319.0 : 321.0 }) {
      let next = try XCTUnwrap(geometry.destination(at: .init(x: x, y: 110), sourceTabID: 1, previous: m.destination))
      XCTAssertTrue(next.isSidebar); XCTAssertFalse(m.accept(next))
    }
    XCTAssertNil(geometry.destination(at: .init(x: 327, y: 110), sourceTabID: 1, previous: m.destination))
    XCTAssertFalse(m.accept(.content(nil)))
    XCTAssertNil(geometry.destination(at: .init(x: 321, y: 110), sourceTabID: 1, previous: m.destination))
  }
  func testSlotHysteresisAndCanonicalGapEmitOneHaptic() throws {
    var m = dragging()
    func update(_ y: Double) throws -> Bool {
      m.accept(try XCTUnwrap(geometry.destination(at: .init(x: 100, y: y), sourceTabID: 1, previous: m.destination)))
    }
    XCTAssertTrue(try update(110)) // before source
    for y in [116.0, 118, 116, 119, 118] { XCTAssertFalse(try update(y)) }
    XCTAssertTrue(try update(125)) // after source, beyond 6pt exit band
    XCTAssertFalse(try update(145), "Before next row is the same insertion slot")
    XCTAssertTrue(try update(167)) // after next
    XCTAssertEqual(m.destination.sidebarDrop?.insertionIndex, 2)
    XCTAssertFalse(try update(185)) // incompatible group: no haptic or commit
    XCTAssertTrue(m.destination.isSidebar)
    XCTAssertNotNil(m.destination.sidebarPreview)
    XCTAssertNil(m.destination.sidebarDrop)
    XCTAssertFalse(m.beginCommit(.sidebar))
  }
  func testMarkerGeometryDoesNotChangePlacementIdentity() {
    let a = RadiusNativePaneSidebarDrop(targetTabID: 2, after: true, marker: .zero, insertionIndex: 1)
    let b = RadiusNativePaneSidebarDrop(targetTabID: 3, after: false,
      marker: .init(x: 0, y: 300, width: 310, height: 2), insertionIndex: 1)
    XCTAssertEqual(a, b)
  }
  func testPreviewOwnerRejectsStaleUpdatesAndLeaves() {
    func event(_ action: RadiusNativeTearOutTargetAction, _ id: String, index: Int = 0) -> RadiusNativeTearOutTargetEvent {
      .init(action: action, previewSessionId: id, insertionIndex: index, slotSizePx: 34,
        cursorScreenX: 100, cursorScreenY: 200, orientation: "vertical",
        tab: .init(active: false, favicon: nil, tabId: 1, title: "One", url: ""), group: nil)
    }
    var session = RadiusNativeSidebarPreviewSession()
    XCTAssertEqual(session.handle(event(.enter, "pane"), owner: .pane), .reconcile)
    XCTAssertEqual(session.handle(event(.update, "pane"), owner: .pane), .pointerOnly)
    XCTAssertEqual(session.handle(event(.update, "pane", index: 1), owner: .pane), .reconcile)
    XCTAssertEqual(session.handle(event(.enter, "external"), owner: .detachedTab), .reconcile)
    XCTAssertNil(session.paneSessionID)
    for action in [RadiusNativeTearOutTargetAction.enter, .update, .leave, .commit] {
      XCTAssertEqual(session.handle(event(action, "pane"), owner: .pane), .ignored)
    }
    XCTAssertEqual(session.preview?.previewSessionId, "external")
    XCTAssertEqual(session.handle(event(.leave, "external"), owner: .detachedTab), .reconcile)
    XCTAssertNil(session.preview)
  }
  func testPaneDropRetainsPreviewUntilStandaloneNativeRowThenConsumesOnce() throws {
    var session = RadiusNativeSidebarPreviewSession()
    func event(_ action: RadiusNativeTearOutTargetAction, id: String = "pane") -> RadiusNativeTearOutTargetEvent {
      .init(action: action, previewSessionId: id, insertionIndex: 1, slotSizePx: 34,
        cursorScreenX: 100, cursorScreenY: 200, orientation: "vertical",
        tab: .init(active: false, favicon: nil, tabId: 2, title: "Two", url: ""), group: nil)
    }
    XCTAssertEqual(session.handle(event(.enter), owner: .pane), .reconcile)
    session.beginPaneCommit(layoutRevision: 10)
    XCTAssertTrue(session.isCommittingPane)
    XCTAssertNotNil(session.preview)
    XCTAssertEqual(session.handle(event(.update), owner: .pane), .ignored)
    XCTAssertEqual(session.handle(event(.leave, id: "stale"), owner: .pane), .ignored)
    let standalone = row("extracted", [2], 140)
    XCTAssertNil(session.consumePaneCommit(rows: [standalone], layoutRevision: 10))
    XCTAssertNil(session.consumePaneCommit(rows: [row("split", [1, 2], 100)], layoutRevision: 11))
    XCTAssertNotNil(session.preview)
    XCTAssertEqual(session.consumePaneCommit(rows: [row("remaining", [1], 100), standalone], layoutRevision: 11)?.id, "extracted")
    XCTAssertNil(session.preview)
    XCTAssertNil(session.consumePaneCommit(rows: [standalone], layoutRevision: 12))
    XCTAssertEqual(session.handle(event(.enter), owner: .pane), .reconcile)
    session.beginPaneCommit(layoutRevision: 12)
    XCTAssertEqual(session.handle(event(.leave), owner: .pane), .reconcile, "Rejected or cancelled commits release their preview")
    XCTAssertNil(session.preview)
  }
  func testLandingUsesTheAcceptedGapNotThePointerOffset() {
    let projection = RadiusNativeTearOutTargetProjectionEngine.project(
      slots: [.init(id: "a", frame: .init(x: 8, y: 140, width: 302, height: 34))],
      rows: [], insertionIndex: 0, slotSize: 34, rowSpacing: 4,
      pointerY: 141, fallbackFrame: .zero)
    XCTAssertEqual(projection.ghostFrame.minY, 124)
    XCTAssertEqual(projection.landingFrame, CGRect(x: 8, y: 140, width: 302, height: 34))
  }
}
