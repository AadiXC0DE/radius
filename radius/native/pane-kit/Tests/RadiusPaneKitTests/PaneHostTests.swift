import AppKit
import XCTest
@testable import RadiusPaneKit

@available(macOS 14.0, *)
@MainActor final class PaneHostTests: XCTestCase {
  func makeSnapshot(revision: UInt64 = 1) throws -> PaneSnapshot {
    try .init(layoutID: "host", revision: revision,
      root: .split(id: "row", axis: .horizontal, children: [.pane("a"), .pane("b"), .pane("c")], weights: [1, 1, 1]))
  }
  func testHostNeedsAcceptanceAndDoesNotRecreateContent() throws {
    let host = PaneHostView(frame: CGRect(x: 0, y: 0, width: 900, height: 500))
    var creations = 0, intents: [PaneMoveIntent] = []
    host.contentProvider = { _ in creations += 1; return NSTextView() }
    host.onMoveRequested = { intents.append($0) }
    let original = try makeSnapshot()
    try host.apply(original, animated: false)
    let rect = try XCTUnwrap(host.geometry?.frames["c"]), point = CGPoint(x: rect.midX, y: rect.midY)
    try host.beginDrag(paneID: "a", at: CGPoint(x: 12, y: 18))
    host.updateDrag(to: point)
    XCTAssertEqual(host.snapshot, original); XCTAssertEqual(creations, 3)
    host.endDrag(at: point)
    XCTAssertEqual(intents.count, 1); XCTAssertEqual(host.snapshot, original)
    let projected = try PanePreview.project(intents[0], in: original)
    try host.apply(.init(layoutID: original.layoutID, revision: 2, root: projected.root))
    XCTAssertEqual(host.snapshot?.root.paneIDs, ["c", "b", "a"])
    XCTAssertEqual(creations, 3); XCTAssertEqual(host.contentViewCount, 3)
    XCTAssertThrowsError(try host.apply(original))
  }
  func testAcceptedUpdateDuringDragCancelsStaleOperation() throws {
    let host = PaneHostView(frame: CGRect(x: 0, y: 0, width: 900, height: 500))
    var requests = 0
    host.onMoveRequested = { _ in requests += 1 }
    try host.apply(makeSnapshot())
    try host.beginDrag(paneID: "a", at: .zero)
    host.updateDrag(to: CGPoint(x: 750, y: 250))
    try host.apply(makeSnapshot(revision: 2))
    host.endDrag(at: CGPoint(x: 750, y: 250))
    XCTAssertEqual(requests, 0); XCTAssertEqual(host.snapshot?.revision, 2)
  }
  func testCancellationAndHostReleaseCleanUp() throws {
    weak var released: PaneHostView?
    autoreleasepool {
      let host = PaneHostView(frame: CGRect(x: 0, y: 0, width: 900, height: 500))
      released = host
      try! host.apply(makeSnapshot())
      try! host.beginDrag(paneID: "a", at: .zero)
      host.updateDrag(to: CGPoint(x: 750, y: 250))
      host.cancelInteraction()
      XCTAssertEqual(host.drag.phase, .cancelled)
      XCTAssertEqual(host.displayedFrames, host.geometry?.frames)
    }
    XCTAssertNil(released)
  }
  func testSameRevisionConflictIsRejected() throws {
    let host = PaneHostView(frame: CGRect(x: 0, y: 0, width: 900, height: 500))
    try host.apply(makeSnapshot())
    let conflicting = try PaneSnapshot(layoutID: "host", revision: 1, root: .pane("a"))
    XCTAssertThrowsError(try host.apply(conflicting))
    XCTAssertEqual(host.contentViewCount, 3)
  }

  func testAcceptedSnapshotUnhidesCardsAfterUndersizedLayout() throws {
    for animated in [false, true] {
      let host = PaneHostView(frame: CGRect(x: 0, y: 0, width: 900, height: 500))
      var content: [String: NSView] = [:]
      host.contentProvider = { id in let view = NSView(); content[id] = view; return view }
      try host.apply(makeSnapshot(), animated: false)
      let original = try XCTUnwrap(content["a"])
      host.setFrameSize(CGSize(width: 100, height: 100)); host.layout()
      XCTAssertTrue(original.isHiddenOrHasHiddenAncestor)
      try host.apply(.init(layoutID: "host", revision: 2, root: .pane("a")), animated: animated)
      host.layout() // Same bounds must not be required to change again.
      XCTAssertFalse(original.isHiddenOrHasHiddenAncestor)
      XCTAssertTrue(content["a"] === original)
      XCTAssertEqual(host.contentViewCount, 1)
      XCTAssertEqual(host.displayedFrames["a"], host.bounds)
    }
  }

  func testAccessibilityMoveSharesPendingOwnershipAndRejectsStaleReplies() throws {
    let host = PaneHostView(frame: CGRect(x: 0, y: 0, width: 900, height: 500))
    var requests: [PaneMoveIntent] = []
    host.onMoveRequested = { requests.append($0) }
    let original = try makeSnapshot()
    try host.apply(original, animated: false)
    host.requestMove(paneID: "a", toward: .right)
    XCTAssertEqual(requests.count, 1)
    let pending = try XCTUnwrap(host.pendingMove)
    XCTAssertEqual(pending.sessionID, requests[0].sessionID)
    XCTAssertEqual(host.snapshot, original)
    host.requestMove(paneID: "b", toward: .left)
    XCTAssertEqual(requests.count, 1)
    XCTAssertThrowsError(try host.beginDrag(paneID: "b", at: .zero))
    host.rejectMove(sessionID: UUID()); XCTAssertNotNil(host.pendingMove)
    host.rejectMove(sessionID: pending.sessionID); XCTAssertNil(host.pendingMove)
    host.requestMove(paneID: "a", toward: .right)
    XCTAssertEqual(requests.count, 2)
    host.rejectMove(sessionID: pending.sessionID); XCTAssertNotNil(host.pendingMove)
    let accepted = try PanePreview.project(requests[1], in: original)
    try host.apply(.init(layoutID: "host", revision: 2, root: accepted.root), animated: false)
    XCTAssertNil(host.pendingMove)
    try host.beginDrag(paneID: "b", at: .zero)
    host.requestMove(paneID: "a", toward: .right)
    XCTAssertEqual(requests.count, 2, "Accessibility cannot interrupt a pointer gesture")
    host.cancelInteraction()
  }

  func testSynchronousAccessibilityAcceptanceDoesNotLeavePendingMove() throws {
    let host = PaneHostView(frame: CGRect(x: 0, y: 0, width: 900, height: 500))
    try host.apply(makeSnapshot(), animated: false)
    host.onMoveRequested = { [unowned host] intent in
      XCTAssertNotNil(host.pendingMove, "Ownership must precede the callback")
      let preview = try! PanePreview.project(intent, in: host.snapshot!)
      try! host.apply(.init(layoutID: "host", revision: 2, root: preview.root), animated: false)
    }
    host.requestMove(paneID: "a", toward: .right)
    XCTAssertEqual(host.snapshot?.revision, 2)
    XCTAssertNil(host.pendingMove)
  }

  func testRejectedPointerSequencesCannotReleasePendingAccessibilityMove() throws {
    for divider in [false, true] { for moves in [false, true] { for replyBeforeUp in [false, true] {
      let host = PaneHostView(frame: CGRect(x: 0, y: 0, width: 900, height: 500))
      var requests: [PaneMoveIntent] = [], resizes = 0
      host.onMoveRequested = { requests.append($0) }
      host.onResizeRequested = { _ in resizes += 1 }
      try host.apply(makeSnapshot(), animated: false)
      func descendants(_ view: NSView) -> [NSView] { view.subviews.flatMap { [$0] + descendants($0) } }
      let handle = try XCTUnwrap(descendants(host).first {
        divider ? $0.accessibilityRole() == .splitter : $0.accessibilityIdentifier() == "radius.pane.grip.a"
      })
      let point = handle.convert(CGPoint(x: 10, y: 10), to: nil)
      func event(_ type: NSEvent.EventType, moved: Bool = false) throws -> NSEvent {
        try XCTUnwrap(NSEvent.mouseEvent(with: type,
          location: CGPoint(x: point.x + (moved ? 40 : 0), y: point.y), modifierFlags: [],
          timestamp: 0, windowNumber: 0, context: nil, eventNumber: 0, clickCount: 1, pressure: 1))
      }
      host.requestMove(paneID: "a", toward: .right)
      let first = try XCTUnwrap(host.pendingMove)
      handle.mouseDown(with: try event(.leftMouseDown))
      if replyBeforeUp {
        host.rejectMove(sessionID: first.sessionID)
        host.requestMove(paneID: "a", toward: .right)
      }
      let pending = try XCTUnwrap(host.pendingMove)
      if moves { handle.mouseDragged(with: try event(.leftMouseDragged, moved: true)) }
      handle.mouseUp(with: try event(.leftMouseUp, moved: moves))
      XCTAssertEqual(host.pendingMove?.sessionID, pending.sessionID)
      host.requestMove(paneID: "b", toward: .left)
      XCTAssertEqual(requests.count, replyBeforeUp ? 2 : 1)
      if divider {
        XCTAssertFalse(handle.accessibilityPerformIncrement())
        XCTAssertFalse(handle.accessibilityPerformDecrement())
        XCTAssertEqual(host.pendingMove?.sessionID, pending.sessionID)
      }
      XCTAssertEqual(resizes, 0)
      host.rejectMove(sessionID: pending.sessionID)
      XCTAssertNil(host.pendingMove)
    } } }
  }

  func testAsyncRejectionIsSessionFencedAndContentStaysPinnedDuringHover() throws {
    let host = PaneHostView(frame: CGRect(x: 0, y: 0, width: 900, height: 500))
    var views: [String: NSView] = [:]
    host.contentProvider = { id in let view = NSView(); views[id] = view; return view }
    host.onMoveRequested = { _ in } // Deliberately defer acceptance.
    try host.apply(makeSnapshot(), animated: false)
    let sizes = views.mapValues { $0.frame.size }
    try host.beginDrag(paneID: "a", at: .zero)
    let point = CGPoint(x: 620, y: 250)
    host.updateDrag(to: point)
    XCTAssertEqual(views.mapValues { $0.frame.size }, sizes)
    host.endDrag(at: point)
    let pending = try XCTUnwrap(host.pendingMove)
    XCTAssertEqual(host.snapshot?.revision, 1)
    XCTAssertEqual(views.mapValues { $0.frame.size }, sizes)
    XCTAssertThrowsError(try host.beginDrag(paneID: "b", at: .zero))
    host.rejectMove(sessionID: UUID()); XCTAssertNotNil(host.pendingMove)
    host.rejectMove(sessionID: pending.sessionID); XCTAssertNil(host.pendingMove)
    XCTAssertEqual(host.displayedFrames, host.geometry?.frames)
  }

  func testGripHitTestingWithNonFlippedParent() throws {
    let parent = NSView(frame: CGRect(x: 0, y: 0, width: 1000, height: 600))
    let host = PaneHostView(frame: CGRect(x: 20, y: 30, width: 900, height: 500))
    parent.addSubview(host)
    host.contentProvider = { _ in NSTextView() }
    try host.apply(makeSnapshot(), animated: false)
    let point = host.convert(CGPoint(x: 12, y: 18), to: parent)
    XCTAssertEqual(host.hitTest(point)?.accessibilityIdentifier(), "radius.pane.grip.a")
    host.removeFromSuperview()
  }
  func testHideCancelsPendingLandingAndRestoresCommittedFrames() throws {
    let host = PaneHostView(frame: CGRect(x: 0, y: 0, width: 900, height: 500))
    host.onMoveRequested = { _ in }
    try host.apply(makeSnapshot())
    try host.beginDrag(paneID: "a", at: .zero)
    host.updateDrag(to: CGPoint(x: 750, y: 250)); host.endDrag(at: CGPoint(x: 750, y: 250))
    XCTAssertNotNil(host.pendingMove)
    host.viewDidHide()
    XCTAssertNil(host.pendingMove); XCTAssertFalse(host.isAnimating)
    XCTAssertEqual(host.displayedFrames, host.geometry?.frames)
  }
}
