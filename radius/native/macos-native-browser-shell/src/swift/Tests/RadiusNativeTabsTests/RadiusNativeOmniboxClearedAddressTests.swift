import AppKit
import XCTest
@testable import RadiusNativeTabs

private func addressRequest(initialValue: String = "https://www.google.com/search?q=what+is+the+meaning+of+life",
  grouped: Bool = false) throws -> RadiusNativeOmniboxShowRequest {
  var actions: [[String: Any]] = [
    ["id": "terminal", "title": "New Terminal", "paletteAction": "new-terminal", "type": "radius-action", "url": ""],
    ["id": "chat", "title": "New Chat", "paletteAction": "new-chat", "type": "radius-action", "url": ""],
  ]
  if grouped {
    actions.insert(["id": "group", "title": "New Tab in Group", "paletteAction": "new-tab-in-group", "type": "radius-action", "url": ""], at: 0)
  }
  // Decode the cross-process shape, including initially invisible defaults.
  return try JSONDecoder().decode(RadiusNativeOmniboxShowRequest.self, from: JSONSerialization.data(withJSONObject: [
    "promptId": "address", "initialValue": initialValue, "selectInitialText": true,
    "targetTabId": 11, "targetCellId": "cell", "sourceNativeLayoutRevision": 3,
    "anchorRect": ["x": 80, "y": 80, "width": 720, "height": 450],
    "suggestions": [], "defaultActions": actions,
  ]))
}

final class RadiusNativeOmniboxClearedAddressTests: XCTestCase {
  func testClearingAPrefilledAddressRestoresDefaultsWithoutWaitingForRenderer() throws {
    for grouped in [false, true] {
      for initial in ["https://www.google.com/search?q=meaning+of+life", "what is the meaning of life"] {
        var session = RadiusNativeOmniboxSession(request: try addressRequest(initialValue: initial, grouped: grouped),
          allowsZeroPrefixResults: true)
        let expected = grouped ? ["group", "terminal", "chat"] : ["terminal", "chat"]
        XCTAssertTrue(session.suggestions.isEmpty, "Address selection must not show empty-bar actions")
        XCTAssertEqual(session.displayValue, initial)
        _ = session.apply(.init(suggestions: [.init(id: "search", title: "Search", url: initial)],
          resultSeq: 1, sessionId: "search"))
        _ = session.edit(displayValue: "", preventInlineAutocomplete: true)
        XCTAssertEqual(session.suggestions.map(\.id), expected)
        XCTAssertEqual(session.selectedIndex, 0)
        XCTAssertEqual(session.inlineCompletionSuffix, "")
        _ = session.apply(.init(suggestions: [.init(id: "late", title: "Late search")],
          selection: .init(line: 7, matchId: "late"), resultSeq: 2, sessionId: "search"))
        XCTAssertEqual(session.suggestions.map(\.id), expected)
        XCTAssertNotNil(session.submitResponse()?.selectedSuggestion)
        _ = session.edit(displayValue: "new query")
        XCTAssertTrue(session.suggestions.isEmpty)
        _ = session.edit(displayValue: "  ", preventInlineAutocomplete: true)
        XCTAssertEqual(session.suggestions.map(\.id), expected)
      }
    }
  }

  func testNativeGeometryRebindingPreservesEmptyBarActions() throws {
    let request = try addressRequest(grouped: true)
    let native = RadiusNativeOmniboxChromeGeometry.nativePresentationRequest(from: request,
      omniboxSurfaceFrame: .init(x: 20, y: 40, width: 300, height: 36), accentColor: "#abcdef", dark: true)
    XCTAssertEqual(native.targetTabId, 11)
    XCTAssertEqual(native.targetCellId, "cell")
    XCTAssertEqual(native.sourceNativeLayoutRevision, 3)
    var session = RadiusNativeOmniboxSession(request: native, allowsZeroPrefixResults: true)
    _ = session.edit(displayValue: "", preventInlineAutocomplete: true)
    XCTAssertEqual(session.suggestions.map(\.id), ["group", "terminal", "chat"])
  }

  func testDefaultActionsAreNotRequiredForLegacyOrSearchOnlyCallers() throws {
    let request = RadiusNativeOmniboxShowRequest(promptId: "search-only",
      anchorRect: .init(x: 0, y: 0, width: 720, height: 450), initialValue: "https://example.test")
    var session = RadiusNativeOmniboxSession(request: request, allowsZeroPrefixResults: true)
    _ = session.edit(displayValue: "", preventInlineAutocomplete: true)
    XCTAssertTrue(session.suggestions.isEmpty)
    XCTAssertNil(session.submitResponse())
  }

  func testExplicitDefaultsOnlyAcceptKnownPaletteActionsAndCanDisableLegacyDefaults() throws {
    let request = try addressRequest()
    let invalid = RadiusNativeOmniboxSuggestion(id: "invalid", title: "Unknown", paletteAction: "unknown", type: "radius-action")
    let search = RadiusNativeOmniboxSuggestion(id: "search", title: "Search", url: "https://example.test")
    for defaults in [[], [invalid, search]] as [[RadiusNativeOmniboxSuggestion]] {
      var session = RadiusNativeOmniboxSession(request: .init(promptId: request.promptId,
        anchorRect: request.anchorRect, initialValue: request.initialValue,
        suggestions: request.defaultActions, defaultActions: defaults))
      _ = session.edit(displayValue: "", preventInlineAutocomplete: true)
      XCTAssertTrue(session.suggestions.isEmpty)
      XCTAssertNil(session.submitResponse())
    }
  }
}

@MainActor
final class RadiusNativeOmniboxClearedAddressEditorTests: XCTestCase {
  private func descendants(_ view: NSView) -> [NSView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }

  func testBackspaceOnSelectedAddressRevealsAndSubmitsNewTabOptions() throws {
    for dark in [false, true] {
      let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 700),
        styleMask: [.titled], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      let editor = RadiusNativeOmniboxEditorView(frame: .zero)
      editor.commandPalette = true
      window.contentView?.addSubview(editor)
      defer { editor.dismissActiveSession(); window.close() }
      var events: [RadiusNativeOmniboxInputEvent] = []
      var responses: [RadiusNativeOmniboxResponse] = []
      let request = try addressRequest()
      XCTAssertTrue(editor.show(request: request, onInput: { events.append($0) }, onResolve: { responses.append($0) }))
      let input = try XCTUnwrap(descendants(editor).first { $0.accessibilityIdentifier() == "radius.omnibar.input" } as? NSTextField)
      let field = try XCTUnwrap(input.currentEditor() as? NSTextView)
      XCTAssertEqual(field.selectedRange(), NSRange(location: 0, length: (request.initialValue as NSString).length))
      XCTAssertEqual(editor.debugSuggestionCount, 0)
      // The real editor command, not debugReplaceText (which acts as a paste).
      XCTAssertFalse(editor.debugPerformCommand(#selector(NSResponder.deleteBackward(_:))))
      field.deleteBackward(nil)
      XCTAssertEqual(events.last?.value, "")
      XCTAssertEqual(field.string, "")
      XCTAssertEqual(editor.debugSuggestionCount, 2)
      XCTAssertEqual(editor.debugFrameHeight, 210)
      XCTAssertTrue(responses.isEmpty, "Clearing text must not open a tab")
      XCTAssertTrue(editor.reanchor(anchorRect: request.anchorRect, accentColor: "#007aff", appearance: dark ? "dark" : "light"))
      XCTAssertTrue(editor.update(.init(appearance: dark ? "dark" : "light",
        suggestions: [.init(id: "late", title: "Late result")], resultSeq: 1, sessionId: "old-query")))
      XCTAssertEqual(editor.debugSuggestionCount, 2)
      field.insertText("hello", replacementRange: field.selectedRange())
      XCTAssertEqual(editor.debugSuggestionCount, 0)
      field.setSelectedRange(NSRange(location: 0, length: 5))
      XCTAssertFalse(editor.debugPerformCommand(#selector(NSResponder.deleteBackward(_:))))
      field.deleteBackward(nil)
      XCTAssertEqual(editor.debugSuggestionCount, 2)
      let rows = descendants(editor).filter {
        !$0.isHidden && $0.accessibilityIdentifier().hasPrefix("radius.omnibar.suggestion.")
      }
      XCTAssertEqual(rows.count, 2)
      XCTAssertTrue(rows[0].accessibilityLabel()?.hasPrefix("New Terminal") == true)
      XCTAssertTrue(rows[1].accessibilityLabel()?.hasPrefix("New Chat") == true)
      if let directory = ProcessInfo.processInfo.environment["RADIUS_PALETTE_TEST_RENDER_DIR"] {
        editor.layoutSubtreeIfNeeded()
        let bitmap = try XCTUnwrap(editor.bitmapImageRepForCachingDisplay(in: editor.bounds))
        editor.cacheDisplay(in: editor.bounds, to: bitmap)
        try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
          .write(to: URL(fileURLWithPath: directory).appendingPathComponent("cleared-address-\(dark ? "dark" : "light").png"))
      }
      XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.moveDown(_:))))
      XCTAssertEqual(editor.debugSelectedIndex, 1)
      editor.debugSubmit(commandHeld: true); editor.debugSubmit(commandHeld: true)
      XCTAssertEqual(responses.count, 1)
      XCTAssertEqual(responses.first?.selectedSuggestion?.id, "chat")
      XCTAssertEqual(responses.first?.commandHeld, true)
      XCTAssertFalse(window.isVisible)
    }
  }
}
