import CoreGraphics
import Foundation
import XCTest
@testable import RadiusNativeTabs

/// One geometry authority for rendering, hit testing, and drag previews.
/// Density variants are stress metrics, not new user-facing density settings.
final class RadiusPinnedBalancedRowsTests: XCTestCase {
  private let widths = [180.0, 220, 248, 289, 290, 350, 351.5, 360]

  private func style(minimumWidth: Double, spacing: Double, height: Double) -> RadiusNativeTabStyle {
    let d = RadiusNativeTabMetrics.radiusDefaults
    let metrics = RadiusNativeTabMetrics(
      sidebarWidth: d.sidebarWidth, sidebarMinimumWidth: d.sidebarMinimumWidth,
      sidebarMaximumWidth: d.sidebarMaximumWidth, sidebarHeaderHeight: d.sidebarHeaderHeight,
      sidebarFooterHeight: d.sidebarFooterHeight, emptyPinnedSectionHeight: d.emptyPinnedSectionHeight,
      projectsHeaderHeight: d.projectsHeaderHeight, projectsHeaderEmptyMargin: d.projectsHeaderEmptyMargin,
      projectsEmptyRowHeight: d.projectsEmptyRowHeight, projectsBoundaryHeight: d.projectsBoundaryHeight,
      tabsHeaderHeight: d.tabsHeaderHeight, sectionHeaderHeight: d.sectionHeaderHeight,
      pinnedSectionTopInset: d.pinnedSectionTopInset, listTopInset: d.listTopInset,
      listBottomInset: d.listBottomInset, normalLeftInset: d.normalLeftInset,
      normalRightInset: d.normalRightInset, groupedLeftInset: d.groupedLeftInset,
      groupedRightInset: d.groupedRightInset, groupHeaderRightInset: d.groupHeaderRightInset,
      rowHeight: d.rowHeight, rowSpacing: d.rowSpacing, rowCornerRadius: d.rowCornerRadius,
      groupHeaderHeight: d.groupHeaderHeight, groupBackgroundBottomPadding: d.groupBackgroundBottomPadding,
      groupSpacerHeight: d.groupSpacerHeight, pinnedTileHeight: height,
      pinnedTileMinimumWidth: minimumWidth, pinnedTileSpacing: spacing,
      pinnedTileCornerRadius: d.pinnedTileCornerRadius, pinnedSectionBottomInset: d.pinnedSectionBottomInset)
    return .init(metrics: metrics, motion: .radiusDefaults, appearance: .radiusDefaults)
  }

  private func rows(_ items: [RadiusTabPresentationItem]) -> [[RadiusTabPresentationItem]] {
    Dictionary(grouping: items, by: \.frame.minY).sorted { $0.key < $1.key }.map(\.value)
  }

  private func assertBalanced(_ items: [RadiusTabPresentationItem], width: Double,
                              metrics: RadiusNativeTabMetrics, file: StaticString = #filePath,
                              line: UInt = #line) throws {
    let grid = rows(items)
    let available = width - metrics.normalLeftInset - metrics.normalRightInset
    let capacity = max(1, Int(floor((available + metrics.pinnedTileSpacing)
      / (metrics.pinnedTileMinimumWidth + metrics.pinnedTileSpacing))))
    let context = "count=\(items.count), width=\(width), minimum=\(metrics.pinnedTileMinimumWidth)"
    XCTAssertEqual(grid.count, Int(ceil(Double(items.count) / Double(capacity))), context, file: file, line: line)
    let counts = grid.map(\.count)
    XCTAssertEqual(counts, counts.sorted(by: >), context, file: file, line: line)
    XCTAssertLessThanOrEqual((counts.max() ?? 0) - (counts.min() ?? 0), 1, context, file: file, line: line)
    for row in grid {
      XCTAssertEqual(try XCTUnwrap(row.first).frame.minX, metrics.normalLeftInset, file: file, line: line)
      XCTAssertEqual(try XCTUnwrap(row.last).frame.maxX, width - metrics.normalRightInset,
        accuracy: 0.0001, context, file: file, line: line)
      for (left, right) in zip(row, row.dropFirst()) {
        XCTAssertEqual(right.frame.minX - left.frame.maxX, metrics.pinnedTileSpacing,
          accuracy: 0.0001, context, file: file, line: line)
        XCTAssertLessThanOrEqual(abs(left.frame.width - right.frame.width), 1, context, file: file, line: line)
      }
      for tile in row {
        XCTAssertGreaterThanOrEqual(tile.frame.width, metrics.pinnedTileMinimumWidth - 1, context, file: file, line: line)
        XCTAssertEqual(tile.frame.height, metrics.pinnedTileHeight, context, file: file, line: line)
      }
    }
  }

  func testOneThroughTwentyFreshAndDecodedAtEightWidthsAndThreeDensities() throws {
    let styles: [RadiusNativeTabStyle] = [
      style(minimumWidth: 42, spacing: 4, height: 34), .radius,
      style(minimumWidth: 58, spacing: 8, height: 48),
    ]
    for count in 1...20 {
      for width in widths {
        for style in styles {
          let fresh = RadiusNativeBrowserShellState(shellId: "balanced-matrix", sidebarWidth: width,
            tabs: (1...count).map { .init(tabId: $0, title: "Pin \($0)", active: $0 == count, pinned: true) })
          let decoded = try JSONDecoder().decode(RadiusNativeBrowserShellState.self, from: JSONEncoder().encode(fresh))
          let freshScene = RadiusTabSceneBuilder.build(state: fresh, style: style)
          for state in [fresh, decoded] {
            let scene = RadiusTabSceneBuilder.build(state: state, style: style)
            XCTAssertEqual(scene, freshScene, "Decoded projection, not a live restoration claim")
            XCTAssertEqual(scene.rows.flatMap(\.tabIds), Array(1...count))
            try assertBalanced(scene.rows, width: width, metrics: style.metrics)
            let sidebar = RadiusSidebarSceneBuilder.build(state: state, style: style)
            XCTAssertEqual(sidebar.pinnedRows.map(\.frame),
              scene.rows.map { $0.frame.offsetBy(dx: 0, dy: style.metrics.sidebarHeaderHeight) })
            // All edges and centers use the same frame as scene rendering.
            for tile in scene.rows {
              for point in [
                CGPoint(x: tile.frame.minX + 0.1, y: tile.frame.minY + 0.1),
                CGPoint(x: tile.frame.maxX - 0.1, y: tile.frame.maxY - 0.1),
                CGPoint(x: tile.frame.midX, y: tile.frame.midY),
              ] {
                XCTAssertEqual(scene.primitive(at: point)?.tabIds, tile.tabIds)
              }
            }
            for row in rows(scene.rows) {
              for (left, right) in zip(row, row.dropFirst()) {
                XCTAssertNil(scene.primitive(at: CGPoint(x: (left.frame.maxX + right.frame.minX) / 2,
                  y: left.frame.midY)), "Inter-tile gaps must not become hit targets")
              }
            }
          }
        }
      }
    }
  }

  func testKnownOverflowDistributionsAndRemovalDoNotChangeOrder() throws {
    let expected = [7: [4, 3], 8: [4, 4], 13: [5, 4, 4], 19: [5, 5, 5, 4], 20: [5, 5, 5, 5]]
    for (count, counts) in expected {
      let state = RadiusNativeBrowserShellState(shellId: "overflow", sidebarWidth: 350,
        tabs: (1...count).map { .init(tabId: $0, title: "Pin \($0)", pinned: true) })
      let tiles = RadiusTabLayoutEngine.presentationItems(state: state, contentWidth: 350)
      XCTAssertEqual(rows(tiles).map(\.count), counts)
      XCTAssertEqual(tiles.flatMap(\.tabIds), Array(1...count))
    }
    for count in [6, 7, 8, 7, 6] {
      let state = RadiusNativeBrowserShellState(shellId: "retarget", sidebarWidth: 350,
        tabs: (1...8).map { .init(tabId: $0, title: "Pin \($0)", pinned: $0 <= count) })
      let scene = RadiusSidebarSceneBuilder.build(state: state)
      try assertBalanced(scene.pinnedRows, width: 350, metrics: .radiusDefaults)
      XCTAssertEqual(scene.pinnedRows.flatMap(\.tabIds), Array(1...count))
    }
  }

  func testEveryTileDragTargetAndDropAgreeAcrossFreshDecodedRows() throws {
    for count in 1...20 {
      for width in [180.0, 248, 350, 360] {
        let fresh = RadiusNativeBrowserShellState(shellId: "balanced-drag", sidebarWidth: width,
          tabs: (1...count).map { .init(tabId: $0, title: "Pin \($0)", pinned: true) }
            + [.init(tabId: 99, title: "Normal")])
        let decoded = try JSONDecoder().decode(RadiusNativeBrowserShellState.self, from: JSONEncoder().encode(fresh))
        for state in [fresh, decoded] {
          let scene = RadiusSidebarSceneBuilder.build(state: state)
          let sources = [try XCTUnwrap(scene.pinnedRows.first), try XCTUnwrap(scene.rows.first { $0.tabIds == [99] })]
          for source in sources {
            for target in scene.pinnedRows where target.id != source.id {
              for after in [false, true] {
                var machine = RadiusTabDragPlacementMachine()
                machine.begin(source: source, draggedTabIds: source.tabIds, state: state,
                  point: CGPoint(x: source.frame.midX, y: source.frame.midY))
                let decision = try XCTUnwrap(machine.update(
                  point: CGPoint(x: after ? target.frame.maxX - 1 : target.frame.minX + 1, y: target.frame.midY),
                  draggedFrame: source.frame, state: state, items: scene.pinnedRows + scene.rows,
                  projectsHeaderTop: scene.projectsHeaderTop, projectsBoundaryMaxY: scene.projectsHeaderTop + 40,
                  sidebarWidth: CGFloat(width)))
                XCTAssertEqual(decision.targetItemID, target.id)
                XCTAssertEqual(decision.targetPosition, after ? .after : .before)
                let drop = try XCTUnwrap(decision.resolvedDrop(source: source, state: state,
                  items: scene.pinnedRows + scene.rows))
                XCTAssertEqual(drop.targetItem.id, target.id)
                XCTAssertEqual(drop.targetPosition, decision.targetPosition)
                let projection = RadiusTabDragSceneProjector.project(state: state,
                  presentation: RadiusTabDragPresentationBuilder.make(source: source), source: source, decision: decision)
                try assertBalanced(projection.scene.pinnedRows, width: width, metrics: .radiusDefaults)
                let remaining = scene.pinnedRows.filter { $0.id != source.id }.flatMap(\.tabIds)
                var expectedOrder = remaining
                let targetIndex = try XCTUnwrap(remaining.firstIndex(of: target.tabIds[0]))
                expectedOrder.insert(contentsOf: source.tabIds, at: targetIndex + (after ? 1 : 0))
                XCTAssertEqual(projection.scene.pinnedRows.flatMap(\.tabIds), expectedOrder)
                XCTAssertEqual(state, fresh, "Preview must not mutate native authority")
              }
            }
          }
        }
      }
    }
  }

  func testBalancingIsIndependentOfReducedMotionAndKeepsSharedTiming() {
    let state = RadiusNativeBrowserShellState(shellId: "reduced-motion", sidebarWidth: 350,
      tabs: (1...7).map { .init(tabId: $0, title: "Pin \($0)", pinned: true) })
    let style = RadiusNativeTabStyle.radius
    let reduced = RadiusNativeTabStyle(metrics: style.metrics,
      motion: style.motion(reducedMotion: true), appearance: style.appearance)
    XCTAssertTrue(reduced.motion.reducedMotion)
    XCTAssertEqual(RadiusSidebarSceneBuilder.build(state: state, style: reduced),
      RadiusSidebarSceneBuilder.build(state: state, style: style))
    XCTAssertEqual(RadiusNativeMotionConfiguration.interactionDurationMilliseconds, 80)
  }
}
