import CoreGraphics
import XCTest
@testable import RadiusNativeTabs

/// Pure state/geometry. Does not create a window or mutate a browser.
final class RadiusPinnedDragRegressionTests: XCTestCase {
  private func tile(_ id: Int, x: CGFloat, y: CGFloat = 50) -> RadiusTabPresentationItem {
    .init(id: "tab:\(id)", kind: .pinnedTab, tabIds: [id], groupId: nil,
      title: "Tab \(id)", active: false, pinned: true, collapsed: false,
      frame: CGRect(x: x, y: y, width: 60, height: 40))
  }

  private func update(_ machine: inout RadiusTabDragPlacementMachine, point: CGPoint,
                      state: RadiusNativeBrowserShellState, items: [RadiusTabPresentationItem]) throws
    -> RadiusTabDragPlacementDecision {
    try XCTUnwrap(machine.update(point: point,
      draggedFrame: CGRect(x: point.x - 30, y: point.y - 20, width: 60, height: 40),
      state: state, items: items, projectsHeaderTop: 145, projectsBoundaryMaxY: 180,
      sidebarWidth: 248))
  }

  func testHorizontalPinnedReorderingDoesNotRequireVerticalMouseMovement() throws {
    let items = [tile(1, x: 8), tile(2, x: 76), tile(3, x: 144)]
    let state = RadiusNativeBrowserShellState(shellId: "horizontal",
      tabs: (1...3).map { .init(tabId: $0, title: "Tab \($0)", pinned: true) })
    var machine = RadiusTabDragPlacementMachine()
    machine.begin(source: items[0], draggedTabIds: [1], state: state, point: CGPoint(x: 38, y: 70))
    let decision = try update(&machine, point: CGPoint(x: 200, y: 70), state: state, items: items)
    XCTAssertEqual(decision.placement, .pinnedTab(index: 2))
    XCTAssertEqual(decision.targetItemID, "tab:3")
    XCTAssertEqual(decision.targetPosition, .after)
  }

  func testPinnedHysteresisRetainsAcceptedAnchorAndAllowsRealReversal() throws {
    let items = [tile(1, x: 8), tile(2, x: 76), tile(3, x: 144)]
    let state = RadiusNativeBrowserShellState(shellId: "reverse",
      tabs: (1...3).map { .init(tabId: $0, title: "Tab \($0)", pinned: true) })
    var machine = RadiusTabDragPlacementMachine()
    machine.begin(source: items[0], draggedTabIds: [1], state: state, point: CGPoint(x: 38, y: 70))
    let accepted = try update(&machine, point: CGPoint(x: 175, y: 85), state: state, items: items)
    XCTAssertEqual(accepted.placement, .pinnedTab(index: 2))
    for x in [173.0, 175, 173, 174] {
      let held = try update(&machine, point: CGPoint(x: x, y: 85), state: state, items: items)
      XCTAssertEqual(held.placement, accepted.placement)
      XCTAssertEqual(held.targetItemID, accepted.targetItemID)
      XCTAssertEqual(held.targetPosition, accepted.targetPosition)
      let drop = try XCTUnwrap(held.resolvedDrop(source: items[0], state: state, items: items))
      XCTAssertEqual(drop.targetItem.id, "tab:3")
      XCTAssertEqual(drop.targetPosition, .after)
    }
    let reversed = try update(&machine, point: CGPoint(x: 145, y: 85), state: state, items: items)
    XCTAssertEqual(reversed.placement, .pinnedTab(index: 1))
    XCTAssertEqual(reversed.targetPosition, .before)
  }

  func testPinnedPreviewIndexCountsSplitTilesNotTheirLeaves() throws {
    let layout = RadiusNativeTabLayout(slots: [
      .init(id: "split-slot", root: .split(id: "split", axis: .horizontal,
        children: [.leaf(id: "cell1", tabId: 1), .leaf(id: "cell2", tabId: 2)], sizes: [0.5, 0.5])),
      .init(id: "third", root: .leaf(id: "cell3", tabId: 3)),
      .init(id: "fourth", root: .leaf(id: "cell4", tabId: 4)),
    ])
    let state = RadiusNativeBrowserShellState(shellId: "split-target", tabs: [
      .init(tabId: 1, title: "One", pinned: true), .init(tabId: 2, title: "Two", pinned: true),
      .init(tabId: 3, title: "Three", pinned: true), .init(tabId: 4, title: "Moving"),
    ], splitLayout: layout)
    let scene = RadiusSidebarSceneBuilder.build(state: state)
    let source = try XCTUnwrap(scene.rows.first { $0.tabIds == [4] })
    let target = try XCTUnwrap(scene.pinnedRows.first { $0.tabIds == [1, 2] })
    var machine = RadiusTabDragPlacementMachine()
    machine.begin(source: source, draggedTabIds: [4], state: state, point: CGPoint(x: 100, y: 300))
    let point = CGPoint(x: target.frame.maxX - 2, y: target.frame.midY)
    let decision = try XCTUnwrap(machine.update(point: point, draggedFrame: source.frame,
      state: state, items: scene.pinnedRows + scene.rows, projectsHeaderTop: scene.projectsHeaderTop,
      projectsBoundaryMaxY: scene.projectsHeaderTop + 40, sidebarWidth: 248))
    XCTAssertEqual(decision.placement, .pinnedTab(index: 1))
    let projection = RadiusTabDragSceneProjector.project(state: state,
      presentation: RadiusTabDragPresentationBuilder.make(source: source), source: source, decision: decision)
    XCTAssertEqual(projection.state.tabs.map(\.tabId), [1, 2, 4, 3])
    XCTAssertEqual(projection.scene.pinnedRows.map(\.tabIds), [[1, 2], [4], [3]])
    XCTAssertEqual(state.tabs.map(\.tabId), [1, 2, 3, 4], "Preview must not change authoritative state")
  }

  func testProjectionCacheReusesStableTargetsAndInvalidatesForStateAndPlacement() throws {
    let state = RadiusNativeBrowserShellState(shellId: "cache", tabs:
      (1...200).map { .init(tabId: $0, title: "Tab \($0)", pinned: $0 < 4) })
    let source = tile(1, x: 8)
    let presentation = RadiusTabDragPresentationBuilder.make(source: source)
    func decision(_ placement: RadiusTabDragPlacement = .pinnedTab(index: 2), up: Bool = false)
      -> RadiusTabDragPlacementDecision {
      .init(placement: placement, previewState: .init(kind: .outside, direction: up ? .up : .down,
        sourceGroupId: nil, targetGroupId: nil, targetGroupTabIndex: nil, targetOrderIndex: 0),
        memory: .init(), sourceGroupPlaceholderSide: nil, sourceOrderIndex: 0,
        structuralProjectionRequired: false, targetItemID: "tab:3", targetPosition: .after)
    }
    var cache = RadiusTabDragProjectionCache()
    for i in 0..<1_000 {
      let result = cache.project(state: state, presentation: presentation, source: source,
        decision: decision(up: i.isMultiple(of: 2)), style: .radius)
      XCTAssertEqual(result.scene.pinnedRows.map(\.tabIds), [[2], [3], [1]])
    }
    XCTAssertEqual(cache.buildCount, 1, "Pointer jitter must not rebuild a 200-tab scene")
    _ = cache.project(state: state, presentation: presentation, source: source,
      decision: decision(.pinnedTab(index: 0)), style: .radius)
    XCTAssertEqual(cache.buildCount, 2)
    let updated = RadiusNativeBrowserShellState(revision: 2, shellId: "cache", dark: true,
      activeTabId: 4, sidebarWidth: 300, tabs: state.tabs)
    let refreshed = cache.project(state: updated, presentation: presentation, source: source,
      decision: decision(.pinnedTab(index: 0)), style: .radius)
    XCTAssertEqual(cache.buildCount, 3)
    XCTAssertTrue(refreshed.state.dark)
    XCTAssertEqual(refreshed.state.activeTabId, 4)
    XCTAssertEqual(refreshed.state.sidebarWidth, 300)
    cache.reset()
    _ = cache.project(state: updated, presentation: presentation, source: source,
      decision: decision(), style: .radius)
    XCTAssertEqual(cache.buildCount, 1)
  }

  func testPinnedSourceAfterSplitBeginsAtItsTileIndex() throws {
    let state = RadiusNativeBrowserShellState(shellId: "source-index", tabs:
      (1...3).map { .init(tabId: $0, title: "Tab \($0)", pinned: true) },
      splitLayout: .init(slots: [.init(id: "split", root: .split(id: "node", axis: .horizontal,
        children: [.leaf(id: "one", tabId: 1), .leaf(id: "two", tabId: 2)], sizes: [0.5, 0.5]))]))
    var machine = RadiusTabDragPlacementMachine()
    machine.begin(source: tile(3, x: 76), draggedTabIds: [3], state: state, point: CGPoint(x: 100, y: 70))
    XCTAssertEqual(machine.placement, .pinnedTab(index: 1))
  }
}
