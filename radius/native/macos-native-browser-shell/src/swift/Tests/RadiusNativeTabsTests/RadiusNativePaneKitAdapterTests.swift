import XCTest
import RadiusPaneKit
@testable import RadiusNativeTabs

final class RadiusNativePaneKitAdapterTests: XCTestCase {
  func testProjectionPreservesBrowserIDsRevisionAndWeights() throws {
    let slot = RadiusNativeTabSlot(id: "slot", root: .split(id: "root", axis: .horizontal,
      children: [.leaf(id: "cell-a", tabId: 71), .leaf(id: "cell-b", tabId: 95), .leaf(id: "cell-c", tabId: 120)],
      sizes: [1, 2, 3]))
    let projection = try RadiusNativePaneKitAdapter.project(slot: slot, revision: 12, focusedCellID: "cell-b")
    XCTAssertEqual(projection.snapshot.revision, 12)
    XCTAssertEqual(projection.snapshot.focusedPaneID, "cell-b")
    XCTAssertEqual(projection.tabIDsByPaneID, ["cell-a": 71, "cell-b": 95, "cell-c": 120])
    guard case .split(_, _, _, let weights) = projection.snapshot.root else { return XCTFail() }
    XCTAssertEqual(weights, [1, 2, 3])
    XCTAssertEqual(RadiusNativeMotionConfiguration.interactionDurationMilliseconds, PaneTiming.interactionDurationMilliseconds)
    XCTAssertEqual(PaneTiming.interactionDurationMilliseconds, 80)
  }
  func testMissingSizesUseEqualWeightsAndMalformedSizesFail() throws {
    let children: [RadiusNativeTabSlotNode] = [.leaf(id: "a", tabId: 1), .leaf(id: "b", tabId: 2)]
    let valid = RadiusNativeTabSlot(id: "slot", root: .split(id: "root", axis: .vertical, children: children, sizes: nil))
    let p = try RadiusNativePaneKitAdapter.project(slot: valid, revision: 1, focusedCellID: nil)
    guard case .split(_, _, _, let weights) = p.snapshot.root else { return XCTFail() }
    XCTAssertEqual(weights, [1, 1])
    let bad = RadiusNativeTabSlot(id: "slot", root: .split(id: "root", axis: .vertical, children: children, sizes: [1]))
    XCTAssertThrowsError(try RadiusNativePaneKitAdapter.project(slot: bad, revision: 1, focusedCellID: nil))
  }
  func testSharedResizeMathMatchesExistingContract() throws {
    let result = try XCTUnwrap(RadiusNativeSplitResizeResolver.resolve(startSizes: [1, 2, 3], beforeIndex: 0, delta: 50, flexSpaceLength: 600))
    XCTAssertEqual(result.sizes, [1.5, 1.5, 3]); XCTAssertEqual(result.appliedDelta, 50)
    XCTAssertNil(RadiusNativeSplitResizeResolver.resolve(startSizes: [1, 1], beforeIndex: 0, delta: .nan, flexSpaceLength: 600))
  }
  func testDuplicateBrowserIdentityIsRejected() {
    let slot = RadiusNativeTabSlot(id: "slot", root: .split(id: "root", axis: .horizontal,
      children: [.leaf(id: "a", tabId: 7), .leaf(id: "b", tabId: 7)], sizes: [1, 1]))
    XCTAssertThrowsError(try RadiusNativePaneKitAdapter.project(slot: slot, revision: 1, focusedCellID: nil))
  }
}
