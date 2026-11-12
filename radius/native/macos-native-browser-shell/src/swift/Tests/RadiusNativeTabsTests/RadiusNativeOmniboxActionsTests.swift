import XCTest
import AppKit
@testable import RadiusNativeTabs

final class RadiusNativeOmniboxActionsTests: XCTestCase {
  @MainActor
  func testRealEditorTabModeAndReturnDispatchWithoutShowingAWindow() throws {
    let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 800, height: 600), styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let root = try XCTUnwrap(window.contentView)
    let editor = RadiusNativeOmniboxEditorView(frame: .zero)
    editor.commandPalette = true
    root.addSubview(editor)
    var events: [RadiusNativeOmniboxInputEvent] = []
    var response: RadiusNativeOmniboxResponse?
    XCTAssertTrue(editor.show(request: .init(promptId: "real-editor", anchorRect: .init(x: 40, y: 40, width: 720, height: 456), initialValue: "",
      actions: [action("tabs.close", "Close Tab"), action("tabs.reopen-closed", "Reopen Closed Tab"),
        action("tabs.next", "Next Tab"), action("tabs.previous", "Previous Tab"),
        action("tabs.split-left", "Add Left Split"), action("tabs.split-right", "Add Right Split"),
        action("chat.new", "New Chat"), action("terminal.new", "New Terminal")], actionsTabEnabled: true),
      onInput: { events.append($0) }, onResolve: { response = $0 }))
    XCTAssertTrue(editor.control(NSTextField(), textView: NSTextView(), doCommandBy: #selector(NSResponder.insertTab(_:))))
    XCTAssertEqual(events.last?.scope?.label, "Actions")
    editor.layoutSubtreeIfNeeded()
    if let path = ProcessInfo.processInfo.environment["RADIUS_ACTIONS_SCREENSHOT_PATH"] {
      let bitmap = try XCTUnwrap(editor.bitmapImageRepForCachingDisplay(in: editor.bounds))
      editor.cacheDisplay(in: editor.bounds, to: bitmap)
      try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to: URL(fileURLWithPath: path))
    }
    editor.debugReplaceText("close")
    XCTAssertEqual(events.last?.scope?.keyword, ">")
    XCTAssertTrue(editor.control(NSTextField(), textView: NSTextView(), doCommandBy: #selector(NSResponder.insertNewline(_:))))
    XCTAssertEqual(response?.selectedSuggestion?.type, "radius-command")
    XCTAssertEqual(response?.selectedSuggestion?.id, "prompt:command:tabs.close")
    XCTAssertFalse(window.isVisible)
  }
  private func action(_ id: String, _ title: String, disabled: String? = nil) -> RadiusNativeOmniboxSuggestion {
    .init(id: "prompt:command:\(id)", title: title, subtitle: "Description must not be shown", type: "radius-command",
      affordance: id == "tabs.close" ? "⌘W" : nil, actionId: id,
      actionKeywords: ["dismiss"], actionDisabledReason: disabled)
  }

  @MainActor
  private func descendants(_ view: NSView) -> [NSView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }

  @MainActor
  func testTabEntersActionsFromSelectedAddressWithModeDiscovery() throws {
    for commandPalette in [false, true] {
      for initial in ["", "https://example.test/path"] {
        let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 800, height: 600),
          styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        defer { window.close() }
        let editor = RadiusNativeOmniboxEditorView(frame: .zero)
        editor.commandPalette = commandPalette
        window.contentView?.addSubview(editor)
        var events: [RadiusNativeOmniboxInputEvent] = []
        var responses: [RadiusNativeOmniboxResponse] = []
        XCTAssertTrue(editor.show(request: .init(promptId: "address-tab",
          anchorRect: .init(x: 40, y: 40, width: 720, height: 456), initialValue: initial,
          selectInitialText: true, actions: [action("tabs.close", "Close Tab")], actionsTabEnabled: true),
          onInput: { events.append($0) }, onResolve: { responses.append($0) }))
        let field = try XCTUnwrap(descendants(editor).compactMap { $0 as? NSTextField }
          .first { $0.isEditable })
        XCTAssertEqual(field.placeholderString, commandPalette ? "Search or enter URL" : "Search or enter URL. Tab for actions")
        XCTAssertEqual(field.currentEditor()?.selectedRange, NSRange(location: 0, length: initial.utf16.count))
        XCTAssertFalse(descendants(editor).contains { $0.accessibilityIdentifier() == "radius.omnibar.actions" })
        editor.layoutSubtreeIfNeeded()
        XCTAssertEqual(try XCTUnwrap(field.superview).bounds.maxX - field.frame.maxX, 14)
        if commandPalette, initial.isEmpty,
          let path = ProcessInfo.processInfo.environment["RADIUS_ACTIONS_SEARCH_SCREENSHOT_PATH"] {
          let bitmap = try XCTUnwrap(editor.bitmapImageRepForCachingDisplay(in: editor.bounds))
          editor.cacheDisplay(in: editor.bounds, to: bitmap)
          try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to: URL(fileURLWithPath: path))
        }
        XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.insertTab(_:))))
        XCTAssertEqual(events.last?.scope?.label, "Actions")
        XCTAssertEqual(field.placeholderString, "Search actions…")
        XCTAssertEqual(editor.debugTextValue, "")
        XCTAssertTrue(editor.debugTextFieldIsFirstResponder)
        XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.insertTab(_:))))
        XCTAssertEqual(events.last?.scopeActive, false)
        XCTAssertEqual(editor.debugTextValue, initial)
        XCTAssertEqual(field.placeholderString, commandPalette ? "Search or enter URL" : "Search or enter URL. Tab for actions")
        XCTAssertTrue(responses.isEmpty, "Tab toggles mode without navigating or closing the menu")
        XCTAssertFalse(window.isVisible)
      }
    }
  }

  @MainActor
  func testDisabledTabActivationHasNoHintAndDoesNotEnterActions() throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 800, height: 600),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let editor = RadiusNativeOmniboxEditorView(frame: .zero)
    editor.commandPalette = true
    window.contentView?.addSubview(editor)
    var events: [RadiusNativeOmniboxInputEvent] = []
    XCTAssertTrue(editor.show(request: .init(promptId: "tab-disabled",
      anchorRect: .init(x: 40, y: 40, width: 720, height: 456), initialValue: "",
      actions: [action("tabs.close", "Close Tab")], actionsTabEnabled: false),
      onInput: { events.append($0) }, onResolve: { _ in }))
    let field = try XCTUnwrap(descendants(editor).compactMap { $0 as? NSTextField }.first { $0.isEditable })
    XCTAssertEqual(field.placeholderString, "Search or enter URL")
    XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.insertTab(_:))))
    XCTAssertFalse(events.contains { $0.scope?.keyword == ">" })
    editor.debugReplaceText(">")
    XCTAssertEqual(events.last?.scope?.label, "Actions", "Explicit prefix entry remains available")
  }

  @MainActor
  func testTabAlwaysExitsActionsAfterFilteringAndSelectionAndCanToggleBackIn() throws {
    for initial in ["", "https://example.test"] {
      let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 800, height: 600),
        styleMask: [.borderless], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      defer { window.close() }
      let editor = RadiusNativeOmniboxEditorView(frame: .zero)
      editor.commandPalette = true
      window.contentView?.addSubview(editor)
      var events: [RadiusNativeOmniboxInputEvent] = []
      var responses: [RadiusNativeOmniboxResponse] = []
      XCTAssertTrue(editor.show(request: .init(promptId: "toggle", anchorRect: .init(x: 40, y: 40, width: 720, height: 456),
        initialValue: initial, actions: [action("tabs.close", "Close Tab"), action("tabs.next", "Next Tab")],
        actionsTabEnabled: true), onInput: { events.append($0) }, onResolve: { responses.append($0) }))
      XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.insertTab(_:))))
      for query in ["", "close", "nothing-matches"] {
        editor.debugReplaceText(query)
        editor.debugMoveSelection(by: 1)
        XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.insertTab(_:))))
        XCTAssertEqual(events.last?.scopeActive, false, query)
        XCTAssertEqual(editor.debugTextValue, initial)
        XCTAssertTrue(editor.isSessionActive)
        XCTAssertTrue(editor.debugTextFieldIsFirstResponder)
        XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.insertTab(_:))))
        XCTAssertEqual(events.last?.scope?.keyword, ">")
      }
      XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.insertBacktab(_:))))
      XCTAssertEqual(events.last?.scopeActive, false)
      XCTAssertTrue(responses.isEmpty, "Tab must not submit or dismiss the menu")
      XCTAssertFalse(window.isVisible)
    }
  }

  @MainActor
  func testActionsHideScrollbarsButKeyboardCanReachRowsOutsideTheViewport() throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 800, height: 600),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let editor = RadiusNativeOmniboxEditorView(frame: .zero)
    editor.commandPalette = true
    window.contentView?.addSubview(editor)
    XCTAssertTrue(editor.show(request: .init(promptId: "scroll", anchorRect: .init(x: 40, y: 40, width: 720, height: 456),
      initialValue: "", actions: (0..<40).map { action("custom.\($0)", "Action \($0)") },
      actionsTabEnabled: true, initialActionsMode: true), onInput: { _ in }, onResolve: { _ in }))
    let scroll = try XCTUnwrap(descendants(editor).compactMap { $0 as? NSScrollView }.first)
    XCTAssertFalse(scroll.hasVerticalScroller)
    XCTAssertFalse(scroll.hasHorizontalScroller)
    for _ in 0..<20 { editor.debugMoveSelection(by: 1) }
    XCTAssertEqual(editor.debugSelectedIndex, 20)
    XCTAssertGreaterThan(scroll.contentView.bounds.minY, 0)
    XCTAssertFalse(scroll.hasVerticalScroller, "Moving through overflow must not reveal a scroller")
    XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.insertTab(_:))))
    XCTAssertTrue(scroll.hasVerticalScroller, "Normal navigation retains its scrolling presentation")
    XCTAssertFalse(window.isVisible)
  }

  func testActionPresentationIsTitleOnlyEvenWithLegacyDescriptionMetadata() {
    for reason in [nil, "Select a tab first."] as [String?] {
      let presentation = RadiusNativeOmniboxRowPresentation(suggestion: action("tabs.close", "Close Tab", disabled: reason))
      XCTAssertEqual(presentation.title, "Close Tab")
      XCTAssertEqual(presentation.subtitle, "")
      XCTAssertEqual(presentation.affordance, "⌘W")
    }
    let navigation = RadiusNativeOmniboxRowPresentation(suggestion: .init(id: "nav", title: "Example", subtitle: "example.test", type: "url"))
    XCTAssertEqual(navigation.subtitle, "example.test", "Navigation rows keep their useful URL description")
  }

  private func session(_ actions: [RadiusNativeOmniboxSuggestion], initial: String = "", startInActions: Bool = false) -> RadiusNativeOmniboxSession {
    .init(request: .init(promptId: "prompt", anchorRect: .init(x: 0, y: 0, width: 700, height: 456),
      initialValue: initial, actions: actions, actionsTabEnabled: true, initialActionsMode: startInActions))
  }

  func testModeEntryFilteringAndEscapePreserveSourceInput() {
    var value = session([action("tabs.close", "Close Tab"), action("tabs.next", "Next Tab")], initial: "https://example.test")
    let entry = value.enterActions()
    XCTAssertEqual(entry.scope?.keyword, ">")
    XCTAssertEqual(value.displayValue, "")
    _ = value.edit(displayValue: "close")
    XCTAssertEqual(value.suggestions.map(\.actionId), ["tabs.close"])
    _ = value.moveSelection(by: 1)
    XCTAssertEqual(value.displayValue, "close", "Selecting a command must not replace the query")
    XCTAssertEqual(value.submitResponse()?.selectedSuggestion?.type, "radius-command")
    let exit = value.clearScope(preservingDisplayValue: true)
    XCTAssertEqual(exit.value, "https://example.test")
    XCTAssertFalse(value.isActionsMode)
  }

  func testPrefixEntryNeverSubmitsUnmatchedTextAsAURL() {
    var value = session([action("tabs.close", "Close Tab")])
    let event = value.edit(displayValue: ">close")
    XCTAssertTrue(value.isActionsMode)
    XCTAssertEqual(event.scope?.label, "Actions")
    XCTAssertEqual(value.displayValue, "close")
    _ = value.edit(displayValue: "missing")
    XCTAssertNil(value.submitResponse())
  }

  func testEmptyActionsOfferTheLiveConfigCommandWithoutReplacingTheQuery() {
    let config = action("app.open-config", "Open config.toml")
    var value = session([config, action("tabs.close", "Close Tab")], startInActions: true)
    _ = value.edit(displayValue: "nothing-matches")
    XCTAssertEqual(value.suggestions.count, 1)
    XCTAssertEqual(value.suggestions.first?.id, config.id)
    XCTAssertEqual(value.suggestions.first?.actionId, "app.open-config")
    let row = RadiusNativeOmniboxRowPresentation(suggestion: value.suggestions[0])
    XCTAssertEqual(row.title, "No matching actions")
    XCTAssertEqual(row.subtitle, "Edit Radius settings (config.toml) to add custom actions.")
    XCTAssertEqual(row.icon, .systemSymbol(RadiusNativeActionIcons.symbol(for: "app.open-config")))
    _ = value.selectSuggestion(at: 0)
    XCTAssertEqual(value.displayValue, "nothing-matches")
    XCTAssertEqual(value.submitResponse()?.selectedSuggestion?.type, "radius-command")
    XCTAssertEqual(value.submitResponse()?.selectedSuggestion?.id, config.id)
    _ = value.edit(displayValue: "nothing-matches-more")
    XCTAssertEqual(value.displayValue, "nothing-matches-more")
    XCTAssertTrue(value.apply(.init(suggestions: [], actions: [action("tabs.close", "Close Tab")])))
    XCTAssertNil(value.submitResponse(), "A removed config command cannot remain executable")
    var disabled = session([action("app.open-config", "Open config.toml", disabled: "Unavailable")], startInActions: true)
    _ = disabled.edit(displayValue: "nothing-matches")
    _ = disabled.selectSuggestion(at: 0)
    XCTAssertNil(disabled.submitResponse())
  }

  @MainActor
  func testEmptyActionsRowClickAndReturnSubmitTheConfigCommandOnce() throws {
    for click in [true, false] {
      let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 800, height: 600),
        styleMask: [.borderless], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      defer { window.close() }
      let editor = RadiusNativeOmniboxEditorView(frame: .zero)
      editor.commandPalette = true
      window.contentView?.addSubview(editor)
      var responses: [RadiusNativeOmniboxResponse] = []
      XCTAssertTrue(editor.show(request: .init(promptId: "empty-actions",
        anchorRect: .init(x: 40, y: 40, width: 720, height: 456), initialValue: "",
        actions: [action("app.open-config", "Open config.toml")], initialActionsMode: true),
        onInput: { _ in }, onResolve: { responses.append($0) }))
      editor.debugReplaceText("nothing-matches")
      editor.layoutSubtreeIfNeeded()
      let row = try XCTUnwrap(descendants(editor).first {
        $0.accessibilityIdentifier() == "radius.omnibar.suggestion.prompt:command:app.open-config"
      })
      XCTAssertEqual(row.accessibilityLabel(), "No matching actions, Edit Radius settings (config.toml) to add custom actions.")
      if click {
        let point = row.convert(.init(x: row.bounds.midX, y: row.bounds.midY), to: nil)
        let hover = try XCTUnwrap(NSEvent.mouseEvent(with: .mouseMoved, location: point,
          modifierFlags: [], timestamp: 1, windowNumber: window.windowNumber,
          context: nil, eventNumber: 1, clickCount: 0, pressure: 0))
        row.mouseMoved(with: hover)
        XCTAssertEqual(editor.debugTextValue, "nothing-matches")
        let event = try XCTUnwrap(NSEvent.mouseEvent(with: .leftMouseDown, location: point,
          modifierFlags: [], timestamp: 2, windowNumber: window.windowNumber,
          context: nil, eventNumber: 2, clickCount: 1, pressure: 1))
        row.mouseDown(with: event)
        row.mouseDown(with: event)
      } else {
        XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.insertNewline(_:))))
      }
      XCTAssertEqual(responses.count, 1)
      XCTAssertEqual(responses.first?.selectedSuggestion?.id, "prompt:command:app.open-config")
      XCTAssertEqual(responses.first?.selectedSuggestion?.type, "radius-command")
      XCTAssertFalse(editor.isSessionActive)
      XCTAssertFalse(window.isVisible)
    }
  }

  @MainActor
  func testEmptyActionsSettingsExplanationFitsWithoutTruncating() throws {
    for appearance in ["light", "dark"] {
      for width in [640.0, 720.0] {
        let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 800, height: 600),
          styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        defer { window.close() }
        window.appearance = NSAppearance(named: appearance == "dark" ? .darkAqua : .aqua)
        let editor = RadiusNativeOmniboxEditorView(frame: .zero)
        editor.commandPalette = true
        window.contentView?.addSubview(editor)
        XCTAssertTrue(editor.show(request: .init(promptId: "settings-help",
          anchorRect: .init(x: 40, y: 40, width: width, height: 456), initialValue: "",
          appearance: appearance, actions: [action("app.open-config", "Open config.toml")],
          initialActionsMode: true), onInput: { _ in }, onResolve: { _ in }))
        editor.debugReplaceText("monkey")
        editor.layoutSubtreeIfNeeded()
        let label = try XCTUnwrap(descendants(editor).compactMap { $0 as? NSTextField }.first {
          $0.stringValue.hasPrefix("No matching actions")
        })
        XCTAssertEqual(label.stringValue,
          "No matching actions  —  Edit Radius settings (config.toml) to add custom actions.")
        XCTAssertLessThanOrEqual(ceil(label.attributedStringValue.size().width), label.bounds.width,
          "The settings filename and custom-action guidance must both remain visible")
        if width == 720, let directory = ProcessInfo.processInfo.environment["RADIUS_ACTIONS_CONFIG_HELP_IMAGES"] {
          let bitmap = try XCTUnwrap(editor.bitmapImageRepForCachingDisplay(in: editor.bounds))
          editor.cacheDisplay(in: editor.bounds, to: bitmap)
          try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to:
            URL(fileURLWithPath: directory).appendingPathComponent("settings-help-\(appearance).png"),
            options: .withoutOverwriting)
        }
        XCTAssertFalse(window.isVisible)
      }
    }
  }

  func testLateSearchResultsCannotReplaceActionsAndLiveConfigCan() {
    var value = session([action("tabs.close", "Close Tab")], startInActions: true)
    XCTAssertFalse(value.apply(.init(suggestions: [.init(id: "web", title: "Web", url: "https://example.test")], resultSeq: 5, sessionId: "old")))
    XCTAssertTrue(value.isActionsMode)
    XCTAssertEqual(value.suggestions.first?.actionId, "tabs.close")
    XCTAssertTrue(value.apply(.init(suggestions: [], actions: [action("tabs.next", "Next Tab")])))
    XCTAssertEqual(value.suggestions.first?.actionId, "tabs.next")
  }

  func testDisabledActionsCannotExecuteAndEntireCatalogIsBrowsable() {
    var value = session([action("tabs.close", "Close Tab", disabled: "No tab")], startInActions: true)
    _ = value.selectSuggestion(at: 0)
    XCTAssertNil(value.submitResponse())
    let many = (0..<300).map { action("custom.\($0)", "Action \($0)") }
    value = session(many, startInActions: true)
    XCTAssertEqual(value.suggestions.count, 300)
    for _ in 0..<15 { _ = value.moveSelection(by: 1) }
    XCTAssertEqual(value.selectedIndex, 15)
  }
}
