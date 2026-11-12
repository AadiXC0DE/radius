import AppKit
import XCTest
@testable import RadiusNativeTabs

private let searchTabs = RadiusNativeOmniboxSubaction(id: "tabs", label: "Search Tabs", placeholder: "Search tabs…")
private let searchAction = RadiusNativeOmniboxSuggestion(id: "search", title: "Search Tabs", type: "radius-command",
  actionId: "tabs.search", subaction: searchTabs)
private let tabRows: [RadiusNativeOmniboxSuggestion] = [
  .init(id: "open", title: "Open Tab", type: "radius-command", actionId: "tabs.search.select", sectionTitle: "Open Tabs"),
  .init(id: "closed", title: "Closed Tab", type: "radius-command", actionId: "tabs.search.restore-tab", sectionTitle: "Recently Closed"),
  .init(id: "more", title: "Show More", type: "radius-command", affordance: "›", actionId: "tabs.search.more",
    subaction: .init(id: "recent", label: "Recently Closed")),
  .init(id: "history", title: "History", type: "radius-command", actionId: "tabs.search.history", sectionTitle: ""),
  .init(id: "bookmarks", title: "Bookmarks", type: "radius-command", actionId: "tabs.search.bookmarks"),
]

final class RadiusNativeOmniboxTabSearchTests: XCTestCase {
  func testShortcutStartsInsideSearchTabsAndBackRestoresActions() throws {
    var session = RadiusNativeOmniboxSession(request: .init(promptId: "tabs", anchorRect: .init(x: 0, y: 0, width: 720, height: 600),
      initialValue: "", actions: [searchAction], initialActionsMode: true, initialSubaction: searchTabs))
    XCTAssertEqual(session.scope?.label, "Search Tabs")
    XCTAssertEqual(session.displayValue, "")
    XCTAssertEqual(session.subactionPath, ["tabs"])
    let input = try XCTUnwrap(session.initialSubactionInput)
    XCTAssertEqual(input.subaction?.revision, 2)
    XCTAssertTrue(session.apply(.init(suggestions: tabRows, subaction: input.subaction)))
    XCTAssertEqual(session.submitResponse()?.selectedSuggestion?.id, "open")
    _ = session.clearScope(preservingDisplayValue: false)
    XCTAssertEqual(session.scope?.label, "Actions")
    XCTAssertEqual(session.selectedSuggestion?.id, "search")
    XCTAssertEqual(session.subactionPath, [])
    XCTAssertFalse(session.apply(.init(suggestions: tabRows, subaction: input.subaction)))
  }

  func testGroupsUseNormalPickerRowMetricsAndFooterSeparator() {
    let layout = RadiusNativeOmniboxTabSearchLayout(suggestions: tabRows, width: 344)
    XCTAssertEqual(layout.rows.count, 5)
    XCTAssertEqual(layout.headings.compactMap { $0 }.count, 3)
    XCTAssertEqual(layout.headings[3]?.height, 9)
    XCTAssertEqual(layout.height, 2 * 24 + 9 + 5 * RadiusNativeOmniboxPanelLayout.paletteRowPitch)
    for index in 1..<layout.rows.count { XCTAssertGreaterThan(layout.rows[index].minY, layout.rows[index - 1].maxY) }
    for row in layout.rows {
      XCTAssertEqual(row.height, RadiusNativeOmniboxPanelLayout.paletteRowHeight)
      XCTAssertEqual(row.width, 344)
    }
    XCTAssertEqual(layout.rows[2].minY - layout.rows[1].minY, RadiusNativeOmniboxPanelLayout.paletteRowPitch)
    XCTAssertEqual(RadiusNativeOmniboxRowPresentation(suggestion: tabRows[0]).icon, .systemSymbol("globe"))
    XCTAssertEqual(RadiusNativeOmniboxRowPresentation(suggestion: tabRows[3]).icon, .systemSymbol("clock.arrow.circlepath"))
  }

  func testLongGroupsScrollWithinTheNormalPickerHeightInsteadOfShrinkingRows() throws {
    let suggestions = (0..<30).map { index in
      RadiusNativeOmniboxSuggestion(id: "tab-\(index)", title: "Tab \(index)", type: "radius-command",
        actionId: "tabs.search.select", sectionTitle: index == 0 ? "Open Tabs" : nil)
    }
    let grouped = RadiusNativeOmniboxTabSearchLayout(suggestions: suggestions, width: 704)
    let panel = try XCTUnwrap(RadiusNativeOmniboxPanelLayout(
      anchor: .init(x: 0, y: 0, width: 720, height: 900), suggestionCount: suggestions.count,
      commandPalette: true, groupedListHeight: grouped.height))
    XCTAssertEqual(panel.cardInParent.height, RadiusNativeOmniboxPanelLayout.paletteHeight(suggestionCount: suggestions.count) + 48)
    XCTAssertGreaterThan(grouped.height, panel.cardInParent.height)
    XCTAssertTrue(grouped.rows.allSatisfy { $0.height == RadiusNativeOmniboxPanelLayout.paletteRowHeight })
  }
}

@MainActor
final class RadiusNativeOmniboxTabSearchEditorTests: XCTestCase {
  private func descendants(_ view: NSView) -> [NSView] { view.subviews.flatMap { [$0] + descendants($0) } }

  func testLargeSearchRecyclesViewsWithoutLosingKeyboardOrAccessibilityResults() throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 760), styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let editor = RadiusNativeOmniboxEditorView(frame: .zero)
    editor.commandPalette = true; window.contentView?.addSubview(editor)
    var inputs: [RadiusNativeOmniboxInputEvent] = [], responses: [RadiusNativeOmniboxResponse] = []
    defer { editor.dismissActiveSession(); window.close() }
    XCTAssertTrue(editor.show(request: .init(promptId: "large", anchorRect: .init(x: 0, y: 0, width: 720, height: 600),
      initialValue: "", actions: [searchAction], initialActionsMode: true, initialSubaction: searchTabs),
      onInput: { inputs.append($0) }, onResolve: { responses.append($0) }))
    let results = (0..<400).map { index in RadiusNativeOmniboxSuggestion(id: "tab-\(index)", title: "Tab \(index)", type: "radius-command",
      actionId: "tabs.search.select", sectionTitle: index == 0 ? "Open Tabs" : nil) }
    XCTAssertTrue(editor.update(.init(suggestions: results, subaction: inputs[0].subaction)))
    XCTAssertEqual(editor.debugSuggestionCount, 400)
    XCTAssertLessThanOrEqual(editor.debugAllocatedRowCount, 12)
    editor.debugScrollToSuggestion(399)
    XCTAssertTrue(editor.debugVisibleResultIndices.contains(399))
    XCTAssertLessThanOrEqual(editor.debugAllocatedRowCount, 12)
    let list = try XCTUnwrap(descendants(editor).first { $0.accessibilityLabel() == "Suggestions" })
    let peers = try XCTUnwrap(list.accessibilityChildren() as? [NSAccessibilityElement])
    XCTAssertEqual(peers.count, 400)
    let last = peers[399]
    XCTAssertEqual(last.accessibilityIndex(), 399)
    XCTAssertEqual(last.accessibilityLabel(), "Tab 399")
    editor.debugScrollToSuggestion(0)
    last.setAccessibilityFocused(true)
    XCTAssertTrue(editor.debugVisibleResultIndices.contains(399))
    editor.debugMoveSelection(by: 399)
    XCTAssertEqual(editor.debugSelectedIndex, 399)
    XCTAssertTrue(editor.debugVisibleResultIndices.contains(399))
    XCTAssertTrue(last.accessibilityPerformPress())
    XCTAssertEqual(responses.last?.selectedSuggestion?.id, "tab-399")
    XCTAssertFalse(last.accessibilityPerformPress(), "Stale AX peers cannot act after dismissal")
    XCTAssertFalse(window.isVisible)
  }

  func testDirectEntrySectionsKeyboardAndAppearance() throws {
    for dark in [false, true] { for width: Double in [360, 720] {
      let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 760), styleMask: [.borderless], backing: .buffered, defer: false)
      let editor = RadiusNativeOmniboxEditorView(frame: .zero)
      editor.commandPalette = true
      window.contentView?.addSubview(editor)
      var events: [RadiusNativeOmniboxInputEvent] = []
      var responses: [RadiusNativeOmniboxResponse] = []
      XCTAssertTrue(editor.show(request: .init(promptId: "tabs", anchorRect: .init(x: 30, y: 30, width: width, height: 600),
        initialValue: "", selectInitialText: false, appearance: dark ? "dark" : "light", actions: [searchAction],
        initialActionsMode: true, initialSubaction: searchTabs), onInput: { events.append($0) }, onResolve: { responses.append($0) }))
      defer { editor.dismissActiveSession() }
      XCTAssertEqual(events.count, 1)
      XCTAssertEqual(events[0].subaction?.path, ["tabs"])
      XCTAssertTrue(editor.update(.init(suggestions: tabRows, subaction: events[0].subaction)))
      editor.layoutSubtreeIfNeeded()
      let resultRows = descendants(editor).filter {
        !$0.isHiddenOrHasHiddenAncestor && $0.accessibilityIdentifier().hasPrefix("radius.omnibar.suggestion.")
      }
      XCTAssertEqual(resultRows.count, tabRows.count)
      for row in resultRows {
        XCTAssertEqual(row.frame.height, RadiusNativeOmniboxPanelLayout.paletteRowHeight)
        let iconTile = try XCTUnwrap(descendants(row).first {
          $0.accessibilityIdentifier() == "radius.omnibar.action-icon-background"
        })
        XCTAssertFalse(iconTile.isHidden)
        XCTAssertEqual(iconTile.frame.size, CGSize(width: 24, height: 24))
        XCTAssertEqual(iconTile.frame.midY, row.bounds.midY)
      }
      XCTAssertTrue(editor.debugTextFieldIsFirstResponder)
      XCTAssertTrue(descendants(editor).contains { !$0.isHidden && $0.accessibilityLabel() == "Search Tabs mode" })
      for title in ["Open Tabs", "Recently Closed"] {
        XCTAssertTrue(descendants(editor).contains { !$0.isHidden && ($0 as? NSTextField)?.stringValue == title })
      }
      if let directory = ProcessInfo.processInfo.environment["RADIUS_PALETTE_STYLE_RENDER_DIR"] {
        let bitmap = try XCTUnwrap(editor.bitmapImageRepForCachingDisplay(in: editor.bounds))
        editor.cacheDisplay(in: editor.bounds, to: bitmap)
        try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(
          to: URL(fileURLWithPath: directory).appendingPathComponent("tab-search-\(dark)-\(Int(width)).png"))
      }
      XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.moveDown(_:))))
      XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.moveDown(_:))))
      XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.insertNewline(_:))))
      XCTAssertEqual(events.last?.subaction?.path, ["tabs", "recent"])
      XCTAssertTrue(responses.isEmpty)
      XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.cancelOperation(_:))))
      XCTAssertEqual(events.last?.subaction?.path, ["tabs"])
      XCTAssertTrue(editor.update(.init(suggestions: tabRows, subaction: events.last?.subaction)))
      XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.insertNewline(_:))))
      XCTAssertEqual(responses.last?.selectedSuggestion?.id, "open")
      XCTAssertFalse(window.isVisible)
    } }
  }
}
