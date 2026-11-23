import XCTest
@testable import RadiusNativeTabs

final class RadiusNativeDragCoordinatorTests: XCTestCase {
  private func start(_ coordinator: RadiusNativeDragCoordinator,
    _ source: RadiusNativeDragSession.Source) throws -> RadiusNativeDragSession {
    let session = try XCTUnwrap(coordinator.begin(source: source))
    session.prepare(); XCTAssertTrue(session.prepared())
    return session
  }
  func testPaneAndSidebarCannotOwnInputConcurrently() throws {
    for source in [RadiusNativeDragSession.Source.pane, .sidebar, .incoming] {
      let coordinator = RadiusNativeDragCoordinator()
      let first = try start(coordinator, source)
      for other in [RadiusNativeDragSession.Source.pane, .sidebar, .incoming] {
        XCTAssertNil(coordinator.begin(source: other))
      }
      coordinator.finish(first)
      let next = try start(coordinator, .sidebar)
      first.reset(); coordinator.finish(first)
      XCTAssertTrue(coordinator.owns(next), "Old completion cannot clear a new gesture")
    }
  }
  func testNativeFloatingHandoffChangesExactlyOneArtifact() throws {
    let coordinator = RadiusNativeDragCoordinator()
    let session = try start(coordinator, .sidebar)
    _ = session.accept(.tabStrip(.normal(orderIndex: 0)))
    XCTAssertEqual(session.artifact, .sidebarRow)
    XCTAssertTrue(coordinator.ownsSidebarSelection)
    XCTAssertFalse(session.claimFloating())
    XCTAssertFalse(session.accept(.outsideWindow), "Lift haptic belongs to successful handoff")
    XCTAssertEqual(session.artifact, .sidebarRow, "Keep source until native panel is prepared")
    XCTAssertTrue(session.claimFloating()); XCTAssertFalse(session.claimFloating())
    XCTAssertEqual(session.artifact, .floatingWindow)
    _ = session.accept(.tabStrip(.normal(orderIndex: 1)))
    XCTAssertEqual(session.artifact, .floatingWindow, "Keep panel until synchronous return")
    session.releaseFloating()
    XCTAssertEqual(session.artifact, .sidebarRow)
    XCTAssertTrue(session.beginCommit(.sidebar)); XCTAssertFalse(session.acceptsPointer)
    XCTAssertFalse(session.beginCommit(.window))
    session.committed(); session.reset(); coordinator.finish(session)
    XCTAssertEqual(session.artifact, .none); XCTAssertFalse(coordinator.ownsSidebarSelection)
  }
  func testAllSourcesUseSemanticPlacementEdges() throws {
    for source in [RadiusNativeDragSession.Source.pane, .sidebar, .incoming] {
      let session = try start(RadiusNativeDragCoordinator(), source)
      XCTAssertTrue(session.accept(.incomingSidebar(index: 1)))
      for _ in 0..<100 { XCTAssertFalse(session.accept(.incomingSidebar(index: 1))) }
      XCTAssertTrue(session.accept(.incomingSidebar(index: 2)))
      session.returnToSource()
      XCTAssertFalse(session.accept(.incomingSidebar(index: 3)))
      XCTAssertFalse(session.beginCommit(.sidebar))
    }
  }
  func testQuickFloatingReturnCommitsBeforeRetiringPreview() throws {
    for claimed in [false, true] {
      let coordinator = RadiusNativeDragCoordinator()
      let session = try start(coordinator, .sidebar)
      _ = session.accept(.outsideWindow)
      if claimed { XCTAssertTrue(session.claimFloating()) }
      _ = session.accept(.tabStrip(.normal(orderIndex: 2)))
      var retired = 0
      let retire = {
        retired += 1
        // The production floating teardown takes this branch while it still
        // owns the ghost. It must observe the local commit before running.
        if !session.committing { session.returnToSource() }
      }
      XCTAssertTrue(session.beginCommit(.sidebar, retiringPreview: retire))
      XCTAssertEqual(retired, 1)
      XCTAssertEqual(session.phase, .committing(.sidebar))
      XCTAssertFalse(session.beginCommit(.sidebar, retiringPreview: retire))
      XCTAssertEqual(retired, 1, "No duplicate cleanup or semantic emission")
      session.releaseFloating() // Late native receipt must not cancel commit.
      session.committed()
      XCTAssertEqual(session.phase, .settling(.sidebar))
    }
    let cancelled = try start(RadiusNativeDragCoordinator(), .sidebar)
    cancelled.returnToSource()
    XCTAssertFalse(cancelled.beginCommit(.sidebar, retiringPreview: { XCTFail("Rejected commit cannot retire preview") }))
  }
  func testPaneSidebarBorrowsLocalLeaseAndReturnsWithoutEndingGesture() throws {
    let coordinator = RadiusNativeDragCoordinator()
    let pane = try start(coordinator, .pane)
    var preview = RadiusNativeSidebarPreviewSession(coordinator: coordinator)
    func event(_ action: RadiusNativeTearOutTargetAction, id: String) -> RadiusNativeTearOutTargetEvent {
      .init(action: action, previewSessionId: id, insertionIndex: 1, slotSizePx: 34,
        cursorScreenX: 10, cursorScreenY: 10, orientation: "vertical",
        tab: .init(active: false, favicon: nil, tabId: 1, title: "Pane", url: ""), group: nil)
    }
    XCTAssertEqual(preview.handle(event(.enter, id: pane.id), owner: .pane), .reconcile)
    XCTAssertTrue(coordinator.owns(pane))
    XCTAssertEqual(preview.handle(event(.enter, id: "other-window"), owner: .detachedTab), .ignored)
    XCTAssertEqual(preview.handle(event(.leave, id: pane.id), owner: .pane), .reconcile)
    XCTAssertTrue(coordinator.owns(pane)); XCTAssertEqual(pane.phase, .dragging)
    pane.reset(); coordinator.finish(pane)
    XCTAssertEqual(preview.handle(event(.enter, id: "other-window"), owner: .detachedTab), .reconcile)
    XCTAssertNil(coordinator.begin(source: .pane))
    XCTAssertEqual(preview.handle(event(.leave, id: pane.id), owner: .pane), .ignored)
    XCTAssertNotNil(coordinator.current)
    preview.reset(); XCTAssertNil(coordinator.current)
  }
  func testWindowCommitCanFinishAfterInputLeaseIsRetired() throws {
    let coordinator = RadiusNativeDragCoordinator()
    let session = try start(coordinator, .sidebar)
    _ = session.accept(.outsideWindow)
    XCTAssertTrue(session.beginCommit(.window)); coordinator.finish(session)
    XCTAssertFalse(session.acceptsPointer)
    XCTAssertTrue(session.claimFloating(), "Late prepared panel may finish this committed operation")
    session.committed(); session.releaseFloating(); session.reset()
    XCTAssertEqual(session.artifact, .none)
  }
  func testPaneCancelCannotKeepOrResurrectItsAvatar() throws {
    let coordinator = RadiusNativeDragCoordinator()
    let pane = try start(coordinator, .pane)
    XCTAssertEqual(pane.artifact, .paneMiniature)
    pane.returnToSource()
    XCTAssertEqual(pane.artifact, .none)
    XCTAssertTrue(pane.presenting, "Native surfaces may finish their return separately")
    pane.reset(); pane.returnToSource()
    XCTAssertEqual(pane.phase, .idle)
  }
  func testPaneCanHandOffAndCommitToWindowWithoutChangingItsIdentity() throws {
    let coordinator = RadiusNativeDragCoordinator()
    let pane = try XCTUnwrap(coordinator.begin(source: .pane, tabIDs: [42]))
    pane.prepare(); XCTAssertTrue(pane.prepared())
    XCTAssertFalse(pane.accept(.outsideWindow))
    XCTAssertTrue(pane.claimFloating())
    XCTAssertEqual(pane.artifact, .floatingWindow)
    _ = pane.accept(.content(nil))
    XCTAssertEqual(pane.artifact, .floatingWindow, "Native owner retains pixels until receipt")
    pane.releaseFloating()
    XCTAssertEqual(pane.artifact, .paneMiniature)
    _ = pane.accept(.outsideWindow)
    XCTAssertTrue(pane.beginCommit(.window))
    coordinator.finish(pane)
    XCTAssertEqual(pane.tabIDs, [42])
    XCTAssertTrue(pane.claimFloating(), "A fast release may precede panel preparation")
  }
}
