import CoreGraphics
import XCTest
@testable import RadiusNativeTabs

final class RadiusSplitDragCollectionTests: XCTestCase {
  func testNestedSplitRetainsAllLeavesGeometryAndOneRowAcrossDragDestinations() throws {
    for pinned in [false, true] { for axis in [RadiusNativeSplitAxis.horizontal, .vertical] {
      let layout = RadiusNativeTabLayout(slots: [.init(id: "slot", root: .split(id: "outer", axis: axis,
        children: [.leaf(id: "one", tabId: 1), .split(id: "inner", axis: axis == .horizontal ? .vertical : .horizontal,
          children: [.leaf(id: "two", tabId: 2), .leaf(id: "three", tabId: 3)], sizes: [0.35, 0.65])],
        sizes: [0.4, 0.6]))], activeSlotId: "slot", focusedCellId: "two")
      let state = RadiusNativeBrowserShellState(shellId: "nested-split-drag", activeTabId: 2,
        tabs: (1...4).map { .init(tabId: $0, title: "Tab \($0)", active: $0 == 2, pinned: pinned && $0 < 4) },
        tabGroups: [.init(id: "target", name: "Target", tabIds: [4])], splitLayout: layout)
      let source = try XCTUnwrap(RadiusTabLayoutEngine.presentationItems(state: state, contentWidth: 300)
        .first { $0.tabIds == [1, 2, 3] })
      for segment in source.segments.isEmpty ? [nil] : source.segments.map(Optional.some) {
        let presentation = RadiusTabDragPresentationBuilder.make(source: source, segment: segment)
        XCTAssertEqual(presentation.primaryTabID, segment?.tabId)
        XCTAssertEqual(presentation.sourceFrame, source.frame)
        XCTAssertEqual(presentation.ghostItem.segments, source.segments)
        XCTAssertNil(presentation.hiddenSegmentID)
        let command = RadiusTabDragPresentationBuilder.commandSource(presentation: presentation, source: source)
        XCTAssertEqual(command.tabIds, [1, 2, 3])
        for placement in [RadiusTabDragPlacement.normal(orderIndex: 0), .tearout,
          .pinnedTab(index: 0), .group(groupId: "target", orderIndex: 0, tabIndex: 0)] {
          let decision = RadiusTabDragPlacementDecision(placement: placement,
            previewState: .init(kind: .outside, direction: .down, sourceGroupId: nil,
              targetGroupId: nil, targetGroupTabIndex: nil, targetOrderIndex: 0),
            memory: .init(), sourceGroupPlaceholderSide: nil, sourceOrderIndex: 0,
            structuralProjectionRequired: true, targetItemID: nil, targetPosition: .before)
          let projection = RadiusTabDragSceneProjector.project(state: state, presentation: presentation,
            source: source, decision: decision)
          XCTAssertEqual(projection.state.splitLayout, layout)
          XCTAssertEqual(projection.ghostItem.tabIds, [1, 2, 3])
          let destination = try XCTUnwrap((projection.scene.pinnedRows + projection.scene.rows)
            .first { $0.id == projection.ghostRowID })
          XCTAssertEqual(projection.ghostItem.segments, destination.segments,
            "The ghost must use the destination's compact tile or expanded split contents")
          XCTAssertEqual(projection.ghostItem.title, destination.title)
          XCTAssertEqual(projection.ghostItem.kind, destination.kind)
          XCTAssertEqual(projection.ghostItem.pinned, destination.pinned)
          XCTAssertEqual(destination.segments.count, placement == .pinnedTab(index: 0) ? 0 : 3)
          let rows = (projection.scene.pinnedRows + projection.scene.rows).filter {
            $0.kind == .tab || $0.kind == .pinnedTab
          }
          XCTAssertEqual(rows.filter { !$0.tabIds.allSatisfy { $0 == 4 } }.count, 1)
          XCTAssertEqual(rows.first { $0.id == projection.ghostRowID }?.tabIds, [1, 2, 3])
          XCTAssertEqual(rows.flatMap(\.tabIds).sorted(), [1, 2, 3, 4])
        }
      }
    } }
  }
}
