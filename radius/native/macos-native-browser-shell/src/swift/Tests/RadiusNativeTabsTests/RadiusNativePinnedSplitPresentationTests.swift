import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativePinnedSplitPresentationTests: XCTestCase {
  private func descendants(_ view: NSView) -> [NSView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }

  func testAppearanceUpdatesExistingSplitRowsAndPinnedTiles() throws {
    _ = NSApplication.shared
    for pinned in [false, true] {
      let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 960, height: 720),
        styleMask: [.borderless], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      let root = try XCTUnwrap(window.contentView)
      let suite = "StackedSplitFavicons.\(UUID().uuidString)"
      let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
      func snapshot(_ revision: Int, stacked: Bool) -> RadiusNativeBrowserShellState {
        .init(revision: revision, shellId: suite, stackSplitTabFavicons: stacked,
          activeTabId: 2, sidebarWidth: 320, tabs: [
            .init(tabId: 1, title: "Left pane", pinned: pinned),
            .init(tabId: 2, title: "Right pane", active: true, pinned: pinned),
            .init(tabId: 3, title: "Single tab"),
          ], splitLayout: .init(slots: [
            .init(id: "split-slot", root: .split(id: "split", axis: .horizontal,
              children: [.leaf(id: "left", tabId: 1), .leaf(id: "right", tabId: 2)], sizes: nil)),
            .init(id: "single-slot", root: .leaf(id: "single", tabId: 3)),
          ], activeSlotId: "split-slot", focusedCellId: "right"))
      }
      let controller = RadiusNativeBrowserShellController(sourceView: root,
        state: snapshot(1, stacked: false), intentDelivery: .legacyJSON { _ in },
        sidebarPreferenceStore: .init(defaults: defaults))
      XCTAssertTrue(controller.attach())
      defer { controller.detach(); window.close(); defaults.removePersistentDomain(forName: suite) }

      let rows = descendants(root).compactMap { $0 as? RadiusNativeTabRowView }
      let row = try XCTUnwrap(rows.first { $0.item.tabIds == [1, 2] })
      let single = try XCTUnwrap(rows.first { $0.item.tabIds == [3] })
      XCTAssertEqual(row.debugSplitPresentationUpdateCounts.count, pinned ? 0 : 2)

      controller.update(state: snapshot(2, stacked: true), animated: false)
      root.layoutSubtreeIfNeeded()
      let stack = try XCTUnwrap(row.subviews.compactMap { $0 as? RadiusNativeSplitFaviconStackView }.first)
      XCTAssertFalse(stack.isHidden)
      XCTAssertTrue(row.isAccessibilityElement())
      XCTAssertTrue(row.contextMenuSourceView(forTabId: 2) === row)
      XCTAssertEqual(stack.frame.midY, row.bounds.midY, accuracy: 0.001)
      XCTAssertFalse(single.subviews.contains { $0 is RadiusNativeSplitFaviconStackView })
      if pinned {
        XCTAssertEqual(stack.frame.midX, row.bounds.midX, accuracy: 0.001)
      } else {
        XCTAssertEqual(row.inlineTitle(forTabId: 2)?.stringValue, "Right pane")
      }

      controller.update(state: snapshot(3, stacked: false), animated: false)
      XCTAssertTrue(stack.isHidden)
      XCTAssertEqual(row.debugSplitPresentationUpdateCounts.count, pinned ? 0 : 2)
    }
  }

  private func state(revision: Int, panes: [Int], slotID: String = "pin", neighbors: Int = 4,
    active: Int? = nil, otherSlotPrefix: String = "slot", dark: Bool = false) -> RadiusNativeBrowserShellState {
    let pins = Array(20..<(20 + neighbors))
    let ids = panes + pins + [100, 101]
    let selected = active ?? panes.last!
    let root: RadiusNativeTabSlotNode = panes.count == 1
      ? .leaf(id: "cell-\(panes[0])", tabId: panes[0])
      : .split(id: "split", axis: .vertical,
        children: panes.map { .leaf(id: "cell-\($0)", tabId: $0) }, sizes: nil)
    return .init(revision: revision, nativeRevision: revision, nativeLayoutRevision: revision,
      shellId: "pinned-split-presentation", dark: dark, activeTabId: selected, sidebarWidth: 320,
      singlePaneLayout: .init(layoutRevision: revision, enabled: panes.count == 1,
        targetWebContentsId: panes.count == 1 ? selected : nil),
      splitPaneToolbars: panes.count > 1 ? panes.map {
        .init(cellId: "cell-\($0)", tabId: $0, addressBarPresentation: .init(tabId: $0, url: "about:blank"))
      } : [],
      tabs: ids.map { .init(tabId: $0, title: "Tab \($0)", url: "about:blank",
        active: $0 == selected, pinned: $0 < 100) },
      tabGroups: [.init(id: "project", name: "Project", tabIds: [100, 101], pinned: true,
        kind: "project-chat", projectId: "project")],
      splitLayout: .init(slots: [.init(id: slotID, root: root)] + (pins + [100, 101]).map {
        .init(id: "\(otherSlotPrefix)-\($0)", root: .leaf(id: "cell-\($0)", tabId: $0))
      }, activeSlotId: slotID, focusedCellId: "cell-\(selected)"))
  }

  func testPinnedSplitUsesOneCenteredSplitGlyphEvenWithAStreamingFavicon() throws {
    let favicon = NSImage(size: .init(width: 16, height: 16), flipped: false) { rect in
      NSColor.systemRed.setFill(); rect.fill(); return true
    }
    let data = try XCTUnwrap(favicon.tiffRepresentation)
    let uri = "data:image/tiff;base64," + data.base64EncodedString()
    for dark in [false, true] {
      let scene = RadiusSidebarSceneBuilder.build(state: state(revision: 1, panes: [1, 2]))
      let item = try XCTUnwrap(scene.pinnedRows.first)
      XCTAssertEqual(item.tabIds, [1, 2])
      XCTAssertTrue(item.segments.isEmpty, "One compact tile, not independently sized pane segments")
      let row = RadiusNativeTabRowView(item: item)
      row.applyPresentation(item: item,
        tab: .init(tabId: 1, title: "Chat", url: "radius://chat/", pinned: true,
          favicons: [uri], faviconStatus: .streaming), group: nil,
        accentColor: .systemBlue, dark: dark, metrics: .radiusDefaults,
        visualStyle: .radiusDefaults, motion: .radiusDefaults, selectionManagedExternally: false)
      row.layoutSubtreeIfNeeded()
      let icon = try XCTUnwrap(row.subviews.compactMap { $0 as? RadiusNativeTabFaviconView }.first)
      XCTAssertFalse(icon.isHidden)
      XCTAssertTrue(row.subviews.compactMap { $0 as? RadiusNativeChatActivityView }.allSatisfy { !$0.isStreaming },
        "A pane's activity must not replace the collection glyph")
      XCTAssertNotNil(icon.contentTintColor, "The split glyph is template chrome, not a page favicon")
      XCTAssertEqual(icon.frame.midX, row.bounds.midX, accuracy: 0.001)
      XCTAssertEqual(icon.frame.midY, row.bounds.midY, accuracy: 0.001)
      XCTAssertTrue(row.accessibilityLabel()?.contains("Split") == true)
      XCTAssertTrue(row.isAccessibilityElement())

      let collapsed = try XCTUnwrap(RadiusSidebarSceneBuilder.build(
        state: state(revision: 2, panes: [2])).pinnedRows.first)
      row.applyPresentation(item: collapsed,
        tab: .init(tabId: 2, title: "Chat", url: "radius://chat/", pinned: true,
          favicons: [uri]), group: nil, accentColor: .systemBlue, dark: dark,
        metrics: .radiusDefaults, visualStyle: .radiusDefaults, motion: .radiusDefaults,
        selectionManagedExternally: false)
      row.layoutSubtreeIfNeeded()
      XCTAssertNil(icon.contentTintColor, "A single remaining pane regains its real favicon")
      XCTAssertNotNil(icon.image)
      XCTAssertFalse(row.accessibilityLabel()?.contains("Split") == true)
      XCTAssertEqual(icon.frame.midX, row.bounds.midX, accuracy: 0.001)
      XCTAssertEqual(icon.frame.midY, row.bounds.midY, accuracy: 0.001)
    }
  }

  func testDraggingAcrossPinnedBoundaryUsesDestinationSplitContentsBeforeRelease() throws {
    _ = NSApplication.shared
    for initiallyPinned in [false, true] { for reducedMotion in [false, true] {
      let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 960, height: 720),
        styleMask: [.borderless], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      let root = try XCTUnwrap(window.contentView)
      let suite = "SplitPinDrag.\(UUID().uuidString)"
      let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
      let input = RadiusNativeBrowserShellState(shellId: suite, activeTabId: 2, sidebarWidth: 320,
        tabs: [.init(tabId: 10, title: "Pinned neighbor", pinned: true),
          .init(tabId: 1, title: "Left pane", pinned: initiallyPinned),
          .init(tabId: 2, title: "Right pane", active: true, pinned: initiallyPinned),
          .init(tabId: 20, title: "Normal neighbor")],
        splitLayout: .init(slots: [.init(id: "split-slot", root: .split(id: "split", axis: .horizontal,
          children: [.leaf(id: "left", tabId: 1), .leaf(id: "right", tabId: 2)], sizes: [0.5, 0.5]))]))
      var intents: [[String: Any]] = []
      let controller = RadiusNativeBrowserShellController(sourceView: root, state: input,
        intentDelivery: .legacyJSON { intents.append($0) }, sidebarPreferenceStore: .init(defaults: defaults))
      controller.debugSetReducedMotion(reducedMotion)
      XCTAssertTrue(controller.attach())
      defer { controller.detach(); window.close(); defaults.removePersistentDomain(forName: suite) }
      root.layoutSubtreeIfNeeded()
      let rows = descendants(root).compactMap { $0 as? RadiusNativeTabRowView }
      let row = try XCTUnwrap(rows.first { $0.item.tabIds == [1, 2] })
      let receiver = try XCTUnwrap(row.contextMenuSourceView(forTabId: 2))
      func event(_ type: NSEvent.EventType, _ point: CGPoint) throws -> NSEvent {
        try XCTUnwrap(NSEvent.mouseEvent(with: type, location: point, modifierFlags: [],
          timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
          context: nil, eventNumber: 0, clickCount: 1, pressure: 1))
      }
      receiver.mouseDown(with: try event(.leftMouseDown,
        receiver.convert(.init(x: receiver.bounds.midX, y: receiver.bounds.midY), to: nil)))
      // Cross both ways in the same gesture to exercise content replacement,
      // including an interrupted shape animation, before any native commit.
      var dropPoint = CGPoint.zero
      for pinned in [!initiallyPinned, initiallyPinned, !initiallyPinned] {
        let target = try XCTUnwrap(descendants(root).compactMap { $0 as? RadiusNativeTabRowView }
          .first { $0.item.tabIds == [pinned ? 10 : 20] })
        let point = target.convert(.init(x: target.bounds.midX, y: target.bounds.midY), to: nil)
        dropPoint = point
        receiver.mouseDragged(with: try event(.leftMouseDragged, point))
        root.layoutSubtreeIfNeeded()
        let item = try XCTUnwrap(controller.debugDragGhostItem)
        XCTAssertEqual(item.kind, pinned ? .pinnedTab : .tab)
        XCTAssertEqual(item.tabIds, [1, 2])
        XCTAssertEqual(item.segments.map(\.tabId), pinned ? [] : [1, 2])
        let ghost = try XCTUnwrap(descendants(root).compactMap { $0 as? RadiusNativeTabRowView }
          .first { $0.item.id == item.id })
        let icon = try XCTUnwrap(ghost.subviews.compactMap { $0 as? RadiusNativeTabFaviconView }.first)
        XCTAssertEqual(icon.isHidden, !pinned)
        if pinned { XCTAssertNotNil(icon.contentTintColor, "Use the pinned collection glyph") }
        XCTAssertFalse(controller.debugDragGhostHidden)
        XCTAssertEqual(ghost.alphaValue, 1)
      }
      XCTAssertFalse(intents.contains { $0["action"] as? String == "reorder-tab" })
      receiver.mouseUp(with: try event(.leftMouseUp, dropPoint))
      let commits = intents.filter { $0["action"] as? String == "reorder-tab" }
      XCTAssertEqual(commits.count, 1)
      XCTAssertEqual(commits.first?["tabIds"] as? [Int], [1, 2])
      XCTAssertEqual(commits.first?["targetPinned"] as? Bool, !initiallyPinned)
      XCTAssertFalse(window.isVisible, "Native pointer tests must not activate a window")
    } }
  }

  func testClosingEitherPaneKeepsPinnedGridAndProjectsAtExactlyTheSameCoordinates() throws {
    _ = NSApplication.shared
    for neighbors in [0, 4, 5, 10] { for retained in [false, true] { for reducedMotion in [false, true] {
      let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 800),
        styleMask: [.borderless], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      let root = try XCTUnwrap(window.contentView)
      let suite = "PinnedSplitGeometry.\(UUID().uuidString)"
      let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
      var now = 0.0
      let clock = RadiusRowAnimationClock(now: { now }, automaticallyDriven: false)
      let controller = RadiusNativeBrowserShellController(sourceView: root,
        state: state(revision: 1, panes: [1, 2, 3], neighbors: neighbors),
        intentDelivery: .legacyJSON { _ in }, sidebarPreferenceStore: .init(defaults: defaults),
        motionCoordinator: RadiusTabMotionCoordinator(rowClock: clock))
      controller.debugSetReducedMotion(reducedMotion)
      XCTAssertTrue(controller.attach())
      if retained { XCTAssertTrue(controller.setSpacePresented(true)) }
      defer { controller.detach(); window.close(); defaults.removePersistentDomain(forName: suite) }
      now += 1; clock.advance(); root.layoutSubtreeIfNeeded()
      func poses() -> [String: CGRect] {
        Dictionary(uniqueKeysWithValues: descendants(root).compactMap { $0 as? RadiusNativeTabRowView }
          .filter { !$0.isHiddenOrHasHiddenAncestor }.map { ($0.item.id, $0.convert($0.bounds, to: root)) })
      }
      let baseline = poses()
      let pin = try XCTUnwrap(descendants(root).compactMap { $0 as? RadiusNativeTabRowView }
        .first { $0.item.id == "slot:pin" })
      for (index, panes) in [[1, 2], [2], [2, 3], [3], [1, 2, 3]].enumerated() {
        controller.update(state: state(revision: index + 2, panes: panes, neighbors: neighbors), animated: true)
        for _ in 0..<10 {
          now += 0.01; clock.advance(); root.layoutSubtreeIfNeeded()
          XCTAssertEqual(poses(), baseline, "No geometry change while the pinned collection survives")
          XCTAssertTrue(descendants(root).contains { $0 === pin }, "Retain the same pinned tile")
          XCTAssertEqual(pin.alphaValue, 1)
        }
      }
      XCTAssertFalse(window.isVisible)
    } } }
  }

  func testSplitLayoutIdentityChangesDoNotReinsertSurvivingSidebarRows() throws {
    _ = NSApplication.shared
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 800),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let root = try XCTUnwrap(window.contentView)
    let suite = "PinnedSplitContinuity.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    var now = 0.0
    let clock = RadiusRowAnimationClock(now: { now }, automaticallyDriven: false)
    let controller = RadiusNativeBrowserShellController(sourceView: root,
      state: state(revision: 1, panes: [1], slotID: "restored"),
      intentDelivery: .legacyJSON { _ in }, sidebarPreferenceStore: .init(defaults: defaults),
      motionCoordinator: RadiusTabMotionCoordinator(rowClock: clock))
    XCTAssertTrue(controller.attach())
    defer { controller.detach(); window.close(); defaults.removePersistentDomain(forName: suite) }
    now += 1; clock.advance(); root.layoutSubtreeIfNeeded()
    let row = try XCTUnwrap(descendants(root).compactMap { $0 as? RadiusNativeTabRowView }
      .first { $0.item.id == "slot:restored" })
    let pose = row.convert(row.bounds, to: root)
    let otherRows = descendants(root).compactMap { $0 as? RadiusNativeTabRowView }
      .filter { ($0.item.kind == .tab || $0.item.kind == .pinnedTab) && $0 !== row }
      .map { (row: $0, tabID: $0.item.tabIds[0], frame: $0.convert($0.bounds, to: root)) }
    for (index, step) in [([1, 2], "native-split"), ([2], "native-survivor"), ([2, 3], "next-split")].enumerated() {
      controller.update(state: state(revision: index + 2, panes: step.0, slotID: step.1,
        otherSlotPrefix: step.1), animated: true)
      root.layoutSubtreeIfNeeded()
      let current = try XCTUnwrap(descendants(root).compactMap { $0 as? RadiusNativeTabRowView }
        .first { $0.item.id == "slot:\(step.1)" })
      XCTAssertTrue(current === row, "Layout-node replacement is not a new pinned item")
      for _ in 0..<10 {
        now += 0.01; clock.advance(); root.layoutSubtreeIfNeeded()
        XCTAssertEqual(current.convert(current.bounds, to: root), pose)
        XCTAssertEqual(current.alphaValue, 1, "No remove/insert fade when closing a pane")
        for previous in otherRows {
          let current = try XCTUnwrap(descendants(root).compactMap { $0 as? RadiusNativeTabRowView }
            .first { $0.item.tabIds == [previous.tabID] })
          XCTAssertTrue(current === previous.row, "Unrelated project rows must survive native ID normalization")
          XCTAssertEqual(current.convert(current.bounds, to: root), previous.frame)
          XCTAssertEqual(current.alphaValue, 1)
        }
      }
    }
  }

  func testRowContinuityNeverAliasesActualMergesSeparationsOrUnrelatedTabs() {
    func item(_ id: String, _ tabs: [Int], kind: RadiusTabPresentationKind = .pinnedTab,
      group: String? = nil) -> RadiusTabPresentationItem {
      .init(id: id, kind: kind, tabIds: tabs, groupId: group, title: id, active: false,
        pinned: kind == .pinnedTab, collapsed: false, frame: .zero)
    }
    func matching(_ before: [RadiusTabPresentationItem], _ after: [RadiusTabPresentationItem]) -> [String: String] {
      RadiusTabLayoutEngine.continuingRowIDs(previous: before, next: after)
    }
    XCTAssertEqual(matching([item("old", [1, 2])], [item("new", [2])]), ["old": "new"])
    XCTAssertEqual(matching([item("old", [1])], [item("new", [1, 2])]), ["old": "new"])
    XCTAssertEqual(matching([item("a", [1]), item("b", [2])], [item("merged", [1, 2])]), [:])
    XCTAssertEqual(matching([item("old", [1, 2])], [item("a", [1]), item("b", [2])]), [:])
    XCTAssertEqual(matching([item("old", [1])], [item("new", [2])]), [:])
    XCTAssertEqual(matching([item("old", [1])], [item("new", [1], kind: .tab)]), [:])
    XCTAssertEqual(matching([item("old", [1], group: "a")], [item("new", [1], group: "b")]), [:])
    XCTAssertEqual(matching([item("kept", [1, 2])], [item("kept", [1]), item("new", [2])]), [:])
  }

  func testCapturePinnedSplitAndSurvivorOnIsolatedDisplay() throws {
    guard let displayID = ProcessInfo.processInfo.environment["CODEX_VIRTUAL_DISPLAY_ID"].flatMap(UInt32.init) else {
      throw XCTSkip("Use the macOS virtual display for native split-glyph verification")
    }
    let screen = try XCTUnwrap(NSScreen.screens.first {
      ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == displayID
    })
    let foreground = NSWorkspace.shared.frontmostApplication?.processIdentifier
    let window = NSPanel(contentRect: .init(x: screen.frame.minX + 40, y: screen.frame.minY + 40,
      width: 1000, height: 720), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    XCTAssertTrue(screen.frame.contains(window.frame))
    let root = try XCTUnwrap(window.contentView)
    let suite = "PinnedSplitCapture.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    let controller = RadiusNativeBrowserShellController(sourceView: root,
      state: state(revision: 1, panes: [1, 2]), intentDelivery: .legacyJSON { _ in },
      sidebarPreferenceStore: .init(defaults: defaults))
    controller.debugSetReducedMotion(true)
    XCTAssertTrue(controller.attach())
    defer { controller.detach(); defaults.removePersistentDomain(forName: suite) }
    window.orderFront(nil)
    var revision = 1
    for dark in [false, true] {
      root.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
      for panes in [[1, 2], [2], [2, 3]] {
        revision += 1
        controller.update(state: state(revision: revision, panes: panes, dark: dark), animated: false)
        root.layoutSubtreeIfNeeded(); root.displayIfNeeded()
        if let directory = ProcessInfo.processInfo.environment["RADIUS_PINNED_SPLIT_EVIDENCE_DIR"] {
          try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
          let bounds = CGRect(x: 0, y: 0, width: 320, height: 720)
          let bitmap = try XCTUnwrap(root.bitmapImageRepForCachingDisplay(in: bounds))
          root.cacheDisplay(in: bounds, to: bitmap)
          let name = "\(dark ? "dark" : "light")-\(panes.map(String.init).joined(separator: "-"))"
          try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to:
            URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
        }
      }
    }
    XCTAssertEqual(NSWorkspace.shared.frontmostApplication?.processIdentifier, foreground)
  }
}
