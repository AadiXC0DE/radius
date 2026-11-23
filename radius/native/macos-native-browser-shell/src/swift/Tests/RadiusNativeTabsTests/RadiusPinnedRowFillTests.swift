import CoreGraphics
import Foundation
import XCTest
@testable import RadiusNativeTabs

final class RadiusPinnedRowFillTests: XCTestCase {
  func testSevenPinnedTilesBalanceFourThenThree() throws {
    let state = RadiusNativeBrowserShellState(shellId: "seven-pinned",
      tabs: (1...7).map { .init(tabId: $0, title: "Pinned \($0)", pinned: true) })
    let tiles = RadiusTabLayoutEngine.presentationItems(state: state, contentWidth: 350)
    XCTAssertEqual(tiles.count, 7)
    XCTAssertEqual(tiles.prefix(4).map(\.frame.minY), Array(repeating: 8, count: 4))
    XCTAssertEqual(tiles.suffix(3).map(\.frame.minY), Array(repeating: 54, count: 3))
    let last = try XCTUnwrap(tiles.last)
    XCTAssertEqual(last.frame.minY, 54)
    XCTAssertEqual(last.frame.minX, 239)
    XCTAssertEqual(last.frame.maxX, 348, "The final row must use the same outer edges as the full row")
  }

  func testEveryOccupiedRowFillsWidthWithoutRoundingOverflow() throws {
    for count in [0, 1, 2, 6, 7, 8, 10, 12, 13, 100] {
      for width in [180.0, 220, 248, 330, 350, 351, 351.5, 420] {
        let state = RadiusNativeBrowserShellState(shellId: "row-matrix", sidebarWidth: width,
          tabs: (0..<count).map { .init(tabId: $0 + 1, title: "Pinned \($0 + 1)", pinned: true) })
        let items = RadiusTabLayoutEngine.presentationItems(state: state, contentWidth: width)
        XCTAssertEqual(items.flatMap(\.tabIds), state.tabs.map(\.tabId))
        for row in Dictionary(grouping: items, by: \.frame.minY).values {
          XCTAssertEqual(try XCTUnwrap(row.first).frame.minX, 8)
          XCTAssertEqual(try XCTUnwrap(row.last).frame.maxX, width - 2, accuracy: 0.0001,
            "count=\(count), width=\(width)")
          for (left, right) in zip(row, row.dropFirst()) {
            XCTAssertEqual(right.frame.minX - left.frame.maxX, 6, accuracy: 0.0001)
            XCTAssertLessThanOrEqual(abs(left.frame.width - right.frame.width), 1)
          }
          for tile in row {
            XCTAssertGreaterThan(tile.frame.width, 0)
            XCTAssertEqual(tile.frame.height, 40)
            let chrome = RadiusTabChromeLayoutEngine.layout(
              bounds: .init(origin: .zero, size: tile.frame.size), variant: .pinned)
            XCTAssertEqual(chrome.iconFrame.midX, tile.frame.width / 2, accuracy: 0.5,
              "Favicon centering retains the existing integral-point rounding")
          }
        }
      }
    }
  }

  func testDecodedStatesKeepRowGeometryAcrossGroupsSpacesAndSelection() throws {
    for groupCount in [0, 1, 3] {
      for spaceCount in [1, 2, 4] {
        for active in [1, 4, 7] {
          let pinned: [RadiusNativeTab] = (1...7).map {
            .init(tabId: $0, title: "Pinned \($0)", active: $0 == active, pinned: true)
          }
          let grouped: [RadiusNativeTab] = (0..<groupCount).map {
            .init(tabId: 100 + $0, title: "Grouped \($0)")
          }
          let groups: [RadiusNativeTabGroup] = (0..<groupCount).map {
            .init(id: "group-\($0)", name: "Group \($0)", tabIds: [100 + $0], collapsed: $0.isMultiple(of: 2))
          }
          let spaces: [RadiusNativeSpace] = (0..<spaceCount).map {
            .init(id: "space-\($0)", name: "Space \($0)", color: "#8CB5DB", active: $0 == spaceCount - 1)
          }
          let fresh = RadiusNativeBrowserShellState(shellId: "context-matrix", spaces: spaces,
            activeTabId: active, sidebarWidth: 350, tabs: pinned + grouped, tabGroups: groups)
          let decoded = try JSONDecoder().decode(RadiusNativeBrowserShellState.self, from: JSONEncoder().encode(fresh))
          let expected = RadiusSidebarSceneBuilder.build(state: fresh)
          let restored = RadiusSidebarSceneBuilder.build(state: decoded)
          XCTAssertEqual(restored, expected, "This tests decoded projection, not live session restoration")
          XCTAssertEqual(restored.pinnedRows.map(\.tabIds), pinned.map { [$0.tabId] })
          XCTAssertEqual(restored.pinnedRows.filter(\.active).flatMap(\.tabIds), [active])
          XCTAssertEqual(try XCTUnwrap(restored.pinnedRows.last).frame.maxX, 348)
          XCTAssertEqual(decoded.tabGroups, fresh.tabGroups)
          XCTAssertEqual(decoded.spaces, fresh.spaces)
        }
      }
    }
  }

  func testSplitStillOccupiesOneTileInPartialRow() throws {
    let state = RadiusNativeBrowserShellState(shellId: "split-row", tabs:
      (1...8).map { .init(tabId: $0, title: "Pinned \($0)", pinned: true) },
      splitLayout: .init(slots: [.init(id: "split", root: .split(id: "node", axis: .horizontal,
        children: [.leaf(id: "seven", tabId: 7), .leaf(id: "eight", tabId: 8)], sizes: [0.5, 0.5]))]))
    let tiles = RadiusTabLayoutEngine.presentationItems(state: state, contentWidth: 350)
    XCTAssertEqual(tiles.count, 7)
    let last = try XCTUnwrap(tiles.last)
    XCTAssertEqual(last.tabIds, [7, 8])
    XCTAssertEqual(last.frame, .init(x: 239, y: 54, width: 109, height: 40))
  }

  func testPartialRowDragTargetsStayInTheirRowAndProjectSameGeometry() throws {
    let state = RadiusNativeBrowserShellState(shellId: "drag-row", sidebarWidth: 350, tabs:
      (1...7).map { .init(tabId: $0, title: "Pinned \($0)", pinned: true) }
      + [.init(tabId: 99, title: "Normal")])
    let scene = RadiusSidebarSceneBuilder.build(state: state)
    let target = try XCTUnwrap(scene.pinnedRows.last)
    let normal = try XCTUnwrap(scene.rows.first { $0.tabIds == [99] })
    for source in [try XCTUnwrap(scene.pinnedRows.first), normal] {
      for after in [false, true] {
        var machine = RadiusTabDragPlacementMachine()
        machine.begin(source: source, draggedTabIds: source.tabIds, state: state,
          point: .init(x: source.frame.midX, y: source.frame.midY))
        let point = CGPoint(x: after ? target.frame.maxX - 1 : target.frame.minX + 1, y: target.frame.midY)
        let decision = try XCTUnwrap(machine.update(point: point, draggedFrame: source.frame,
          state: state, items: scene.pinnedRows + scene.rows, projectsHeaderTop: scene.projectsHeaderTop,
          projectsBoundaryMaxY: scene.projectsHeaderTop + 40, sidebarWidth: 350))
        XCTAssertEqual(decision.targetItemID, target.id)
        XCTAssertEqual(decision.targetPosition, after ? .after : .before)
        let projection = RadiusTabDragSceneProjector.project(state: state,
          presentation: RadiusTabDragPresentationBuilder.make(source: source), source: source, decision: decision)
        for row in Dictionary(grouping: projection.scene.pinnedRows, by: \.frame.minY).values {
          XCTAssertEqual(try XCTUnwrap(row.first).frame.minX, 8)
          XCTAssertEqual(try XCTUnwrap(row.last).frame.maxX, 348)
        }
        let drop = try XCTUnwrap(decision.resolvedDrop(source: source, state: state,
          items: scene.pinnedRows + scene.rows))
        XCTAssertEqual(drop.targetItem.id, target.id)
        XCTAssertEqual(drop.targetPosition, decision.targetPosition)
        XCTAssertEqual(state.tabs.map(\.tabId), Array(1...7) + [99], "Drag preview must not mutate native state")
      }
    }
  }
}
