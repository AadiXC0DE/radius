import CoreGraphics
import Foundation
import XCTest
@testable import RadiusNativeTabs

private struct InteractionFixture: Decodable {
  struct Policy: Decodable {
    let normalActivationDistance: Double
    let pinnedActivationDistance: Double
    let reorderAdvanceDistance: Double
    let reverseHysteresisDistance: Double
    let collapsedGroupOpenDelayMilliseconds: Double
    let tearOutDistance: Double
    let groupBottomExitCenterOffset: Double
    let groupBottomReentryCenterInset: Double
    let groupDraggedSlotBoundaryOffset: Double
    let groupTopEntryCenterInset: Double
    let groupTopExitCenterInset: Double
    let groupTopReentryCenterInset: Double
    let groupBottomEntryCenterInset: Double
  }

  struct Point: Decodable {
    let x: Double
    let y: Double
  }

  struct Item: Decodable {
    let id: String
    let kind: RadiusTabPresentationKind
    let tabId: Int?
    let x: Double
    let y: Double
    let width: Double
    let height: Double
    let groupId: String?
  }

  struct Update: Decodable {
    let x: Double
    let y: Double
    let phase: RadiusTabDragPhase
    let targetItemId: String?
  }

  struct Trace: Decodable {
    let name: String
    let items: [Item]
    let draggedItemId: String
    let begin: Point
    let updates: [Update]
    let endTargetItemId: String?
  }

  let version: Int
  let policy: Policy
  let traces: [Trace]
}

final class RadiusTabInteractionConformanceTests: XCTestCase {
  private func item(
    _ id: String,
    kind: RadiusTabPresentationKind = .tab,
    tabIds: [Int],
    groupId: String? = nil,
    pinned: Bool = false,
    collapsed: Bool = false,
    frame: CGRect
  ) -> RadiusTabPresentationItem {
    RadiusTabPresentationItem(
      id: id,
      kind: kind,
      tabIds: tabIds,
      groupId: groupId,
      title: id,
      active: false,
      pinned: pinned,
      collapsed: collapsed,
      frame: frame
    )
  }

  func testNativeInteractionMatchesSharedConformanceFixtures() throws {
    let url = try XCTUnwrap(Bundle.module.resourceURL)
      .appendingPathComponent("Fixtures/tab-interaction-conformance.json")
    let fixture = try JSONDecoder().decode(InteractionFixture.self, from: Data(contentsOf: url))
    XCTAssertEqual(fixture.version, 1)

    let policy = RadiusTabInteractionPolicy(
      normalActivationDistance: fixture.policy.normalActivationDistance,
      pinnedActivationDistance: fixture.policy.pinnedActivationDistance,
      reorderAdvanceDistance: fixture.policy.reorderAdvanceDistance,
      reverseHysteresisDistance: fixture.policy.reverseHysteresisDistance,
      collapsedGroupOpenDelayMilliseconds: fixture.policy.collapsedGroupOpenDelayMilliseconds,
      tearOutDistance: fixture.policy.tearOutDistance,
      groupBottomExitCenterOffset: fixture.policy.groupBottomExitCenterOffset,
      groupBottomReentryCenterInset: fixture.policy.groupBottomReentryCenterInset,
      groupDraggedSlotBoundaryOffset: fixture.policy.groupDraggedSlotBoundaryOffset,
      groupTopEntryCenterInset: fixture.policy.groupTopEntryCenterInset,
      groupTopExitCenterInset: fixture.policy.groupTopExitCenterInset,
      groupTopReentryCenterInset: fixture.policy.groupTopReentryCenterInset,
      groupBottomEntryCenterInset: fixture.policy.groupBottomEntryCenterInset
    )
    XCTAssertEqual(policy, .radius)

    for trace in fixture.traces {
      let items = trace.items.map { item in
        RadiusTabPresentationItem(
          id: item.id,
          kind: item.kind,
          tabIds: item.tabId.map { [$0] } ?? [],
          groupId: item.groupId,
          title: item.id,
          active: false,
          pinned: item.kind == .pinnedTab,
          collapsed: false,
          frame: CGRect(x: item.x, y: item.y, width: item.width, height: item.height)
        )
      }
      let dragged = try XCTUnwrap(items.first(where: { $0.id == trace.draggedItemId }))
      var machine = RadiusTabInteractionMachine(policy: policy)
      machine.begin(item: dragged, point: CGPoint(x: trace.begin.x, y: trace.begin.y))

      for update in trace.updates {
        let target = machine.update(
          point: CGPoint(x: update.x, y: update.y),
          items: items
        )
        XCTAssertEqual(machine.phase, update.phase, trace.name)
        XCTAssertEqual(target?.itemID, update.targetItemId, trace.name)
      }
      XCTAssertEqual(machine.end()?.itemID, trace.endTargetItemId, trace.name)
      XCTAssertNil(machine.end(), trace.name)
    }
  }

  func testDropResolverJoinsCollapsedGroupByStableIdentity() throws {
    let state = RadiusNativeBrowserShellState(
      shellId: "drop-group",
      tabs: [
        RadiusNativeTab(tabId: 1, title: "One"),
        RadiusNativeTab(tabId: 2, title: "Two"),
        RadiusNativeTab(tabId: 3, title: "Three"),
      ],
      tabGroups: [
        RadiusNativeTabGroup(
          id: "group-a",
          name: "Group",
          tabIds: [2],
          collapsed: true
        ),
      ]
    )
    let source = item(
      "slot:tab:1",
      tabIds: [1],
      frame: CGRect(x: 8, y: 210, width: 210, height: 34)
    )
    let group = item(
      "group:group-a",
      kind: .groupHeader,
      tabIds: [2],
      groupId: "group-a",
      collapsed: true,
      frame: CGRect(x: 8, y: 120, width: 204, height: 34)
    )
    let trailing = item(
      "slot:tab:3",
      tabIds: [3],
      frame: CGRect(x: 8, y: 210, width: 210, height: 34)
    )

    let drop = try XCTUnwrap(RadiusTabDropResolver.tabDrop(
      source: source,
      point: CGPoint(x: 80, y: 130),
      state: state,
      items: [group, source, trailing],
      projectsHeaderTop: 40,
      projectsBoundaryMaxY: 80
    ))

    XCTAssertEqual(drop.targetItem.id, group.id)
    XCTAssertEqual(drop.targetGroupId, "group-a")
    XCTAssertEqual(drop.targetGroupTabIndex, 0)
    XCTAssertEqual(drop.index, 1)
    XCTAssertFalse(drop.targetPinned)
    XCTAssertEqual(drop.targetPosition, .before)
  }

  func testDropResolverPinsAndUnpinsAcrossSidebarBands() throws {
    let state = RadiusNativeBrowserShellState(
      shellId: "drop-pinned",
      tabs: [
        RadiusNativeTab(tabId: 1, title: "Pinned", pinned: true),
        RadiusNativeTab(tabId: 2, title: "Normal"),
      ]
    )
    let pinned = item(
      "slot:tab:1",
      kind: .pinnedTab,
      tabIds: [1],
      pinned: true,
      frame: CGRect(x: 8, y: 8, width: 102, height: 40)
    )
    let normal = item(
      "slot:tab:2",
      tabIds: [2],
      frame: CGRect(x: 8, y: 180, width: 210, height: 34)
    )

    let pinDrop = try XCTUnwrap(RadiusTabDropResolver.tabDrop(
      source: normal,
      point: CGPoint(x: 100, y: 28),
      state: state,
      items: [pinned, normal],
      projectsHeaderTop: 60,
      projectsBoundaryMaxY: 120
    ))
    XCTAssertTrue(pinDrop.targetPinned)
    XCTAssertEqual(pinDrop.targetPinnedIndex, 1)
    XCTAssertEqual(pinDrop.targetPosition, .after)

    let unpinDrop = try XCTUnwrap(RadiusTabDropResolver.tabDrop(
      source: pinned,
      point: CGPoint(x: 80, y: 190),
      state: state,
      items: [pinned, normal],
      projectsHeaderTop: 60,
      projectsBoundaryMaxY: 120
    ))
    XCTAssertFalse(unpinDrop.targetPinned)
    XCTAssertNil(unpinDrop.targetPinnedIndex)
    XCTAssertEqual(unpinDrop.targetItem.id, normal.id)
  }

  func testSplitRowsReorderAsOneAtomicPresentationItem() {
    let split = item(
      "slot:split-a",
      tabIds: [1, 2],
      frame: CGRect(x: 8, y: 8, width: 210, height: 34)
    )
    let trailing = item(
      "slot:tab:3",
      tabIds: [3],
      frame: CGRect(x: 8, y: 46, width: 210, height: 34)
    )
    var machine = RadiusTabInteractionMachine()
    machine.begin(item: split, point: CGPoint(x: 20, y: 25))
    _ = machine.update(point: CGPoint(x: 20, y: 65), items: [split, trailing])

    XCTAssertEqual(machine.acceptedTarget?.itemID, trailing.id)
    XCTAssertEqual(machine.projectedFrames(items: [split, trailing]), [
      split.id: trailing.frame,
      trailing.id: split.frame,
    ])
  }

  func testHorizontalMovementLiftsTheTabWithoutSelectingANeighbor() {
    let source = item(
      "slot:tab:1",
      tabIds: [1],
      frame: CGRect(x: 8, y: 8, width: 210, height: 34)
    )
    let trailing = item(
      "slot:tab:2",
      tabIds: [2],
      frame: CGRect(x: 8, y: 46, width: 210, height: 34)
    )
    var machine = RadiusTabInteractionMachine()
    machine.begin(item: source, point: CGPoint(x: 20, y: 25))

    XCTAssertEqual(machine.update(point: CGPoint(x: 80, y: 27), items: [source, trailing])?.itemID, source.id)
    XCTAssertEqual(machine.phase, .reordering)
  }

  func testTabProjectionDoesNotDisappearAtAGroupBoundary() {
    let source = item(
      "slot:tab:1",
      tabIds: [1],
      frame: CGRect(x: 8, y: 8, width: 210, height: 34)
    )
    let grouped = item(
      "slot:tab:2",
      tabIds: [2],
      groupId: "group-a",
      frame: CGRect(x: 32, y: 84, width: 182, height: 34)
    )
    var machine = RadiusTabInteractionMachine()
    machine.begin(item: source, point: CGPoint(x: 20, y: 25))
    _ = machine.update(point: CGPoint(x: 80, y: 101), items: [source, grouped])

    XCTAssertEqual(machine.projectedFrames(items: [source, grouped]), [
      source.id: grouped.frame,
      grouped.id: source.frame,
    ])
  }

  func testDropResolversKeepSourceAsANoOpTarget() throws {
    let state = RadiusNativeBrowserShellState(
      shellId: "drop-no-op",
      tabs: [
        RadiusNativeTab(tabId: 1, title: "One"),
        RadiusNativeTab(tabId: 2, title: "Two"),
      ],
      tabGroups: [
        RadiusNativeTabGroup(id: "group-a", name: "A", tabIds: [1]),
        RadiusNativeTabGroup(id: "group-b", name: "B", tabIds: [2]),
      ]
    )
    let sourceTab = item(
      "slot:tab:1",
      tabIds: [1],
      frame: CGRect(x: 8, y: 180, width: 210, height: 34)
    )
    let siblingTab = item(
      "slot:tab:2",
      tabIds: [2],
      frame: CGRect(x: 8, y: 218, width: 210, height: 34)
    )
    let tabDrop = try XCTUnwrap(RadiusTabDropResolver.tabDrop(
      source: sourceTab,
      point: CGPoint(x: 80, y: sourceTab.frame.midY),
      state: state,
      items: [sourceTab, siblingTab],
      projectsHeaderTop: 60,
      projectsBoundaryMaxY: 120
    ))
    XCTAssertEqual(tabDrop.targetItem.id, sourceTab.id)

    let sourceGroup = item(
      "group:group-a",
      kind: .groupHeader,
      tabIds: [1],
      groupId: "group-a",
      frame: CGRect(x: 8, y: 180, width: 210, height: 34)
    )
    let siblingGroup = item(
      "group:group-b",
      kind: .groupHeader,
      tabIds: [2],
      groupId: "group-b",
      frame: CGRect(x: 8, y: 256, width: 210, height: 34)
    )
    let groupDrop = try XCTUnwrap(RadiusTabDropResolver.groupDrop(
      source: sourceGroup,
      point: CGPoint(x: 80, y: sourceGroup.frame.midY),
      state: state,
      items: [sourceGroup, siblingGroup],
      projectsBoundaryMaxY: 120
    ))
    XCTAssertEqual(groupDrop.targetItem?.id, sourceGroup.id)
  }

  func testGroupProjectionMovesEveryRowAsOneVariableHeightBlock() {
    let groupAHeader = item(
      "group:a",
      kind: .groupHeader,
      tabIds: [1],
      groupId: "a",
      frame: CGRect(x: 8, y: 0, width: 210, height: 34)
    )
    let groupATab = item(
      "slot:a:1",
      tabIds: [1],
      groupId: "a",
      frame: CGRect(x: 8, y: 38, width: 210, height: 34)
    )
    let groupASpacer = item(
      "spacer:a",
      kind: .groupSpacer,
      tabIds: [],
      groupId: "a",
      frame: CGRect(x: 8, y: 76, width: 210, height: 4)
    )
    let groupBHeader = item(
      "group:b",
      kind: .groupHeader,
      tabIds: [2],
      groupId: "b",
      frame: CGRect(x: 8, y: 84, width: 210, height: 34)
    )
    let groupBSpacer = item(
      "spacer:b",
      kind: .groupSpacer,
      tabIds: [],
      groupId: "b",
      frame: CGRect(x: 8, y: 122, width: 210, height: 4)
    )
    let items = [
      groupAHeader,
      groupATab,
      groupASpacer,
      groupBHeader,
      groupBSpacer,
    ]
    var machine = RadiusTabInteractionMachine()
    machine.begin(item: groupAHeader, point: CGPoint(x: 20, y: 17))
    _ = machine.update(point: CGPoint(x: 20, y: 101), items: items)

    let frames = machine.projectedFrames(items: items)
    XCTAssertEqual(frames[groupBHeader.id]?.minY, 0)
    XCTAssertEqual(frames[groupBSpacer.id]?.minY, 38)
    XCTAssertEqual(frames[groupAHeader.id]?.minY, 46)
    XCTAssertEqual(frames[groupATab.id]?.minY, 84)
    XCTAssertEqual(frames[groupASpacer.id]?.minY, 122)
  }

  func testGroupProjectionReordersAgainstStandaloneTabBlocks() throws {
    let groupHeader = item(
      "group:a",
      kind: .groupHeader,
      tabIds: [1],
      groupId: "a",
      frame: CGRect(x: 8, y: 0, width: 210, height: 34)
    )
    let groupTab = item(
      "slot:a:1",
      tabIds: [1],
      groupId: "a",
      frame: CGRect(x: 8, y: 38, width: 210, height: 34)
    )
    let groupSpacer = item(
      "spacer:a",
      kind: .groupSpacer,
      tabIds: [],
      groupId: "a",
      frame: CGRect(x: 8, y: 76, width: 210, height: 4)
    )
    let standalone = item(
      "slot:standalone",
      tabIds: [2],
      frame: CGRect(x: 8, y: 84, width: 210, height: 34)
    )
    let trailingHeader = item(
      "group:b",
      kind: .groupHeader,
      tabIds: [3],
      groupId: "b",
      frame: CGRect(x: 8, y: 122, width: 210, height: 34)
    )
    let trailingSpacer = item(
      "spacer:b",
      kind: .groupSpacer,
      tabIds: [],
      groupId: "b",
      frame: CGRect(x: 8, y: 160, width: 210, height: 4)
    )
    let items = [
      groupHeader,
      groupTab,
      groupSpacer,
      standalone,
      trailingHeader,
      trailingSpacer,
    ]
    var machine = RadiusTabInteractionMachine()
    machine.begin(item: groupHeader, point: CGPoint(x: 20, y: 17))
    XCTAssertEqual(
      machine.update(point: CGPoint(x: 20, y: 40), items: items)?.itemID,
      standalone.id,
      "the dragged group's bottom edge crossed the standalone row midpoint"
    )

    let frames = machine.projectedFrames(items: items)
    XCTAssertEqual(frames[standalone.id]?.minY, 0)
    XCTAssertEqual(frames[groupHeader.id]?.minY, 38)
    XCTAssertEqual(frames[groupTab.id]?.minY, 76)
    XCTAssertEqual(frames[groupSpacer.id]?.minY, 114)
    XCTAssertEqual(frames[trailingHeader.id], trailingHeader.frame)

    let state = RadiusNativeBrowserShellState(
      shellId: "group-standalone-drop",
      tabs: [
        RadiusNativeTab(tabId: 1, title: "Grouped"),
        RadiusNativeTab(tabId: 2, title: "Standalone"),
        RadiusNativeTab(tabId: 3, title: "Trailing"),
      ],
      tabGroups: [
        RadiusNativeTabGroup(id: "a", name: "A", tabIds: [1]),
        RadiusNativeTabGroup(id: "b", name: "B", tabIds: [3]),
      ]
    )
    let drop = try XCTUnwrap(RadiusTabDropResolver.groupDrop(
      source: groupHeader,
      point: CGPoint(x: 20, y: 40),
      state: state,
      items: items,
      projectsBoundaryMaxY: -1,
      acceptedTargetItemID: standalone.id
    ))
    XCTAssertEqual(drop.targetItem?.id, standalone.id)
    XCTAssertEqual(drop.index, 1)
    XCTAssertEqual(drop.targetSectionIndex, 0)
  }
}
