import CoreGraphics
import XCTest
@testable import RadiusNativeTabs

final class RadiusTabChromeLayoutTests: XCTestCase {
  func testNormalTabChromeUsesCenteredRadiusBoxes() {
    let geometry = RadiusTabChromeLayoutEngine.layout(
      bounds: CGRect(x: 0, y: 0, width: 210, height: 34),
      variant: .normal
    )

    XCTAssertEqual(geometry.surfaceFrame, CGRect(x: 0, y: 0, width: 210, height: 34))
    XCTAssertEqual(geometry.iconFrame, CGRect(x: 8, y: 8, width: 18, height: 18))
    XCTAssertEqual(geometry.titleFrame, CGRect(x: 34, y: 0, width: 168, height: 34))
    XCTAssertEqual(geometry.closeFrame, CGRect(x: 182, y: 6, width: 22, height: 22))
    XCTAssertEqual(geometry.statusFrame, CGRect(x: 190, y: 10, width: 14, height: 14))
  }

  func testGroupedTabDoesNotApplyASecondInternalIndent() {
    let geometry = RadiusTabChromeLayoutEngine.layout(
      bounds: CGRect(x: 0, y: 0, width: 182, height: 34),
      variant: .grouped
    )

    XCTAssertEqual(geometry.surfaceFrame, CGRect(x: 0, y: 0, width: 182, height: 34))
    XCTAssertEqual(geometry.iconFrame, CGRect(x: 8, y: 9, width: 16, height: 16))
    XCTAssertEqual(geometry.titleFrame, CGRect(x: 32, y: 0, width: 142, height: 34))
  }

  func testSplitSegmentsReserveTrailingControlsAtRest() throws {
    let geometry = RadiusTabChromeLayoutEngine.layout(
      bounds: CGRect(x: 0, y: 0, width: 210, height: 34),
      variant: .split(segmentStatusVisible: [false, false])
    )

    XCTAssertEqual(geometry.splitSegments.count, 2)
    let first = try XCTUnwrap(geometry.splitSegments.first)
    let second = try XCTUnwrap(geometry.splitSegments.last)
    XCTAssertEqual(first.frame, CGRect(x: 8, y: 0, width: 96, height: 34))
    XCTAssertEqual(second.frame, CGRect(x: 106, y: 0, width: 96, height: 34))
    XCTAssertEqual(first.iconFrame, CGRect(x: 1, y: 9, width: 16, height: 16))
    XCTAssertEqual(second.iconFrame, CGRect(x: 5, y: 9, width: 16, height: 16))
    XCTAssertEqual(first.closeFrame, CGRect(x: 74, y: 6, width: 22, height: 22))
    XCTAssertEqual(first.titleFrame, CGRect(x: 22, y: 0, width: 50, height: 34))
    XCTAssertEqual(second.titleFrame, CGRect(x: 26, y: 0, width: 46, height: 34))
  }

  func testSplitStatusConsumesSpaceBeforeThePersistentCloseSlot() throws {
    let geometry = RadiusTabChromeLayoutEngine.layout(
      bounds: CGRect(x: 0, y: 0, width: 210, height: 34),
      variant: .split(segmentStatusVisible: [true, false])
    )
    let first = try XCTUnwrap(geometry.splitSegments.first)

    XCTAssertEqual(first.statusFrame, CGRect(x: 60, y: 10, width: 14, height: 14))
    XCTAssertEqual(first.titleFrame, CGRect(x: 22, y: 0, width: 36, height: 34))
  }

  func testDragPresentationUsesASeparateStableGhostIdentity() {
    let source = RadiusTabPresentationItem(
      id: "slot:split-a",
      kind: .tab,
      tabIds: [1, 2],
      groupId: nil,
      title: "One · Two",
      active: true,
      pinned: false,
      collapsed: false,
      segments: [
        RadiusTabSegmentPresentation(
          id: "cell:1",
          tabId: 1,
          title: "One",
          active: true,
          loading: false,
          audible: false,
          muted: false,
          favicons: []
        ),
      ],
      frame: CGRect(x: 8, y: 100, width: 210, height: 34)
    )

    let presentation = RadiusTabDragPresentationBuilder.make(source: source)
    XCTAssertEqual(presentation.sourceItemID, source.id)
    XCTAssertEqual(presentation.draggedTabIds, [1, 2])
    XCTAssertEqual(presentation.ghostItem.id, "drag-ghost:\(source.id)")
    XCTAssertEqual(presentation.ghostItem.frame, source.frame)
    XCTAssertEqual(presentation.ghostItem.segments, source.segments)
  }

  func testDraggingASplitSegmentDoesNotCreateAPartialCollectionSlot() throws {
    let segment = RadiusTabSegmentPresentation(
      id: "cell:1",
      tabId: 1,
      title: "One",
      active: true,
      loading: false,
      audible: false,
      muted: false,
      favicons: []
    )
    let source = RadiusTabPresentationItem(
      id: "slot:split-a",
      kind: .tab,
      tabIds: [1, 2],
      groupId: nil,
      title: "One · Two",
      active: true,
      pinned: false,
      collapsed: false,
      segments: [segment],
      frame: CGRect(x: 8, y: 8, width: 210, height: 34)
    )
    let target = RadiusTabPresentationItem(
      id: "slot:tab:3",
      kind: .tab,
      tabIds: [3],
      groupId: nil,
      title: "Three",
      active: false,
      pinned: false,
      collapsed: false,
      frame: CGRect(x: 8, y: 46, width: 210, height: 34)
    )
    let trailing = RadiusTabPresentationItem(
      id: "slot:tab:4",
      kind: .tab,
      tabIds: [4],
      groupId: nil,
      title: "Four",
      active: false,
      pinned: false,
      collapsed: false,
      frame: CGRect(x: 8, y: 84, width: 210, height: 34)
    )
    let presentation = RadiusTabDragPresentationBuilder.make(
      source: source,
      segment: segment
    )
    let drop = RadiusResolvedTabDrop(
      targetItem: target,
      index: 2,
      targetGroupId: nil,
      targetGroupTabIndex: nil,
      targetPinned: false,
      targetPinnedIndex: nil,
      targetPosition: .after
    )
    let projection =
      RadiusTabDragPresentationBuilder.partialSplitProjection(
        presentation: presentation,
        source: source,
        drop: drop,
        items: [source, target, trailing],
        rowSpacing: 4
      )

    XCTAssertNil(presentation.hiddenSegmentID)
    XCTAssertEqual(presentation.primaryTabID, segment.tabId)
    XCTAssertEqual(presentation.draggedTabIds, [1, 2])
    XCTAssertEqual(presentation.ghostItem.segments, source.segments)
    XCTAssertEqual(presentation.ghostItem.frame, source.frame)
    XCTAssertNil(projection)
  }
}
