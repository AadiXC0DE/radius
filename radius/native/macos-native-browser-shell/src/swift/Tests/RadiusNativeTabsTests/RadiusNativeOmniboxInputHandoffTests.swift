import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeOmniboxInputHandoffTests: XCTestCase {
  private func descendants(_ view: NSView) -> [NSView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }

  private func withEditor(dark: Bool = false, grouped: Bool = false,
    _ body: (NSWindow, RadiusNativeOmniboxEditorView, () -> [RadiusNativeOmniboxInputEvent],
      () -> [RadiusNativeOmniboxResponse]) throws -> Void) throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 700),
      styleMask: [.titled], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let editor = RadiusNativeOmniboxEditorView(frame: .zero)
    editor.commandPalette = true
    window.contentView?.addSubview(editor)
    var inputs: [RadiusNativeOmniboxInputEvent] = []
    var responses: [RadiusNativeOmniboxResponse] = []
    XCTAssertTrue(editor.show(request: .init(
      promptId: "handoff", anchorRect: .init(x: 80, y: 80, width: 720, height: 456),
      initialValue: "", selectInitialText: false, appearance: dark ? "dark" : "light",
      suggestions: (grouped ? [
        .init(id: "group", title: "New Tab in Group", paletteAction: "new-tab-in-group", type: "radius-action")
      ] : []) + [
        .init(id: "terminal", title: "New Terminal", paletteAction: "new-terminal", type: "radius-action"),
        .init(id: "chat", title: "New Chat", paletteAction: "new-chat", type: "radius-action")
      ]), onInput: { inputs.append($0) }, onResolve: { responses.append($0) }))
    defer { editor.dismissActiveSession(); window.close() }
    try body(window, editor, { inputs }, { responses })
    XCTAssertFalse(window.isVisible, "No window ordering or global input")
  }

  private func row(_ id: String, in editor: NSView) throws -> NSView {
    try XCTUnwrap(descendants(editor).first {
      $0.accessibilityIdentifier() == "radius.omnibar.suggestion.\(id)" && !$0.isHidden
    })
  }

  private func enter(_ row: NSView, in window: NSWindow, at location: NSPoint? = nil) throws {
    let point = location ?? row.convert(CGPoint(x: 30, y: row.bounds.midY), to: nil)
    let event = try XCTUnwrap(NSEvent.enterExitEvent(with: .mouseEntered, location: point,
      modifierFlags: [], timestamp: 1, windowNumber: window.windowNumber, context: nil,
      eventNumber: 1, trackingNumber: 1, userData: nil))
    row.mouseEntered(with: event)
  }

  private func move(_ row: NSView, in window: NSWindow, by delta: CGFloat) throws {
    let point = row.convert(CGPoint(x: 30 + delta, y: row.bounds.midY), to: nil)
    row.mouseMoved(with: try XCTUnwrap(NSEvent.mouseEvent(with: .mouseMoved, location: point,
      modifierFlags: [], timestamp: 2, windowNumber: window.windowNumber, context: nil,
      eventNumber: 2, clickCount: 0, pressure: 0)))
  }

  func testArrowsTakeOverHoverAndIgnoreTrackingReentryUntilThePointerMoves() throws {
    for dark in [false, true] {
      for grouped in [false, true] {
        try withEditor(dark: dark, grouped: grouped) { window, editor, inputs, _ in
          let terminal = try row("terminal", in: editor)
          let chat = try row("chat", in: editor)
          try enter(chat, in: window)
          let chatFrame = chat.frame
          XCTAssertEqual(editor.debugSelectedIndex, grouped ? 2 : 1)
          XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.moveUp(_:))))
          XCTAssertEqual(editor.debugSelectedIndex, grouped ? 1 : 0)
          XCTAssertEqual(chat.layer?.backgroundColor?.alpha, 0, "Old hover must not leave a second highlight")
          XCTAssertEqual(inputs().last?.selectedSuggestion?.id, "terminal")
          let count = inputs().count

          // AppKit can recreate tracking areas on render, modifier or result updates.
          chat.updateTrackingAreas()
          try enter(chat, in: window)
          editor.debugSetCommandHeld(true)
          try enter(chat, in: window)
          XCTAssertEqual(editor.debugSelectedIndex, grouped ? 1 : 0)
          XCTAssertEqual(inputs().count, count, "Stationary hover must not emit another selection")
          XCTAssertEqual(chat.layer?.backgroundColor?.alpha, 0)
          XCTAssertEqual(chat.frame, chatFrame)
          XCTAssertTrue(terminal.isAccessibilitySelected())
          XCTAssertFalse(chat.isAccessibilitySelected())
          XCTAssertTrue(editor.debugTextFieldIsFirstResponder)
          if let directory = ProcessInfo.processInfo.environment["RADIUS_INPUT_HANDOFF_IMAGES"] {
            let bitmap = try XCTUnwrap(editor.bitmapImageRepForCachingDisplay(in: editor.bounds))
            editor.cacheDisplay(in: editor.bounds, to: bitmap)
            try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
            try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to:
              URL(fileURLWithPath: directory).appendingPathComponent("keyboard-\(dark ? "dark" : "light")-\(grouped ? "grouped" : "ungrouped").png"))
          }

          try move(chat, in: window, by: 0)
          XCTAssertEqual(editor.debugSelectedIndex, grouped ? 1 : 0, "Zero motion must not reclaim hover")
          try move(chat, in: window, by: 2)
          XCTAssertEqual(editor.debugSelectedIndex, grouped ? 2 : 1, "Motion within the same row resumes pointer selection")
          XCTAssertEqual(inputs().count, count + 1)
          try move(chat, in: window, by: 3)
          XCTAssertEqual(inputs().count, count + 1, "Moving within the selected row must not spam selection callbacks")
          XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.moveDown(_:))))
          XCTAssertEqual(editor.debugSelectedIndex, 0, "Down wraps from the last hovered row")
          try enter(chat, in: window)
          XCTAssertEqual(editor.debugSelectedIndex, 0)
        }
      }
    }
  }

  func testNativeFieldEditorRoutesArrowKeysAfterHoverWithoutLosingTextFocus() throws {
    try withEditor { window, editor, _, responses in
      let chat = try row("chat", in: editor)
      try enter(chat, in: window)
      let textField = try XCTUnwrap(descendants(editor).first {
        $0.accessibilityIdentifier() == "radius.omnibar.input"
      } as? NSTextField)
      let fieldEditor = try XCTUnwrap(textField.currentEditor() as? NSTextView)
      let arrow = try XCTUnwrap(NSEvent.keyEvent(with: .keyDown, location: .zero,
        modifierFlags: [], timestamp: 4, windowNumber: window.windowNumber, context: nil,
        characters: String(UnicodeScalar(NSUpArrowFunctionKey)!),
        charactersIgnoringModifiers: String(UnicodeScalar(NSUpArrowFunctionKey)!),
        isARepeat: false, keyCode: 126))
      fieldEditor.interpretKeyEvents([arrow])
      XCTAssertEqual(editor.debugSelectedIndex, 0)
      try enter(chat, in: window)
      XCTAssertTrue(window.firstResponder === fieldEditor)
      XCTAssertEqual(editor.debugTextValue, "New Terminal")
      XCTAssertEqual(fieldEditor.selectedRange(), NSRange(location: 0, length: "New Terminal".utf16.count))
      XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.insertNewline(_:))))
      XCTAssertEqual(responses().first?.selectedSuggestion?.id, "terminal")
    }
  }

  func testMarkedTextKeepsArrowKeysWithTheInputMethod() throws {
    try withEditor { window, editor, inputs, _ in
      let chat = try row("chat", in: editor)
      try enter(chat, in: window)
      let textField = try XCTUnwrap(descendants(editor).first {
        $0.accessibilityIdentifier() == "radius.omnibar.input"
      } as? NSTextField)
      let fieldEditor = try XCTUnwrap(textField.currentEditor() as? NSTextView)
      fieldEditor.setMarkedText("あ", selectedRange: NSRange(location: 1, length: 0),
        replacementRange: NSRange(location: NSNotFound, length: 0))
      XCTAssertTrue(fieldEditor.hasMarkedText())
      let count = inputs().count
      XCTAssertFalse(editor.debugPerformCommand(#selector(NSResponder.moveUp(_:))))
      XCTAssertEqual(editor.debugSelectedIndex, 1)
      XCTAssertEqual(inputs().count, count)
      fieldEditor.unmarkText()
    }
  }

  func testReturnUsesKeyboardSelectionWhilePointerRemainsOnAnotherRow() throws {
    try withEditor { window, editor, _, responses in
      let chat = try row("chat", in: editor)
      try enter(chat, in: window)
      XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.moveUp(_:))))
      try enter(chat, in: window)
      editor.debugSubmit(commandHeld: true)
      editor.debugSubmit(commandHeld: true)
      XCTAssertEqual(responses().count, 1)
      XCTAssertEqual(responses().first?.selectedSuggestion?.id, "terminal")
      XCTAssertEqual(responses().first?.commandHeld, true)
    }
  }

  func testClickStillActivatesTheClickedRowAfterKeyboardTakesOver() throws {
    try withEditor { window, editor, _, responses in
      let chat = try row("chat", in: editor)
      try enter(chat, in: window)
      XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.moveUp(_:))))
      let point = chat.convert(CGPoint(x: 30, y: chat.bounds.midY), to: nil)
      chat.mouseDown(with: try XCTUnwrap(NSEvent.mouseEvent(with: .leftMouseDown,
        location: point, modifierFlags: [.command], timestamp: 3,
        windowNumber: window.windowNumber, context: nil, eventNumber: 3, clickCount: 1, pressure: 1)))
      XCTAssertEqual(responses().count, 1)
      XCTAssertEqual(responses().first?.selectedSuggestion?.id, "chat")
      XCTAssertEqual(responses().first?.commandHeld, true)
    }
  }

  func testSearchUpdateAndResizeDoNotHandKeyboardSelectionBackToStationaryPointer() throws {
    try withEditor { window, editor, _, responses in
      editor.debugReplaceText("example")
      let suggestions: [RadiusNativeOmniboxSuggestion] = [
        .init(id: "one", title: "First", url: "https://one.example.test"),
        .init(id: "two", title: "Second", url: "https://two.example.test")
      ]
      XCTAssertTrue(editor.update(.init(suggestions: suggestions, resultSeq: 1, sessionId: "search")))
      let second = try row("two", in: editor)
      // A real pointer move, not a tracking-area reentry after the text edit.
      try move(second, in: window, by: 2)
      XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.moveUp(_:))))
      XCTAssertEqual(editor.debugSelectedIndex, 0)
      XCTAssertTrue(editor.update(.init(suggestions: suggestions, resultSeq: 2, sessionId: "search")))
      XCTAssertTrue(editor.reanchor(anchorRect: .init(x: 100, y: 100, width: 620, height: 456),
        accentColor: "#6d74cc", appearance: "light"))
      try enter(second, in: window)
      XCTAssertEqual(editor.debugSelectedIndex, 0)
      XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.insertNewline(_:))))
      XCTAssertEqual(responses().first?.selectedSuggestion?.id, "one")
    }
  }

  func testNewSessionClearsHoverAndAllowsPointerSelectionAgain() throws {
    try withEditor { window, editor, _, _ in
      let chat = try row("chat", in: editor)
      try enter(chat, in: window)
      XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.moveUp(_:))))
      XCTAssertTrue(editor.hide(promptId: "handoff"))
      XCTAssertTrue(editor.show(request: .init(promptId: "next",
        anchorRect: .init(x: 80, y: 80, width: 720, height: 456), initialValue: "",
        suggestions: [.init(id: "terminal", title: "New Terminal", paletteAction: "new-terminal", type: "radius-action"),
          .init(id: "chat", title: "New Chat", paletteAction: "new-chat", type: "radius-action")]),
        onInput: { _ in }, onResolve: { _ in }))
      XCTAssertEqual(editor.debugSelectedIndex, 0)
      XCTAssertEqual(chat.layer?.backgroundColor?.alpha, 0)
      try enter(chat, in: window)
      XCTAssertEqual(editor.debugSelectedIndex, 1)
      XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.cancelOperation(_:))))
      XCTAssertFalse(editor.isSessionActive)
    }
  }

  private func fieldEditor(in editor: NSView) throws -> NSTextView {
    let field = try XCTUnwrap(descendants(editor).first {
      $0.accessibilityIdentifier() == "radius.omnibar.input"
    } as? NSTextField)
    return try XCTUnwrap(field.currentEditor() as? NSTextView)
  }

  private func searchResults(in editor: RadiusNativeOmniboxEditorView, sequence: Int = 1) throws -> NSView {
    XCTAssertTrue(editor.update(.init(suggestions: [
      .init(id: "first", title: "First result", url: "https://first.example.test"),
      .init(id: "second", title: "Second result", url: "https://second.example.test")
    ], defaultIndex: 0, resultSeq: sequence, sessionId: "typing")))
    editor.layoutSubtreeIfNeeded()
    return try row("second", in: editor)
  }

  func testTypingAfterActionHoverOwnsSelectionAcrossResultUpdates() throws {
    for dark in [false, true] {
      try withEditor(dark: dark) { window, editor, inputs, responses in
        try enter(row("chat", in: editor), in: window)
        let field = try fieldEditor(in: editor)
        field.insertText("m", replacementRange: field.selectedRange())
        let second = try searchResults(in: editor)
        let count = inputs().count
        try enter(second, in: window)
        XCTAssertEqual(editor.debugSelectedIndex, 0)
        XCTAssertEqual(field.string, "m", "A result appearing under a stationary pointer must not replace typing")
        XCTAssertEqual(inputs().count, count)
        field.insertText("on", replacementRange: field.selectedRange())
        _ = try searchResults(in: editor, sequence: 2)
        second.updateTrackingAreas()
        try enter(second, in: window)
        XCTAssertEqual(field.string, "mon")
        XCTAssertEqual(inputs().last?.value, "mon")
        XCTAssertTrue(window.firstResponder === field)
        editor.debugSubmit()
        XCTAssertEqual(responses().first?.selectedSuggestion?.id, "first")
      }
    }
  }

  func testTypingAfterSearchHoverBlocksReentryButAllowsRealPointerMotion() throws {
    try withEditor { window, editor, inputs, _ in
      editor.debugReplaceText("m")
      let second = try searchResults(in: editor)
      try move(second, in: window, by: 2)
      XCTAssertEqual(editor.debugSelectedIndex, 1)
      let field = try fieldEditor(in: editor)
      field.insertText("mo", replacementRange: NSRange(location: 0, length: (field.string as NSString).length))
      _ = try searchResults(in: editor, sequence: 2)
      let count = inputs().count
      try enter(second, in: window)
      try move(second, in: window, by: 2)
      XCTAssertEqual(editor.debugSelectedIndex, 0)
      XCTAssertEqual(field.string, "mo")
      XCTAssertEqual(inputs().count, count)
      XCTAssertEqual(second.layer?.backgroundColor?.alpha, 0)
      try move(second, in: window, by: 4)
      XCTAssertEqual(editor.debugSelectedIndex, 1, "Actual pointer motion must still select a result")
      XCTAssertEqual(inputs().count, count + 1)
    }
  }

  func testPasteAfterHoverOwnsSelectionAcrossResultUpdates() throws {
    try withEditor { window, editor, inputs, _ in
      try enter(row("chat", in: editor), in: window)
      let pasteboard = NSPasteboard.withUniqueName()
      defer { pasteboard.releaseGlobally() }
      pasteboard.setString("pasted query", forType: .string)
      XCTAssertTrue(editor.debugCommitExternalText(from: pasteboard))
      let second = try searchResults(in: editor)
      let count = inputs().count
      try enter(second, in: window)
      XCTAssertEqual(editor.debugSelectedIndex, 0)
      XCTAssertEqual(editor.debugTextValue, "pasted query")
      XCTAssertEqual(inputs().count, count)
    }
  }

  func testDeletionBackToDefaultActionsDoesNotRestoreOldHover() throws {
    try withEditor { window, editor, inputs, _ in
      let chat = try row("chat", in: editor)
      try enter(chat, in: window)
      let field = try fieldEditor(in: editor)
      field.insertText("m", replacementRange: field.selectedRange())
      field.deleteBackward(nil)
      let count = inputs().count
      try enter(chat, in: window)
      XCTAssertEqual(editor.debugTextValue, "")
      XCTAssertEqual(editor.debugSelectedIndex, 0)
      XCTAssertEqual(inputs().count, count)
      XCTAssertEqual(chat.layer?.backgroundColor?.alpha, 0)
    }
  }

  func testCompositionCommitKeepsTypingOwnershipOverStationaryPointer() throws {
    try withEditor { window, editor, inputs, _ in
      try enter(row("chat", in: editor), in: window)
      let field = try fieldEditor(in: editor)
      field.setMarkedText("に", selectedRange: NSRange(location: 1, length: 0),
        replacementRange: NSRange(location: NSNotFound, length: 0))
      XCTAssertTrue(field.hasMarkedText())
      field.insertText("日本", replacementRange: NSRange(location: NSNotFound, length: 0))
      XCTAssertFalse(field.hasMarkedText())
      let second = try searchResults(in: editor)
      let count = inputs().count
      try enter(second, in: window)
      XCTAssertEqual(field.string, "日本")
      XCTAssertEqual(editor.debugSelectedIndex, 0)
      XCTAssertEqual(inputs().count, count)
      XCTAssertTrue(window.firstResponder === field)
    }
  }
}
