import AppKit
import XCTest

@testable import RadiusNativeTabs

private let paletteRows: [RadiusNativeOmniboxSuggestion] = [
  .init(id: "group", title: "New Chat in Group", paletteAction: "new-chat-in-group", type: "radius-action", affordance: "Hold ⌘ to split"),
  .init(id: "terminal", title: "New Terminal", paletteAction: "new-terminal", type: "radius-action", affordance: "Hold ⌘ to split"),
  .init(id: "chat", title: "New Chat", paletteAction: "new-chat", type: "radius-action", affordance: "Hold ⌘ to split"),
]

private func paletteRequest() -> RadiusNativeOmniboxShowRequest {
  .init(
    promptId: "actions", anchorRect: .init(x: 80, y: 80, width: 720, height: 456),
    initialValue: "", selectInitialText: false, suggestions: paletteRows
  )
}

final class RadiusNativeOmniboxDefaultActionsTests: XCTestCase {
  func testSuggestedSitesFollowActionsAndRemainSelectableWithoutTyping() throws {
    var session = RadiusNativeOmniboxSession(request: paletteRequest(), allowsZeroPrefixResults: true)
    let site = RadiusNativeOmniboxSuggestion(id: "site", title: "Example", url: "https://example.test", type: "history-url")
    _ = session.apply(.init(suggestions: paletteRows + [site]))
    XCTAssertEqual(session.suggestions, paletteRows + [site])
    _ = session.selectSuggestion(at: paletteRows.count)
    XCTAssertEqual(session.submitResponse()?.selectedSuggestion?.id, site.id)
    _ = session.edit(displayValue: "typed")
    XCTAssertTrue(session.suggestions.isEmpty)
    _ = session.edit(displayValue: "")
    XCTAssertEqual(session.suggestions, paletteRows)
  }

  func testActionsAppearOnFirstFrameWithoutAQueryOrResultRoundTrip() {
    let session = RadiusNativeOmniboxSession(request: paletteRequest(), allowsZeroPrefixResults: true)
    XCTAssertEqual(session.suggestions, paletteRows)
    XCTAssertEqual(session.selectedIndex, 0)
    XCTAssertTrue(session.selectionHighlightVisible)
    XCTAssertEqual(session.displayValue, "")
    XCTAssertFalse(session.hasUserEditedInput)
    XCTAssertEqual(session.submitResponse()?.selectedSuggestion?.id, "group")
  }

  func testArrowSelectionKeepsTheEditorBlankAndCommandOnlyAppliesToActions() throws {
    var session = RadiusNativeOmniboxSession(request: paletteRequest())
    let event = session.moveSelection(by: 1)
    XCTAssertEqual(event?.selectedSuggestion?.id, "terminal")
    XCTAssertEqual(event?.value, "")
    XCTAssertEqual(session.displayValue, "")
    XCTAssertEqual(session.userTypedRawValue, "")
    let response = try XCTUnwrap(session.submitResponse(commandHeld: true))
    XCTAssertEqual(response.value, "")
    XCTAssertEqual(response.commandHeld, true)
    XCTAssertNil(session.submitResponse()?.commandHeld)
    let decoded = try JSONDecoder().decode(
      RadiusNativeOmniboxResponse.self, from: JSONEncoder().encode(response))
    XCTAssertEqual(decoded, response)
    _ = session.edit(displayValue: "https://example.test")
    XCTAssertNil(session.submitResponse(commandHeld: true)?.commandHeld)
  }

  func testTypingClearsActionsSynchronouslyAndDeletingRestoresThem() {
    var session = RadiusNativeOmniboxSession(request: paletteRequest(), allowsZeroPrefixResults: true)
    _ = session.edit(displayValue: "ra")
    XCTAssertTrue(session.suggestions.isEmpty)
    _ = session.apply(.init(suggestions: paletteRows))
    XCTAssertTrue(session.suggestions.isEmpty)
    _ = session.apply(.init(
      suggestions: [.init(id: "search", title: "Search", url: "https://example.test")],
      resultSeq: 1, sessionId: "search"))
    XCTAssertEqual(session.suggestions.map(\.id), ["search"])
    _ = session.edit(displayValue: "")
    XCTAssertEqual(session.suggestions, paletteRows)
    XCTAssertEqual(session.selectedIndex, 0)
    // A delayed zero-prefix or prior-query result cannot replace the actions.
    _ = session.apply(.init(
      suggestions: [.init(id: "late", title: "Late result")],
      resultSeq: 2, sessionId: "search"))
    XCTAssertEqual(session.suggestions, paletteRows)
    XCTAssertEqual(session.submitResponse()?.selectedSuggestion?.id, "group")
  }

  func testOnlyKnownProductActionsCanPopulateTheInitialBlankMenu() {
    var request = paletteRequest()
    request = .init(
      promptId: request.promptId, anchorRect: request.anchorRect, initialValue: "",
      suggestions: [.init(id: "bad", title: "Bad", paletteAction: "unknown", type: "radius-action"),
                    .init(id: "url", title: "History", url: "https://example.test")])
    let session = RadiusNativeOmniboxSession(request: request, allowsZeroPrefixResults: true)
    XCTAssertTrue(session.suggestions.isEmpty)
    XCTAssertNil(session.submitResponse())
  }

  func testNativeIconsAndModifierHints() throws {
    let symbols = ["bubble.left", "terminal", "bubble.left"]
    for (row, symbol) in zip(paletteRows, symbols) {
      let normal = RadiusNativeOmniboxRowPresentation(suggestion: row)
      if row.paletteAction == "new-terminal" {
        XCTAssertEqual(normal.icon, .terminal)
      } else {
        XCTAssertEqual(normal.icon, .systemSymbol(symbol))
        XCTAssertNotNil(NSImage(systemSymbolName: symbol, accessibilityDescription: nil))
      }
      let held = RadiusNativeOmniboxRowPresentation(suggestion: row, commandHeld: true)
      XCTAssertEqual(held.affordance, "Split right")
      XCTAssertEqual(normal.affordance, "Hold ⌘ to split")
    }
  }

  func testEveryNewTabActionHasAModifierHintButBlankPickersAndContactDoNot() {
    for action in ["new-chat-in-group", "new-terminal-in-group", "new-chat", "new-terminal", "new-tab-in-group"] {
      let row = RadiusNativeOmniboxSuggestion(id: action, title: action, paletteAction: action,
        type: "radius-action", affordance: "Hold ⌘ to split")
      XCTAssertEqual(RadiusNativeOmniboxRowPresentation(suggestion: row).affordance, "Hold ⌘ to split")
      XCTAssertEqual(RadiusNativeOmniboxRowPresentation(suggestion: row, commandHeld: true).affordance, "Split right")
      let blank = RadiusNativeOmniboxSuggestion(id: action, title: action, paletteAction: action, type: "radius-action")
      XCTAssertEqual(RadiusNativeOmniboxRowPresentation(suggestion: blank, commandHeld: true).affordance, "")
    }
    let contact = RadiusNativeOmniboxSuggestion(id: "contact", title: "Contact the team", paletteAction: "contact-team", type: "radius-action")
    XCTAssertEqual(RadiusNativeOmniboxRowPresentation(suggestion: contact, commandHeld: true).affordance, "")
  }
}

@MainActor
final class RadiusNativeOmniboxDefaultActionsEditorTests: XCTestCase {
  func testWindowHitTestingReachesEachDefaultAction() throws {
    for index in 0..<3 {
      let window = NSWindow(
        contentRect: CGRect(x: 0, y: 0, width: 1000, height: 700),
        styleMask: [.titled], backing: .buffered, defer: false)
      let content = try XCTUnwrap(window.contentView)
      let editor = RadiusNativeOmniboxEditorView(frame: .zero)
      editor.commandPalette = true
      content.addSubview(editor)
      var responses: [RadiusNativeOmniboxResponse] = []
      XCTAssertTrue(editor.show(
        request: paletteRequest(), onInput: { _ in }, onResolve: { responses.append($0) }))
      defer { editor.dismissActiveSession() }
      content.layoutSubtreeIfNeeded()
      func descendants(_ view: NSView) -> [NSView] {
        view.subviews.flatMap { [$0] + descendants($0) }
      }
      let rows = descendants(editor).filter {
        !$0.isHidden && $0.accessibilityIdentifier().hasPrefix("radius.omnibar.suggestion.")
      }
      let row = try XCTUnwrap(rows.indices.contains(index) ? rows[index] : nil)
      let point = row.convert(NSPoint(x: row.bounds.midX, y: row.bounds.midY), to: nil)
      let hit = content.hitTest(content.convert(point, from: nil))
      XCTAssertTrue(hit === row, "Window hit testing must reach action \(index), got \(String(describing: hit))")
      let event = try XCTUnwrap(NSEvent.mouseEvent(
        with: .leftMouseDown, location: point, modifierFlags: [],
        timestamp: 1, windowNumber: window.windowNumber, context: nil,
        eventNumber: 1, clickCount: 1, pressure: 1))
      hit?.mouseDown(with: event)
      XCTAssertEqual(responses.count, 1)
      XCTAssertEqual(responses.first?.selectedSuggestion?.id, paletteRows[index].id)
      XCTAssertFalse(window.isVisible)
    }
  }

  func testUnshownNativeEditorSelectsAndSubmitsAnEmptyActionExactlyOnce() throws {
    // No ordering, activation, global input, or clipboard access.
    let window = NSWindow(
      contentRect: CGRect(x: 0, y: 0, width: 1000, height: 700),
      styleMask: [.titled], backing: .buffered, defer: false)
    let editor = RadiusNativeOmniboxEditorView(frame: .zero)
    editor.commandPalette = true
    window.contentView?.addSubview(editor)
    var responses: [RadiusNativeOmniboxResponse] = []
    XCTAssertTrue(editor.show(
      request: paletteRequest(), onInput: { _ in }, onResolve: { responses.append($0) }))
    XCTAssertEqual(editor.debugSuggestionCount, 3)
    XCTAssertEqual(editor.debugFrameHeight, 248)
    editor.debugReplaceText("x")
    XCTAssertEqual(editor.debugSuggestionCount, 0)
    XCTAssertEqual(editor.debugFrameHeight, 110)
    editor.debugReplaceText("")
    XCTAssertEqual(editor.debugFrameHeight, 248)
    if let directory = ProcessInfo.processInfo.environment["RADIUS_PALETTE_TEST_RENDER_DIR"] {
      editor.layoutSubtreeIfNeeded()
      let bitmap = try XCTUnwrap(editor.bitmapImageRepForCachingDisplay(in: editor.bounds))
      editor.cacheDisplay(in: editor.bounds, to: bitmap)
      let png = try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
      try png.write(to: URL(fileURLWithPath: directory).appendingPathComponent("palette-default-actions.png"))
    }
    XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.moveDown(_:))))
    XCTAssertEqual(editor.debugSelectedIndex, 1)
    editor.debugSubmit(commandHeld: true)
    editor.debugSubmit(commandHeld: true)
    XCTAssertEqual(responses.count, 1)
    XCTAssertEqual(responses.first?.selectedSuggestion?.id, "terminal")
    XCTAssertEqual(responses.first?.commandHeld, true)
    XCTAssertFalse(editor.isSessionActive)
    XCTAssertFalse(window.isVisible)
  }

  func testPointerAndAccessibilityActivationCarrySplitIntentWithoutGlobalInput() throws {
    for useAccessibility in [false, true] {
      let window = NSWindow(
        contentRect: CGRect(x: 0, y: 0, width: 1000, height: 700),
        styleMask: [.titled], backing: .buffered, defer: false)
      let editor = RadiusNativeOmniboxEditorView(frame: .zero)
      editor.commandPalette = true
      window.contentView?.addSubview(editor)
      var responses: [RadiusNativeOmniboxResponse] = []
      XCTAssertTrue(editor.show(
        request: paletteRequest(), onInput: { _ in }, onResolve: { responses.append($0) }))
      func descendants(_ view: NSView) -> [NSView] {
        view.subviews.flatMap { [$0] + descendants($0) }
      }
      let row = try XCTUnwrap(descendants(editor).first {
        $0.accessibilityIdentifier().hasPrefix("radius.omnibar.suggestion.") &&
        $0.accessibilityLabel()?.hasPrefix("New Terminal") == true
      })
      XCTAssertEqual(row.accessibilityHelp(), "Action 2 of 3")
      if useAccessibility {
        let action = try XCTUnwrap(row.accessibilityCustomActions()?.first { $0.name == "Open in Split" })
        XCTAssertEqual(action.handler?(), true)
      } else {
        let event = try XCTUnwrap(NSEvent.mouseEvent(
          with: .leftMouseDown, location: .zero, modifierFlags: [.command],
          timestamp: 1, windowNumber: window.windowNumber, context: nil,
          eventNumber: 1, clickCount: 1, pressure: 1))
        row.mouseDown(with: event)
      }
      XCTAssertEqual(responses.count, 1)
      XCTAssertEqual(responses.first?.selectedSuggestion?.id, "terminal")
      XCTAssertEqual(responses.first?.commandHeld, true)
      XCTAssertFalse(window.isVisible)
    }
  }
}
