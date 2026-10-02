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

  func testCollapsedSpaceRetainsOnlyItsActiveRowWithoutNestedHeaders() throws {
    for pinned in [false, true] {
      for groupCollapsed in [false, true] {
        let input = state(groupCollapsed: groupCollapsed, pinned: pinned)
        let result = scene(input)
        let tabs = result.rows.filter { $0.kind == .tab && $0.groupId != nil }
        XCTAssertEqual(tabs.map(\.tabIds), [[2]])
        let row = try XCTUnwrap(tabs.first)
        XCTAssertEqual(row.id, "slot:tab:2")
        XCTAssertEqual(row.groupId, "g", "Visibility never changes native group membership")
        XCTAssertTrue(row.active)
        XCTAssertFalse(result.rows.contains { $0.kind == .groupHeader || $0.kind == .groupEmpty })
        let header = try XCTUnwrap(result.chromeItems.first { $0.sectionId == "space" })
        XCTAssertTrue(header.collapsed)
        XCTAssertGreaterThanOrEqual(row.frame.minY, header.frame.maxY)
        XCTAssertEqual(result.groupSurfaces.map(\.groupId), ["g"])
        let surface = try XCTUnwrap(result.groupSurfaces.first)
        XCTAssertTrue(surface.frame.contains(row.frame))
        let followingHeader = try XCTUnwrap(result.chromeItems.first { $0.sectionId == "other-space" })
        XCTAssertGreaterThanOrEqual(followingHeader.frame.minY, surface.frame.maxY)
        XCTAssertEqual(input.tabGroups.first?.tabIds, [1, 2, 3])
        XCTAssertEqual(input.activeTabId, 2)
      }
    }
  }

  func testSelectedSplitRemainsIntactAndKeepsItsSingularFocusOwner() throws {
    for active in [1, 2] {
      for groupCollapsed in [false, true] {
        let input = state(active: active, groupCollapsed: groupCollapsed, split: true)
        let result = scene(input)
        let row = try XCTUnwrap(result.rows.first { $0.kind == .tab && $0.active })
        XCTAssertEqual(row.id, "slot:pair")
        XCTAssertEqual(row.tabIds, [1, 2])
        XCTAssertEqual(row.segments.filter(\.active).map(\.tabId), [active])
        XCTAssertEqual(result.rows.filter { $0.kind == .tab && $0.groupId != nil }.count, 1)
      }
    }
  }

  func testCompactGroupHasEqualInsetsAndKeepsTheExpandedOuterEdges() throws {
    for width in [180.0, 220, 290, 360] {
      for split in [false, true] {
        for groupCollapsed in [false, true] {
          for pinned in [false, true] {
            let input = state(groupCollapsed: groupCollapsed, split: split, pinned: pinned, width: width)
            let result = scene(input)
            let row = try XCTUnwrap(result.rows.first { $0.kind == .tab && $0.active })
            let surface = try XCTUnwrap(result.groupSurfaces.first)
            let metrics = RadiusNativeTabStyle.sidebarBrowser.metrics(sidebarWidth: width)
            let inset = CGFloat(metrics.groupBackgroundBottomPadding)
            XCTAssertEqual(row.frame, surface.frame.insetBy(dx: inset, dy: inset),
              "The retained row must be inside all four edges, not flush with the top or deeply indented")
            let header = try XCTUnwrap(result.chromeItems.first { $0.sectionId == "space" })
            XCTAssertEqual(surface.frame.minY - header.frame.maxY, CGFloat(metrics.rowSpacing))

            let expanded = scene(state(collapsed: false, groupCollapsed: groupCollapsed,
              split: split, pinned: pinned, width: width))
            let expandedSurface = try XCTUnwrap(expanded.groupSurfaces.first { $0.groupId == "g" })
            XCTAssertEqual(surface.frame.minX, expandedSurface.frame.minX)
            XCTAssertEqual(surface.frame.maxX, expandedSurface.frame.maxX)
            let expandedRow = try XCTUnwrap(expanded.rows.first { $0.id == row.id })
            XCTAssertEqual(expandedRow.frame.minX, CGFloat(metrics.groupedLeftInset))
            XCTAssertEqual(expandedRow.frame.maxX, width - CGFloat(metrics.groupedRightInset))
          }
        }
      }
    }
  }

  func testSwitchingWorktreesAndSpacesUpdatesTheRetainedRowWithoutExpanding() {
    var cache = RadiusSidebarSceneCache()
    for active in [2, 4, 6, 1] {
      let result = cache.build(state: state(active: active), style: .sidebarBrowser)
      XCTAssertEqual(result.rows.filter { $0.kind == .tab && $0.groupId != nil }.map(\.tabIds), [[active]])
      XCTAssertTrue(result.chromeItems.filter { $0.kind == .sectionHeader }.allSatisfy(\.collapsed))
    }
    XCTAssertEqual(cache.debugBuildCount, 4)
    for active: Int? in [7, nil, 99] {
      let result = cache.build(state: state(active: active), style: .sidebarBrowser)
      XCTAssertTrue(result.rows.filter { $0.groupId != nil }.isEmpty)
      XCTAssertTrue(result.groupSurfaces.isEmpty)
    }
  }

  func testExpandingRestoresOrderAndWholeProjectsToggleRemainsIndependent() {
    let expanded = scene(state(collapsed: false))
    let collapsed = scene(state())
    XCTAssertEqual(expanded.rows.filter { $0.kind == .tab && $0.groupId != nil }.map(\.tabIds), [[1], [2], [3], [4], [5]])
    XCTAssertEqual(expanded.rows.first { $0.kind == .tab && $0.active }?.id,
      collapsed.rows.first { $0.kind == .tab && $0.active }?.id)
    XCTAssertTrue(scene(state(projectsCollapsed: true)).rows.filter { $0.groupId != nil }.isEmpty)
  }

  private final class Canvas: NSView {
    var dark = false
    override var isFlipped: Bool { true }
    override func draw(_ dirtyRect: NSRect) {
      NSColor(calibratedWhite: dark ? 0.20 : 0.9, alpha: 1).setFill()
      bounds.fill()
    }
  }

  func testRealSpaceToggleKeepsTheSameSelectedViewInputFocusAndStoredCollapse() throws {
    for split in [false, true] {
      for reduced in [false, true] {
        let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 900, height: 650),
          styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        defer { window.close() }
        let canvas = Canvas(frame: .init(x: 0, y: 0, width: 900, height: 650))
        canvas.dark = reduced
        window.contentView = canvas
        let source = NSView(frame: canvas.bounds); canvas.addSubview(source)
        let input = NSTextField(frame: .init(x: 450, y: 300, width: 200, height: 30))
        canvas.addSubview(input)
        let suite = "RadiusCollapsedSpace.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let store = RadiusNativeSidebarPreferenceStore(defaults: defaults)
        var time = 0.0
        let clock = RadiusRowAnimationClock(now: { time }, automaticallyDriven: false)
        var intents: [[String: Any]] = []
        let initial = state(collapsed: false, split: split, dark: reduced)
        let controller = RadiusNativeBrowserShellController(sourceView: source, state: initial,
          intentDelivery: .legacyJSON { intents.append($0) }, sidebarPreferenceStore: store,
          motionCoordinator: .init(rowClock: clock))
        controller.debugSetReducedMotion(reduced)
        XCTAssertTrue(controller.attach())
        defer { controller.detach() }
        canvas.layoutSubtreeIfNeeded()
        func descendants(_ view: NSView) -> [NSView] { view.subviews.flatMap { [$0] + descendants($0) } }
        func row(_ id: String) -> RadiusNativeTabRowView? {
          descendants(canvas).compactMap { $0 as? RadiusNativeTabRowView }.first { $0.item.id == id }
        }
        let selectedID = split ? "slot:pair" : "slot:tab:2"
        let selected = try XCTUnwrap(row(selectedID))
        let header = try XCTUnwrap(descendants(canvas).first {
          $0.accessibilityIdentifier() == "radius.native-shell.section.section:space"
        })
        XCTAssertTrue(window.makeFirstResponder(input))
        let responder = window.firstResponder
        XCTAssertTrue(header.accessibilityPerformPress())
        for delta in [0.0, 0.04, 0.041] {
          time += delta; clock.advance(); canvas.layoutSubtreeIfNeeded()
          XCTAssertTrue(row(selectedID) === selected)
          XCTAssertEqual(selected.alphaValue, 1)
          XCTAssertFalse(selected.isHidden)
          XCTAssertTrue(window.firstResponder === responder)
        }
        XCTAssertEqual(clock.activeCount, 0)
        XCTAssertEqual(header.accessibilityValue() as? String, "Collapsed")
        XCTAssertNil(row("group:g"))
        XCTAssertNil(row("group:worktree"))
        XCTAssertNil(row("slot:tab:3"))
        XCTAssertNil(row("slot:tab:4"))
        XCTAssertTrue(store.load(seed: .init(sidebarWidth: 290), minimumWidth: 180, maximumWidth: 360)
          .collapsedSectionIDs.contains("space"))
        XCTAssertEqual(controller.state.tabGroups, initial.tabGroups)
        XCTAssertEqual(controller.state.activeTabId, initial.activeTabId)
        let surface = try XCTUnwrap(descendants(canvas).first {
          $0.identifier?.rawValue == "radius.native-shell.group-surface.g"
        })
        let inset = CGFloat(RadiusNativeTabMetrics.radiusDefaults.groupBackgroundBottomPadding)
        XCTAssertEqual(selected.convert(selected.bounds, to: canvas),
          surface.convert(surface.bounds, to: canvas).insetBy(dx: inset, dy: inset))
        XCTAssertEqual(surface.alphaValue, 1)
        if let directory = ProcessInfo.processInfo.environment["RADIUS_COLLAPSED_SPACE_RENDER_DIR"] {
          let crop = CGRect(x: 0, y: 0, width: 310, height: 320)
          let bitmap = try XCTUnwrap(canvas.bitmapImageRepForCachingDisplay(in: crop))
          canvas.cacheDisplay(in: crop, to: bitmap)
          try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
            .write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(split ? "split" : "single")-\(reduced ? "dark" : "light").png"))
        }
        // Interrupt a re-expansion without replacing or fading the active row.
        XCTAssertTrue(header.accessibilityPerformPress())
        time += 0.03; clock.advance()
        XCTAssertTrue(header.accessibilityPerformPress())
        time += 0.081; clock.advance(); canvas.layoutSubtreeIfNeeded()
        XCTAssertTrue(row(selectedID) === selected)
        XCTAssertEqual(selected.alphaValue, 1)
        XCTAssertEqual(clock.activeCount, 0)
        XCTAssertTrue(window.firstResponder === responder)
        XCTAssertTrue(intents.isEmpty, "Collapsing a space must not issue tab-selection or group-mutation commands")
        XCTAssertFalse(window.isVisible)
      }
    }
  }
}
