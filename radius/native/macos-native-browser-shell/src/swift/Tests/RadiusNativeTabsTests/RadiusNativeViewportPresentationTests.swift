import XCTest
@testable import RadiusNativeTabs

final class RadiusNativeViewportPresentationTests: XCTestCase {
  func testInterruptedSwitchWaitsForCurrentPanesAndRejectsLateReceipts() {
    var gate = RadiusNativeViewportPresentationGate()
    let first = RadiusNativeViewportPresentationGate.Pane(tabID: 1, frame: .init(x: 0, y: 0, width: 100, height: 100))
    let second = RadiusNativeViewportPresentationGate.Pane(tabID: 2, frame: first.frame)
    let replacement = RadiusNativeViewportPresentationGate.Pane(tabID: 3, frame: first.frame)
    gate.prepare(sequence: 1, panes: [first])
    XCTAssertTrue(gate.acknowledge(sequence: 1, tabID: 1))
    gate.prepare(sequence: 2, panes: [first, second])
    XCTAssertEqual(gate.pending, [second])
    gate.prepare(sequence: 3, panes: [replacement])
    XCTAssertFalse(gate.acknowledge(sequence: 2, tabID: 2))
    XCTAssertEqual(gate.pending, [replacement])
    gate.prepare(sequence: 4, panes: [first, second])
    XCTAssertFalse(gate.acknowledge(sequence: 3, tabID: 3))
    XCTAssertEqual(gate.pending, [first, second], "Previously presented tabs left the screen during the interruption")
    XCTAssertTrue(gate.acknowledge(sequence: 4, tabID: 1))
    XCTAssertEqual(gate.pending, [second], "One receipt cannot release the outgoing chrome for both panes")
    XCTAssertTrue(gate.acknowledge(sequence: 4, tabID: 2))
    XCTAssertTrue(gate.pending.isEmpty)
  }

  func testIndependentPanesRejectOldReceiptsAndPreserveUnchangedContent() {
    var gate = RadiusNativeViewportPresentationGate()
    let first = RadiusNativeViewportPresentationGate.Pane(tabID: 1, frame: .init(x: 0, y: 0, width: 100, height: 100))
    let second = RadiusNativeViewportPresentationGate.Pane(tabID: 2, frame: .init(x: 110, y: 0, width: 100, height: 100))
    gate.prepare(sequence: 1, panes: [first, second])
    XCTAssertEqual(gate.pending, [first, second])
    XCTAssertTrue(gate.acknowledge(sequence: 1, tabID: 1))
    XCTAssertEqual(gate.pending, [second])
    gate.prepare(sequence: 2, panes: [first, second])
    XCTAssertEqual(gate.pending, [second])
    XCTAssertFalse(gate.acknowledge(sequence: 1, tabID: 2))
    XCTAssertFalse(gate.acknowledge(sequence: 2, tabID: 3))
    XCTAssertTrue(gate.acknowledge(sequence: 2, tabID: 2))
    XCTAssertTrue(gate.pending.isEmpty)
    let resized = RadiusNativeViewportPresentationGate.Pane(tabID: 1, frame: .init(x: 0, y: 0, width: 210, height: 100))
    gate.prepare(sequence: 3, panes: [resized])
    XCTAssertTrue(gate.pending.isEmpty, "A live pane must retain its pixels during sidebar resize")
    gate.prepare(sequence: 4, panes: [])
    XCTAssertFalse(gate.acknowledge(sequence: 3, tabID: 1))
    gate.prepare(sequence: 5, panes: [first])
    XCTAssertEqual(gate.pending, [first])
  }

  func testResizePreservesPresentedSiblingWhileNewPaneStillWaits() {
    var gate = RadiusNativeViewportPresentationGate()
    let first = RadiusNativeViewportPresentationGate.Pane(tabID: 1, frame: .init(x: 0, y: 0, width: 100, height: 100))
    gate.prepare(sequence: 1, panes: [first])
    XCTAssertTrue(gate.acknowledge(sequence: 1, tabID: 1))
    let resized = RadiusNativeViewportPresentationGate.Pane(tabID: 1, frame: .init(x: 40, y: 0, width: 60, height: 100))
    let incoming = RadiusNativeViewportPresentationGate.Pane(tabID: 2, frame: first.frame)
    gate.prepare(sequence: 2, panes: [resized, incoming])
    XCTAssertEqual(gate.pending, [incoming])
    gate.prepare(sequence: 3, panes: [first, incoming])
    XCTAssertEqual(gate.pending, [incoming])
    XCTAssertFalse(gate.acknowledge(sequence: 2, tabID: 2))
    XCTAssertTrue(gate.acknowledge(sequence: 3, tabID: 2))
    XCTAssertTrue(gate.pending.isEmpty)
  }
}
