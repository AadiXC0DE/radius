import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusCollapsedSpaceSelectionTests: XCTestCase {
  private func state(active: Int? = 2, collapsed: Bool = true, groupCollapsed: Bool = false,
                     split: Bool = false, pinned: Bool = true, dark: Bool = false,
                     projectsCollapsed: Bool = false, width: Double = 290) -> RadiusNativeBrowserShellState {
    .init(shellId: "collapsed-space", dark: dark, activeTabId: active, sidebarWidth: width,
      projectsCollapsed: projectsCollapsed,
      tabs: (1...7).map { .init(tabId: $0, title: $0 == 2 ? "New Chat" : "Tab \($0)", active: $0 == active) },
      tabGroups: [
        .init(id: "g", name: "Main workspace", tabIds: [1, 2, 3], collapsed: groupCollapsed,
          pinned: pinned, kind: "project-chat", projectId: "space"),
        .init(id: "worktree", name: "Other worktree", tabIds: [4, 5],
          pinned: pinned, kind: "project-chat", projectId: "space"),
        .init(id: "other", name: "Other project", tabIds: [6],
          pinned: pinned, kind: "project-chat", projectId: "other-space"),
      ],
      tabSections: [
        .init(id: "space", title: "My space", groupIds: ["g", "worktree"], collapsed: collapsed),
        .init(id: "other-space", title: "Other space", groupIds: ["other"], collapsed: true),
      ],
      splitLayout: split ? .init(slots: [.init(id: "pair", root: .split(id: "split", axis: .horizontal,
        children: [.leaf(id: "a", tabId: 1), .leaf(id: "b", tabId: 2)], sizes: [0.5, 0.5]))],
        activeSlotId: "pair", focusedCellId: active == 1 ? "a" : "b") : .init())
  }

  private func scene(_ state: RadiusNativeBrowserShellState) -> RadiusSidebarScene {
    RadiusSidebarSceneBuilder.build(state: state, style: .sidebarBrowser)
  }

  func testLegacySectionCollapseDoesNotHideFolderMenusOrChangeNativeGroupCollapse() throws {
    for active: Int? in [nil, 1, 2, 4, 6, 7, 99] {
      for groupCollapsed in [false, true] {
        for split in [false, true] {
          for pinned in [false, true] {
            for width in [180.0, 220, 290, 360] {
              let legacy = scene(state(active: active, groupCollapsed: groupCollapsed,
                split: split, pinned: pinned, width: width))
              let expanded = scene(state(active: active, collapsed: false,
                groupCollapsed: groupCollapsed, split: split, pinned: pinned, width: width))
              XCTAssertEqual(legacy.rows.map(\.id), expanded.rows.map(\.id))
              XCTAssertEqual(legacy.rows.map(\.frame), expanded.rows.map(\.frame))
              XCTAssertEqual(legacy.rows.filter { $0.kind == .groupHeader }.map(\.groupId),
                ["g", "worktree", "other"])
              XCTAssertFalse(legacy.chromeItems.contains { $0.kind == .sectionHeader })
              if split && (active == 1 || active == 2) {
                let row = try XCTUnwrap(legacy.rows.first { $0.kind == .tab && $0.active })
                XCTAssertEqual(row.tabIds, [1, 2])
                XCTAssertEqual(row.segments.filter(\.active).map(\.tabId), [active!])
              }
            }
          }
        }
      }
    }
  }

  func testWholeProjectsToggleRemainsIndependent() {
    XCTAssertTrue(scene(state(projectsCollapsed: true)).rows.filter { $0.groupId != nil }.isEmpty)
    let visible = scene(state())
    XCTAssertEqual(visible.rows.filter { $0.kind == .tab && $0.groupId != nil }.map(\.tabIds),
      [[1], [2], [3], [4], [5], [6]])
  }
}
