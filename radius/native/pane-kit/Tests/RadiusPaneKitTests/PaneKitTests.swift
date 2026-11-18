import XCTest
@testable import RadiusPaneKit

final class PaneKitTests: XCTestCase {
  let bounds = CGRect(x: 0, y: 0, width: 1000, height: 700)
  func snapshot(revision: UInt64 = 1) throws -> PaneSnapshot {
    try .init(layoutID: "test", revision: revision,
      root: .split(id: "root", axis: .horizontal, children: [
        .split(id: "left", axis: .vertical, children: [.pane("a"), .pane("b")], weights: [1, 2]),
        .split(id: "right", axis: .vertical, children: [.pane("c"), .pane("d")], weights: [1, 1]),
      ], weights: [2, 3]), focusedPaneID: "a")
  }
  func intent(_ s: PaneSnapshot, zone: PaneDropZone = .center, source: String = "a", target: String = "d") -> PaneMoveIntent {
    .init(layoutID: s.layoutID, expectedRevision: s.revision, sourceID: source, targetID: target, zone: zone)
  }

  func testPersistenceRoundTripAndVersionFence() throws {
    let s = try snapshot(), encoded = try JSONEncoder().encode(s)
    XCTAssertEqual(try JSONDecoder().decode(PaneSnapshot.self, from: encoded), s)
    var json = try XCTUnwrap(JSONSerialization.jsonObject(with: encoded) as? [String: Any])
    json["formatVersion"] = 99
    XCTAssertThrowsError(try JSONDecoder().decode(PaneSnapshot.self, from: JSONSerialization.data(withJSONObject: json)))
  }
  func testExtractingEitherPanePreviewsOneFocusedPageInBothAxes() throws {
    for axis in [PaneAxis.horizontal, .vertical] {
      for focus in ["a", "b"] {
        let original = try PaneSnapshot(layoutID: "pair", revision: 7,
          root: .split(id: "pair-root", axis: axis, children: [.pane("a"), .pane("b")], weights: [2, 3]),
          focusedPaneID: focus)
        for source in ["a", "b"] {
          let preview = try PanePreview.extracting(source, from: original)
          XCTAssertEqual(preview.root, .pane(focus))
          XCTAssertEqual(preview.focusedPaneID, focus)
          XCTAssertEqual(preview.revision, original.revision)
          XCTAssertEqual(try PaneGeometry.resolve(preview, in: bounds).frames, [focus: bounds])
          XCTAssertEqual(original.root.paneIDs, ["a", "b"])
        }
      }
    }
  }
  func testExtractionCollapsesOnlyRemovedBranchAndPreservesWeights() throws {
    let original = try snapshot()
    XCTAssertEqual(try PanePreview.extracting("a", from: original).root, .pane("a"))
    let preview = try PanePreview.extracting("b", from: original)
    XCTAssertEqual(preview.root, .split(id: "root", axis: .horizontal, children: [
      .pane("a"), .split(id: "right", axis: .vertical, children: [.pane("c"), .pane("d")], weights: [1, 1])
    ], weights: [2, 3]))
    XCTAssertThrowsError(try PanePreview.extracting("missing", from: original))
    XCTAssertThrowsError(try PanePreview.extracting("a", from: PanePreview.extracting("a", from: original)))
  }
  func testRejectsDuplicateIDsAndInvalidWeights() throws {
    for weights in [[1.0], [1, .nan], [1, -1], [1, 0], [.greatestFiniteMagnitude, .greatestFiniteMagnitude]] {
      XCTAssertThrowsError(try PaneSnapshot(layoutID: "s", revision: 0,
        root: .split(id: "r", axis: .horizontal, children: [.pane("a"), .pane("b")], weights: weights)))
    }
    XCTAssertThrowsError(try PaneSnapshot(layoutID: "s", revision: 0,
      root: .split(id: "a", axis: .horizontal, children: [.pane("a"), .pane("b")], weights: [1, 1])))
    XCTAssertThrowsError(try PaneSnapshot(layoutID: "s", revision: 0, root: .pane("a"), focusedPaneID: "b"))
  }
  func testGeometryPreservesCoverageMinimumsAndRatios() throws {
    let g = try PaneGeometry.resolve(snapshot(), in: bounds)
    XCTAssertEqual(g.order, ["a", "b", "c", "d"])
    XCTAssertEqual(g.dividers.count, 3)
    for r in g.frames.values { XCTAssertTrue(bounds.contains(r)); XCTAssertGreaterThanOrEqual(r.width, 80) }
    XCTAssertEqual(g.frames["a"]!.width / g.frames["c"]!.width, 2.0 / 3, accuracy: 0.00001)
    XCTAssertEqual(g.frames["a"]!.height / g.frames["b"]!.height, 0.5, accuracy: 0.00001)
    let area = g.frames.values.reduce(0) { $0 + $1.width * $1.height } + g.dividers.reduce(0) { $0 + $1.frame.width * $1.frame.height }
    XCTAssertEqual(area, bounds.width * bounds.height, accuracy: 0.00001)
  }
  func testMinimumClampsAndImpossibleLayoutIsRejected() throws {
    let s = try PaneSnapshot(layoutID: "s", revision: 0,
      root: .split(id: "r", axis: .horizontal, children: [.pane("a"), .pane("b"), .pane("c")], weights: [0.001, 1, 1]))
    let g = try PaneGeometry.resolve(s, in: bounds)
    XCTAssertEqual(g.frames["a"]!.width, 80)
    XCTAssertEqual(g.frames["b"]!.width, g.frames["c"]!.width)
    XCTAssertThrowsError(try PaneGeometry.resolve(s, in: CGRect(x: 0, y: 0, width: 100, height: 60)))
    XCTAssertThrowsError(try PaneGeometry.resolve(s, in: bounds, gap: .nan))
  }
  func testAllDropZonesPreservePaneIdentityAndSourceSnapshot() throws {
    let s = try snapshot()
    for zone in PaneDropZone.allCases {
      let result = try PanePreview.project(intent(s, zone: zone), in: s)
      XCTAssertEqual(Set(result.root.paneIDs), Set(s.root.paneIDs))
      XCTAssertEqual(result.root.paneIDs.count, 4)
      XCTAssertEqual(result.revision, s.revision, "preview must not claim a committed revision")
      XCTAssertEqual(result.focusedPaneID, s.focusedPaneID)
      _ = try PaneGeometry.resolve(result, in: bounds)
    }
    XCTAssertEqual(s, try snapshot())
    XCTAssertEqual(try PanePreview.project(intent(s), in: s).root.paneIDs, ["d", "b", "c", "a"])
  }
  func testPreviewCollapsesRemovedBranchAndKeepsUnaffectedRatios() throws {
    let s = try snapshot()
    let moved = try PanePreview.project(intent(s, zone: .right), in: s)
    guard case .split(_, _, let children, let weights) = moved.root else { return XCTFail() }
    XCTAssertEqual(children[0], .pane("b")); XCTAssertEqual(weights, [2, 3])
    guard case .split(_, _, _, let rightWeights) = children[1] else { return XCTFail() }
    XCTAssertEqual(rightWeights, [1, 1])
  }
  func testStaleMissingAndSelfMovesCannotProducePreview() throws {
    let s = try snapshot()
    XCTAssertThrowsError(try PanePreview.project(intent(s), in: snapshot(revision: 2)))
    XCTAssertThrowsError(try PanePreview.project(intent(s, source: "missing"), in: s))
    XCTAssertThrowsError(try PanePreview.project(intent(s, source: "a", target: "a"), in: s))
    XCTAssertThrowsError(try PanePreview.resizing(s, splitID: "missing", weights: [1, 1]))
    XCTAssertThrowsError(try PanePreview.resizing(s, splitID: "root", weights: [1]))
  }
  func testGestureClickThresholdAndSingleCompletion() throws {
    let s = try snapshot(), g = try PaneGeometry.resolve(s, in: bounds)
    var drag = PaneDragSession()
    try drag.begin(sourceID: "a", at: .init(x: 10, y: 10), snapshot: s, geometry: g)
    drag.update(to: .init(x: 12, y: 10)); XCTAssertEqual(drag.phase, .pressed)
    XCTAssertEqual(drag.end(at: .init(x: 12, y: 10), current: s), .click("a"))
    XCTAssertEqual(drag.end(at: .zero, current: s), .cancelled)
  }
  func testGestureUsesStableTargetsAndRevisionFence() throws {
    let s = try snapshot(), g = try PaneGeometry.resolve(s, in: bounds), r = g.frames["d"]!
    var drag = PaneDragSession()
    try drag.begin(sourceID: "a", at: .zero, snapshot: s, geometry: g)
    drag.update(to: .init(x: r.midX, y: r.midY))
    XCTAssertEqual(drag.target?.zone, .center)
    XCTAssertEqual(drag.target?.paneID, "d")
    XCTAssertEqual(drag.end(at: .init(x: r.midX, y: r.midY), current: try snapshot(revision: 2)), .cancelled)
    XCTAssertNil(drag.intent)
  }
  func testHysteresisAndLeavingWindowClearsTarget() throws {
    let s = try snapshot(), g = try PaneGeometry.resolve(s, in: bounds), r = g.frames["d"]!
    var drag = PaneDragSession()
    try drag.begin(sourceID: "a", at: .zero, snapshot: s, geometry: g)
    drag.update(to: .init(x: r.minX + r.width * 0.25 - 1, y: r.midY))
    XCTAssertEqual(drag.target?.zone, .left)
    drag.update(to: .init(x: r.minX + r.width * 0.25 + 2, y: r.midY))
    XCTAssertEqual(drag.target?.zone, .left)
    drag.update(to: .init(x: r.minX + r.width * 0.25 + 8, y: r.midY))
    XCTAssertEqual(drag.target?.zone, .center)
    drag.update(to: .init(x: -100, y: -100)); XCTAssertNil(drag.target)
    XCTAssertEqual(drag.end(at: .init(x: -100, y: -100), current: s), .noTarget)
  }
  func testCancelledGestureCannotResume() throws {
    let s = try snapshot()
    var drag = PaneDragSession()
    try drag.begin(sourceID: "a", at: .zero, snapshot: s, geometry: PaneGeometry.resolve(s, in: bounds))
    drag.cancel(); drag.update(to: .init(x: 900, y: 600))
    XCTAssertEqual(drag.phase, .cancelled); XCTAssertNil(drag.intent)
  }
  func testMotionRetargetHasNoPositionJumpAndPinsContent() {
    var motion = PaneMotion()
    let a = CGRect(x: 0, y: 0, width: 400, height: 300), b = CGRect(x: 500, y: 100, width: 200, height: 200)
    motion.retarget(to: ["a": a], at: 0)
    motion.retarget(to: ["a": b], at: 1)
    let midway = motion.sample(at: 1.04)["a"]!
    XCTAssertEqual(midway.contentSize, a.size)
    motion.retarget(to: ["a": a], at: 1.04)
    XCTAssertEqual(motion.sample(at: 1.04)["a"], midway)
    XCTAssertEqual(motion.sample(at: 1.13)["a"]!.frame, a)
    XCTAssertFalse(motion.isAnimating)
  }
  func testMotionRetargetToSameTargetDoesNotRestart() {
    var motion = PaneMotion()
    let a = CGRect(x: 0, y: 0, width: 100, height: 100), b = a.offsetBy(dx: 100, dy: 0)
    motion.retarget(to: ["a": a], at: 0); motion.retarget(to: ["a": b], at: 1)
    let generation = motion.generation
    motion.retarget(to: ["a": b], at: 1.07)
    XCTAssertEqual(generation, motion.generation)
    XCTAssertEqual(motion.sample(at: 1.09)["a"]?.frame, b)
  }
  func testInsertRemoveAndReducedMotionCleanup() {
    var motion = PaneMotion()
    let frame = CGRect(x: 0, y: 0, width: 200, height: 200)
    motion.retarget(to: ["a": frame], at: 0)
    motion.retarget(to: ["b": frame], at: 1)
    XCTAssertEqual(Set(motion.sample(at: 1.01).keys), ["a", "b"])
    XCTAssertEqual(Set(motion.sample(at: 1.1).keys), ["b"])
    motion.retarget(to: [:], at: 2, reducedMotion: true)
    XCTAssertTrue(motion.sample(at: 2).isEmpty); XCTAssertFalse(motion.isAnimating)
  }
  func testDividerResizeKeepsPairAndRejectsNonfiniteInput() throws {
    let r = try XCTUnwrap(PaneDividerResize.resolve(weights: [1, 2, 3], beforeIndex: 0, delta: 50, availableLength: 600))
    XCTAssertEqual(r.weights, [1.5, 1.5, 3]); XCTAssertEqual(r.appliedDelta, 50)
    XCTAssertNil(PaneDividerResize.resolve(weights: [1, 1], beforeIndex: 0, delta: .nan, availableLength: 100))
    XCTAssertNil(PaneDividerResize.resolve(weights: [1, 1], beforeIndex: 0, delta: 1, availableLength: .infinity))
    XCTAssertNil(PaneDividerResize.resolve(weights: [1, 1], beforeIndex: 0, delta: 1, availableLength: 100, minimumFraction: -1))
  }
  func testRapidNestedMovesAndMotionKeepSixIdentities() throws {
    var s = try PaneSnapshot(layoutID: "stress", revision: 0,
      root: .split(id: "root", axis: .horizontal, children: (0..<6).map { .pane("p\($0)") }, weights: Array(repeating: 1, count: 6)))
    var motion = PaneMotion()
    for i in 0..<300 {
      let intent = PaneMoveIntent(layoutID: s.layoutID, expectedRevision: s.revision,
        sourceID: "p\(i % 6)", targetID: "p\((i + 1) % 6)", zone: i % 3 == 0 ? .center : .bottom)
      s = try PanePreview.project(intent, in: s)
      let g = try PaneGeometry.resolve(s, in: CGRect(x: 0, y: 0, width: 1800, height: 1600), minimumSize: .zero)
      motion.retarget(to: g.frames, at: Double(i) / 120)
      XCTAssertEqual(Set(motion.sample(at: Double(i) / 120).keys), Set(s.root.paneIDs))
      XCTAssertEqual(s.root.paneIDs.count, 6)
    }
    XCTAssertEqual(motion.sample(at: 10).count, 6); XCTAssertFalse(motion.isAnimating)
  }
  func testSixteenPaneRetargetingKeepsStableHitTargetsAndContinuousMotion() throws {
    let root = PaneNode.split(id: "root", axis: .horizontal, children: (0..<4).map { column in
      .split(id: "column\(column)", axis: .vertical,
        children: (0..<4).map { .pane("p\(column * 4 + $0)") }, weights: [1, 1, 1, 1])
    }, weights: [1, 1, 1, 1])
    let snapshot = try PaneSnapshot(layoutID: "sixteen", revision: 7, root: root, focusedPaneID: "p0")
    let geometry = try PaneGeometry.resolve(snapshot, in: bounds)
    var drag = PaneDragSession(), motion = PaneMotion()
    try drag.begin(sourceID: "p0", at: .zero, snapshot: snapshot, geometry: geometry)
    motion.retarget(to: geometry.frames, at: 0, reducedMotion: true)
    for i in 1...120 {
      let id = "p\(i % 15 + 1)", frame = try XCTUnwrap(geometry.frames[id])
      drag.update(to: CGPoint(x: frame.midX, y: frame.midY))
      XCTAssertEqual(drag.target?.paneID, id)
      XCTAssertEqual(drag.target?.zone, .center)
      let preview = try PanePreview.project(XCTUnwrap(drag.intent), in: snapshot)
      XCTAssertEqual(preview.revision, 7)
      let next = try PaneGeometry.resolve(preview, in: bounds).frames
      let now = Double(i) / 240
      let previous = motion.sample(at: now)
      motion.retarget(to: next, at: now)
      XCTAssertEqual(motion.sample(at: now), previous, "retarget must start at visible positions")
      XCTAssertEqual(Set(next.keys), Set(geometry.frames.keys))
    }
    drag.cancel()
    motion.retarget(to: geometry.frames, at: 1, reducedMotion: true)
    XCTAssertNil(drag.intent)
    XCTAssertFalse(motion.isAnimating)
    XCTAssertEqual(motion.sample(at: 1).mapValues(\.frame), geometry.frames)
  }
}
