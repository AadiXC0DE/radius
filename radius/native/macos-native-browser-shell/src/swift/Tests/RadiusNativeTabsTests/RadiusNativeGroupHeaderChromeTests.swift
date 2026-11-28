import CoreGraphics
import XCTest
@testable import RadiusNativeTabs

/// Value/layout/fence checks only. No NSView, window, profile or GUI is created.
final class RadiusNativeGroupHeaderChromeTests: XCTestCase {
  private func model(projectID: String? = nil, workspace: String? = nil,
      collapsed: Bool = false, managed: Bool = false, kind: String? = nil,
      id: String = "group") -> RadiusNativeGroupHeaderChrome {
    .init(group: .init(id: id, name: "Research", tabIds: [1], collapsed: collapsed,
      kind: kind, managed: managed, projectId: projectID, workspaceKind: workspace),
      collapsed: collapsed, preview: .init(sources: ["owned-data"], totalCount: 1))
  }

  func testProjectControlsRequireActualProjectMetadata() {
    for group in [model(), model(projectID: ""), model(managed: true), model(kind: "project-chat"),
                  model(workspace: "worktree", managed: true, kind: "project-chat")] {
      XCTAssertFalse(group.project)
      XCTAssertFalse(group.worktree)
      XCTAssertEqual(group.trailingCommand, .closeGroup)
    }
    // Production tests nonempty, not trimmed; do not silently reinterpret IDs.
    XCTAssertTrue(model(projectID: " ").project)
    XCTAssertTrue(model(projectID: "project", workspace: "worktree").worktree)
    XCTAssertFalse(model(projectID: "project", workspace: "folder").worktree)
    XCTAssertEqual(model(projectID: "project").trailingCommand, .newTabInGroup)
  }

  func testProjectAndOrdinaryGlyphsUseExactProductionChoices() {
    let expanded = model(projectID: "project"), collapsed = model(projectID: "project", collapsed: true)
    XCTAssertEqual(expanded.leadingGlyph, .folderOpen)
    XCTAssertEqual(collapsed.leadingGlyph, .folderClosed)
    XCTAssertEqual(expanded.leadingSize, 16)
    XCTAssertEqual(expanded.leadingStroke, 1.9)
    XCTAssertEqual(expanded.trailingGlyph, .squarePen)
    XCTAssertEqual(expanded.trailingSize, 14)
    XCTAssertEqual(expanded.trailingStroke, 2.1)
    XCTAssertNil(model().leadingGlyph)
    XCTAssertEqual(model().leadingSize, 17)
    XCTAssertEqual(model().leadingStroke, 2.4)
    XCTAssertNil(model(collapsed: true).leadingGlyph)
    XCTAssertEqual(model().trailingGlyph, .groupClose)
    XCTAssertEqual(model().trailingSize, 16)
    XCTAssertEqual(model().trailingStroke, 2.4)
  }

  func testCollapseUsesObservedPresentationAndCorrectAccessibleCopy() {
    let group = RadiusNativeTabGroup(id: "group", name: "Work", tabIds: [], collapsed: true, projectId: "project")
    let presentation = RadiusNativeGroupHeaderChrome(group: group, collapsed: false, preview: .init())
    XCTAssertFalse(presentation.collapsed)
    XCTAssertEqual(presentation.leadingGlyph, .folderOpen)
    XCTAssertEqual(presentation.toggleLabel, "Collapse tab group")
    XCTAssertEqual(presentation.disclosureRotation, 0)
    XCTAssertEqual(model(collapsed: true).toggleLabel, "Expand tab group")
    XCTAssertEqual(model(projectID: "project", collapsed: true).disclosureRotation, -.pi/2)
    XCTAssertEqual(model().trailingLabel, "Close tab group")
    XCTAssertEqual(model(projectID: "project").trailingLabel, "New tab in project group")
    XCTAssertTrue(group.collapsed, "Presentation must not mutate native/product input")
  }

  func testHeaderKeepsLeadingInsetAndSharesTheProjectActionColumn() {
    let bounds = CGRect(x: 0, y: 0, width: 204, height: 34)
    let plain = model().geometry(in: bounds)
    XCTAssertEqual(plain.leading, CGRect(x: 4, y: 5, width: 26, height: 24))
    XCTAssertEqual(plain.trailing, CGRect(x: 175, y: 6, width: 22, height: 22))
    XCTAssertEqual(plain.title, CGRect(x: 34, y: 0, width: 117, height: 34))
    XCTAssertEqual(plain.disclosure, CGRect(x: 151, y: 8, width: 22, height: 22))
    let project = model(projectID: "project").geometry(in: bounds)
    XCTAssertEqual(project.trailing, plain.trailing)
    XCTAssertEqual(project.disclosure, CGRect(x: 151, y: 8, width: 22, height: 22))
    XCTAssertEqual(project.title, CGRect(x: 34, y: 0, width: 117, height: 34))
    let tree = model(projectID: "project", workspace: "worktree").geometry(in: bounds)
    XCTAssertEqual(tree.worktree, CGRect(x: 133, y: 10, width: 14, height: 14))
    XCTAssertEqual(tree.title, CGRect(x: 34, y: 0, width: 95, height: 34))
  }

  func testMeasuredTitleKeepsDisclosureAdjacentAndReservesFixedActions() {
    for width: CGFloat in [170, 204, 350] {
      let bounds = CGRect(x: 7.5, y: 3.5, width: width, height: 34)
      for chrome in [model(), model(projectID: "project"),
                     model(projectID: "project", workspace: "worktree")] {
        let maximum = chrome.geometry(in: bounds)
        for measured: CGFloat in [0, 19, 59, 1_000] {
          let boxes = chrome.geometry(in: bounds, naturalTitleWidth: measured)
          XCTAssertEqual(boxes.title.width, min(measured, maximum.title.width))
          XCTAssertEqual(boxes.leading, maximum.leading)
          XCTAssertEqual(boxes.trailing, maximum.trailing)
          XCTAssertEqual(boxes.disclosure.size, maximum.disclosure.size)
          XCTAssertLessThanOrEqual(boxes.disclosure.maxX + 2, boxes.trailing.minX)
          if chrome.worktree {
            XCTAssertEqual(boxes.worktree.minX, boxes.title.maxX + 4)
            XCTAssertEqual(boxes.disclosure.minX, boxes.worktree.maxX + 4)
          } else {
            XCTAssertEqual(boxes.disclosure.minX, boxes.title.maxX)
          }
        }
      }
    }
  }

  func testProjectSettingsMenuRetainsFixedColumnWithMeasuredShortTitle() {
    let chrome = RadiusNativeGroupHeaderChrome(
      group: .init(id: "project", name: "Repo", tabIds: [], projectId: "project"),
      collapsed: false, preview: .init(), projectMenuSectionID: "section")
    for width: CGFloat in [170, 220, 350] {
      let bounds = CGRect(x: 0, y: 0, width: width, height: 34)
      let maximum = chrome.geometry(in: bounds)
      for titleWidth: CGFloat in [32, 1_000] {
        let boxes = chrome.geometry(in: bounds, naturalTitleWidth: titleWidth)
        XCTAssertEqual(boxes.projectMenu, maximum.projectMenu)
        XCTAssertEqual(boxes.trailing, maximum.trailing)
        XCTAssertEqual(boxes.disclosure.minX, boxes.title.maxX)
        XCTAssertLessThanOrEqual(boxes.disclosure.maxX + 2, boxes.projectMenu.minX)
      }
    }
  }

  func testHeaderBoundsOriginsAndNarrowTitleDoNotChangeControlSizes() {
    let normal = model(projectID: "project", workspace: "worktree")
    let a = normal.geometry(in: CGRect(x: 0, y: 0, width: 204, height: 34))
    let b = normal.geometry(in: CGRect(x: 7.5, y: 3.5, width: 204, height: 34))
    XCTAssertEqual(b.leading, a.leading.offsetBy(dx: 7.5, dy: 3.5))
    XCTAssertEqual(b.title, a.title.offsetBy(dx: 7.5, dy: 3.5))
    XCTAssertEqual(b.trailing, a.trailing.offsetBy(dx: 7.5, dy: 3.5))
    XCTAssertEqual(normal.geometry(in: CGRect(x: 0, y: 0, width: 80, height: 34)).title.width, 0)
  }

  func testHeaderActionsShareTheSameInsetWithoutMovingChildCloseControls() throws {
    for width in [180.0, 220, 248, 266, 360] {
      for projectID: String? in [nil, "project"] {
        let group = RadiusNativeTabGroup(id: "g", name: "Radius", tabIds: [1, 2], projectId: projectID)
        let state = RadiusNativeBrowserShellState(shellId: "spacing", activeTabId: 2, sidebarWidth: width,
          tabs: [.init(tabId: 1, title: "First"), .init(tabId: 2, title: "Selected", active: true)], tabGroups: [group])
        let scene = RadiusSidebarSceneBuilder.build(state: state)
        let header = try XCTUnwrap(scene.rows.first { $0.kind == .groupHeader })
        let child = try XCTUnwrap(scene.rows.first { $0.kind == .tab && $0.tabIds.contains(2) })
        let childClose = RadiusTabChromeLayoutEngine.layout(bounds: CGRect(origin: .zero, size: child.frame.size), variant: .grouped).closeFrame
        for collapsed in [false, true] {
          let chrome = RadiusNativeGroupHeaderChrome(group: group, collapsed: collapsed, preview: .init())
          let boxes = chrome.geometry(in: CGRect(origin: .zero, size: header.frame.size))
          XCTAssertEqual(header.frame.minX + boxes.trailing.midX,
            child.frame.minX + childClose.midX + 5, accuracy: 0.001)
          XCTAssertEqual(header.frame.width - boxes.trailing.maxX, 7)
          XCTAssertEqual(boxes.trailing.size, CGSize(width: 22, height: 22))
          if projectID != nil {
            XCTAssertEqual(boxes.trailing.minX - boxes.disclosure.maxX, 2)
            XCTAssertEqual(boxes.disclosure.midY, boxes.trailing.midY + 2)
          }
        }
      }
    }
  }

  func testProjectActionColumnsKeepTheRemovedSectionHeaderColumnsAcrossSidebarLayouts() throws {
    for width in [180.0, 220, 248, 266, 360] {
      for style: RadiusNativeTabStyle in [.radius, .sidebarBrowser] {
        for pinned in [false, true] {
          for collapsed in [false, true] {
            let group = RadiusNativeTabGroup(id: "g", name: "Project", tabIds: [1],
              collapsed: collapsed, pinned: pinned, projectId: "project")
            let state = RadiusNativeBrowserShellState(shellId: "alignment", sidebarWidth: width,
              tabs: [.init(tabId: 1, title: "New Chat")], tabGroups: [group],
              tabSections: [.init(id: "section", title: "Project", groupIds: [group.id])])
            let scene = RadiusSidebarSceneBuilder.build(state: state, style: style)
            let header = try XCTUnwrap(scene.rows.first { $0.kind == .groupHeader })
            // The removed section header spanned the row's normal insets; its plus
            // and menu columns are where New Chat and the project menu now sit.
            let metrics = style.metrics(sidebarWidth: width)
            let sectionMaxX = CGFloat(metrics.sidebarWidth - metrics.normalRightInset)
            let chrome = RadiusNativeGroupHeaderChrome(group: group, collapsed: collapsed, preview: .init(),
              projectMenuSectionID: "section")
            let boxes = chrome.geometry(in: CGRect(origin: .zero, size: header.frame.size),
              metrics: style.metrics(sidebarWidth: width))
            XCTAssertEqual(header.frame.minX + boxes.trailing.midX, sectionMaxX - 18,
              accuracy: 0.001, "New Chat must keep the old section plus column at width \(width)")
            XCTAssertEqual(boxes.trailing.size, CGSize(width: 22, height: 22))
            XCTAssertEqual(header.frame.minX + boxes.projectMenu.midX, sectionMaxX - 42,
              accuracy: 0.001, "The project menu must keep the old section menu column at width \(width)")
            let plainGroup = RadiusNativeTabGroup(id: "plain", name: "Group", tabIds: [1])
            let plainBoxes = RadiusNativeGroupHeaderChrome(group: plainGroup, collapsed: collapsed, preview: .init())
              .geometry(in: CGRect(origin: .zero, size: header.frame.size),
                metrics: style.metrics(sidebarWidth: width))
            XCTAssertEqual(plainBoxes.trailing, boxes.trailing,
              "Close Group must share the project New Chat column in both sidebar layouts")
          }
        }
      }
    }
  }

  func testEachProjectMenuSitsOnItsOwnCheckoutOrElseItsFirstOpenWorktree() {
    let groups = [
      RadiusNativeTabGroup(id: "wt", name: "feature", tabIds: [1], projectId: "repo-wt", workspaceKind: "worktree"),
      RadiusNativeTabGroup(id: "root", name: "repo", tabIds: [2], projectId: "repo", workspaceKind: "project"),
      RadiusNativeTabGroup(id: "only-wt", name: "fix", tabIds: [3], projectId: "other-wt", workspaceKind: "worktree"),
      RadiusNativeTabGroup(id: "plain", name: "Plain", tabIds: [4]),
    ]
    let state = RadiusNativeBrowserShellState(shellId: "menus",
      tabs: (1...4).map { RadiusNativeTab(tabId: $0, title: "\($0)") }, tabGroups: groups,
      tabSections: [
        .init(id: "repo", title: "repo", groupIds: ["wt", "root"]),
        .init(id: "other", title: "other", groupIds: ["only-wt"]),
        .init(id: "plain-section", title: "Plain", groupIds: ["plain"]),
      ])
    XCTAssertEqual(RadiusNativeGroupHeaderChrome.projectMenuSectionIDs(state: state),
      ["root": "repo", "only-wt": "other"])
    let root = RadiusNativeGroupHeaderChrome(group: groups[1], collapsed: false, preview: .init(),
      projectMenuSectionID: "repo")
    XCTAssertTrue(root.showsProjectMenu)
    XCTAssertEqual(root.projectMenuLabel, "Project settings for repo")
    // A non-project group never carries a project menu.
    XCTAssertFalse(RadiusNativeGroupHeaderChrome(group: groups[3], collapsed: false, preview: .init(),
      projectMenuSectionID: "plain-section").showsProjectMenu)
  }

  func testGroupOuterEdgesAndFolderTitleAlignWithOrdinaryTabs() throws {
    for width in [180.0, 220, 248, 266, 360] {
      for projectID: String? in [nil, "project"] {
        for collapsed in [false, true] {
          for pinned in [false, true] {
            let group = RadiusNativeTabGroup(id: "g", name: "Radius", tabIds: [1],
              collapsed: collapsed, pinned: pinned, projectId: projectID)
            let state = RadiusNativeBrowserShellState(shellId: "edges", activeTabId: 1, sidebarWidth: width,
              tabs: [.init(tabId: 1, title: "New Chat", active: true), .init(tabId: 2, title: "Ordinary tab")],
              tabGroups: [group])
            let scene = RadiusSidebarSceneBuilder.build(state: state)
            let surface = try XCTUnwrap(scene.groupSurfaces.first)
            let header = try XCTUnwrap(scene.rows.first { $0.kind == .groupHeader })
            let normal = try XCTUnwrap(scene.rows.first { $0.kind == .tab && $0.groupId == nil })
            XCTAssertEqual(surface.frame.minX, normal.frame.minX)
            XCTAssertEqual(surface.frame.maxX, normal.frame.maxX, "Group and ordinary tab must share a trailing edge")
            XCTAssertEqual(header.frame.minX, surface.frame.minX)
            XCTAssertEqual(header.frame.maxX, surface.frame.maxX)
            let boxes = RadiusNativeGroupHeaderChrome(group: group, collapsed: collapsed, preview: .init())
              .geometry(in: CGRect(origin: .zero, size: header.frame.size))
            let normalChrome = RadiusTabChromeLayoutEngine.layout(bounds: CGRect(origin: .zero, size: normal.frame.size), variant: .normal)
            XCTAssertEqual(header.frame.minX + boxes.leading.midX, normal.frame.minX + normalChrome.iconFrame.midX)
            XCTAssertEqual(header.frame.minX + boxes.title.minX, normal.frame.minX + normalChrome.titleFrame.minX)
            if !collapsed {
              let child = try XCTUnwrap(scene.rows.first { $0.kind == .tab && $0.groupId == group.id })
              XCTAssertEqual(surface.frame.maxX-child.frame.maxX, 6, "Keep the selected child inside the group")
            }
          }
        }
      }
    }
  }

  func testFaviconGridPreservesProductionDiagonalAndThreeCellRules() {
    XCTAssertEqual(RadiusNativeGroupFaviconPreview().cells, [CGRect(x: 3, y: 3, width: 16, height: 16)])
    XCTAssertEqual(RadiusNativeGroupFaviconPreview(totalCount: 2).cells, [
      CGRect(x: 0, y: 0, width: 12, height: 12), CGRect(x: 11, y: 11, width: 12, height: 12)])
    XCTAssertEqual(RadiusNativeGroupFaviconPreview(totalCount: 3).cells, [
      CGRect(x: 0, y: 0, width: 10, height: 10), CGRect(x: 12, y: 0, width: 10, height: 10),
      CGRect(x: 6, y: 12, width: 10, height: 10)])
    XCTAssertEqual(RadiusNativeGroupFaviconPreview(totalCount: 4).cells.map(\.origin), [
      CGPoint(x: 0, y: 0), CGPoint(x: 12, y: 12), CGPoint(x: 0, y: 12), CGPoint(x: 12, y: 0)])
  }

  func testFaviconOverflowRetainsOnlyFourSourcesAndPutsCountAtBottomRight() {
    let value = RadiusNativeGroupFaviconPreview(sources: ["one","two","three","four","five"], totalCount: 8)
    XCTAssertEqual(value.sources, ["one","two","three","four"])
    XCTAssertEqual(value.overflowCount, 5)
    XCTAssertEqual(value.cellCount, 4)
    XCTAssertEqual(value.cells.map(\.origin), [
      CGPoint(x: 0, y: 0), CGPoint(x: 12, y: 0), CGPoint(x: 0, y: 12), CGPoint(x: 12, y: 12)])
    XCTAssertEqual(RadiusNativeGroupFaviconPreview(totalCount: -1).totalCount, 0)
  }

  func testHoverAndDragDoNotHideKeyboardFocusedControls() {
    for rowFocus in [false, true] { for controlFocus in [false, true] {
      for hover in [false, true] { for drag in [false, true] {
        let actual = RadiusNativeGroupHeaderChrome.controlsVisible(rowFocused: rowFocus,
          controlFocused: controlFocus, hovered: hover, dragging: drag)
        XCTAssertEqual(actual, rowFocus || controlFocus || (hover && !drag))
      }}
    }}
    XCTAssertTrue(RadiusNativeGroupHeaderChrome.controlsVisible(rowFocused: false,
      controlFocused: false, hovered: true, dragging: true, sourceGroupHover: true))
    XCTAssertFalse(RadiusNativeGroupHeaderChrome.controlsVisible(rowFocused: false,
      controlFocused: false, hovered: false, dragging: true, sourceGroupHover: true))
  }

  func testAProjectMetadataChangeCannotConvertAnInFlightNewTabToClose() {
    let project = model(projectID: "project"), plain = model()
    let creation = project.activationIdentity(for: project.trailingCommand)
    let close = plain.activationIdentity(for: plain.trailingCommand)
    XCTAssertNotEqual(creation, close)
    var fence = RadiusNativeControlActivationFence()
    fence.begin(identity: creation)
    XCTAssertTrue(fence.permits(currentIdentity: creation, requestedIdentity: creation))
    XCTAssertFalse(fence.permits(currentIdentity: close, requestedIdentity: close))
    XCTAssertFalse(fence.permits(currentIdentity: close, requestedIdentity: creation))
    fence.finish()
    XCTAssertTrue(fence.permits(currentIdentity: close, requestedIdentity: close))
  }

  func testPressFenceRejectsReuseRemovalAndUnboundPresses() {
    let a = model(id: "group:close-group").activationIdentity(for: .toggleCollapsed)
    let b = model(id: "group").activationIdentity(for: .closeGroup)
    XCTAssertNotEqual(a, b)
    var fence = RadiusNativeControlActivationFence()
    fence.begin(identity: a)
    XCTAssertFalse(fence.permits(currentIdentity: b, requestedIdentity: b))
    XCTAssertFalse(fence.permits(currentIdentity: nil, requestedIdentity: a))
    fence.finish(); fence.begin(identity: nil)
    XCTAssertFalse(fence.permits(currentIdentity: b, requestedIdentity: b))
    fence.finish()
    XCTAssertTrue(fence.permits(currentIdentity: a, requestedIdentity: a))
  }

  func testGroupColorsUseProductionSecondaryWithoutAnExtraAlphaReduction() {
    for dark in [false, true] {
      for kind: RadiusNativeTabChromeControlKind in [.group, .groupToggle] {
        let paint = RadiusNativeTabChromeAppearance.paint(kind: kind, active: false,
          dark: dark, profileTint: .clear, hovered: false, enabled: true, reducedMotion: false)
        XCTAssertEqual(paint.foreground, .rgb255(dark ? 212 : 64, dark ? 212 : 64, dark ? 212 : 64, alpha: 0.75))
        XCTAssertEqual(paint.cornerRadius, kind == .groupToggle ? 8 : 7)
        XCTAssertEqual(paint.duration, 0.12)
        let hover = RadiusNativeTabChromeAppearance.paint(kind: kind, active: false,
          dark: dark, profileTint: .clear, hovered: true, enabled: true, reducedMotion: true)
        XCTAssertEqual(hover.foreground.alpha, 1)
        XCTAssertEqual(hover.background, dark ? .white.withAlpha(0.1) : .black.withAlpha(0.08))
        XCTAssertEqual(hover.duration, 0)
      }
    }
  }

  func testGroupContainerColorsRetainNativeDragVisibilityOwnership() {
    XCTAssertEqual(RadiusNativeGroupHeaderPalette.container(dark: false), .black.withAlpha(0.08))
    XCTAssertEqual(RadiusNativeGroupHeaderPalette.container(dark: true), .black.withAlpha(0.22))
    XCTAssertEqual(RadiusNativeGroupHeaderPalette.border(dark: false), .white.withAlpha(0.28))
    XCTAssertEqual(RadiusNativeGroupHeaderPalette.border(dark: true), .white.withAlpha(0.10))
  }

  func testCollapsedPreviewUsesNativeSlotProjectionAndSurvivesSceneAndDragCopies() throws {
    let state = RadiusNativeBrowserShellState(shellId: "owned", activeTabId: 2,
      tabs: (1...6).map { .init(tabId: $0, title: "Tab\($0)", favicons: ["icon\($0)"]) },
      tabGroups: [.init(id: "g", name: "Group", tabIds: [1,2,3,4,5], collapsed: true)],
      splitLayout: .init(slots: [.init(id: "split", root: .split(id: "split-root", axis: .horizontal,
        children: [.leaf(id: "a", tabId: 1), .leaf(id: "b", tabId: 2)], sizes: [0.5,0.5]))]))
    let prior = state
    let row = try XCTUnwrap(RadiusTabLayoutEngine.presentationItems(state: state, contentWidth: 220).first { $0.groupId == "g" })
    XCTAssertEqual(row.groupFaviconPreview.totalCount, 4)
    XCTAssertEqual(row.groupFaviconPreview.sources, ["icon1","icon3","icon4","icon5"])
    XCTAssertEqual(row.tabIds, [1,2,3,4,5])
    XCTAssertEqual(row.frame.minX + model().geometry(in: CGRect(origin: .zero, size: row.frame.size)).title.minX, 42)
    let scene = RadiusSidebarSceneBuilder.build(state: state)
    let sceneRow = try XCTUnwrap((scene.rows + scene.pinnedRows).first { $0.id == row.id })
    XCTAssertEqual(sceneRow.groupFaviconPreview, row.groupFaviconPreview)
    let drag = RadiusTabDragPresentationBuilder.make(source: sceneRow)
    XCTAssertEqual(drag.ghostItem.groupFaviconPreview, row.groupFaviconPreview)
    XCTAssertEqual(RadiusTabDragPresentationBuilder.commandSource(presentation: drag, source: sceneRow).groupFaviconPreview, row.groupFaviconPreview)
    XCTAssertEqual(state, prior)
  }

  func testUnknownClosedMembersDoNotCreatePhantomPreviewImages() throws {
    let state = RadiusNativeBrowserShellState(shellId: "owned", tabs: [.init(tabId: 2, title: "Only", favicons: ["two"])],
      tabGroups: [.init(id: "g", name: "Group", tabIds: [1,2,3], collapsed: true)])
    let row = try XCTUnwrap(RadiusTabLayoutEngine.presentationItems(state: state, contentWidth: 220).first)
    XCTAssertEqual(row.groupFaviconPreview, .init(sources: ["two"], totalCount: 1))
  }

  func testProvidedFaviconDataParsingPreservesBitmapAndSVGEncodings() {
    XCTAssertEqual(RadiusNativeGroupFaviconRasterizer.data(from: "data:image/png;base64,YQ=="), Data([97]))
    XCTAssertEqual(RadiusNativeGroupFaviconRasterizer.data(from: "data:image/svg+xml,%3Csvg%3E%3C%2Fsvg%3E"), Data("<svg></svg>".utf8))
    for source in ["https://example.test/favicon.png", "file:///owned/icon.png", "data:,", "data:image/png;base64,not-base64"] {
      XCTAssertNil(RadiusNativeGroupFaviconRasterizer.data(from: source))
    }
  }

  func testFaviconPayloadAndPixelBuffersHaveExplicitCapacityBounds() {
    XCTAssertNil(RadiusNativeGroupFaviconRasterizer.data(from: "data:," + String(repeating: "a", count: 2*1024*1024)))
    XCTAssertNil(RadiusNativeGroupFaviconRasterizer.data(from: "data:," + String(repeating: "a", count: 1024*1024+1)))
    for width in [-1, 0, 129, Int.max] {
      XCTAssertNil(RadiusNativeGroupFaviconPixels(width: width, rgba: Data()).makeImage())
    }
    XCTAssertNil(RadiusNativeGroupFaviconPixels(width: 2, rgba: Data([0,0,0,0])).makeImage())
  }

  func testDecodedPixelHandoffUsesSRGBWithoutAnImageCodecOnTheUIThread() throws {
    let image = try XCTUnwrap(RadiusNativeGroupFaviconPixels(width: 1, rgba: Data([255,0,0,255])).makeImage())
    XCTAssertEqual(image.width, 1)
    XCTAssertEqual(image.height, 1)
    XCTAssertEqual(image.bitsPerPixel, 32)
    XCTAssertEqual(image.bytesPerRow, 4)
    XCTAssertEqual(image.colorSpace?.name, CGColorSpace.sRGB)
    XCTAssertEqual(image.alphaInfo, .premultipliedLast)
  }
}
