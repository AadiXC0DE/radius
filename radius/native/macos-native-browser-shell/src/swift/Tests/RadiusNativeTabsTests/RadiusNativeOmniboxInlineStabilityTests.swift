import AppKit
import XCTest
@testable import RadiusNativeTabs

private func inlineBatch(_ suffix: String?, changed: Bool = false, sequence: Int = 1,
  fill: String = "what is my ip", id: String = "search") -> RadiusNativeOmniboxUpdateRequest {
  .init(suggestions: [.init(id: id, title: fill, url: "https://search.test/?q=ip",
    fillIntoEdit: fill, inlineAutocompletion: suffix, type: "search-history",
    requestId: "request-\(sequence)", allowedToBeDefaultMatch: true)],
    defaultIndex: 0, defaultMatchChanged: changed, resultSeq: sequence, sessionId: "stream", done: true)
}

final class RadiusNativeOmniboxInlineSessionTests: XCTestCase {
  private func session() -> RadiusNativeOmniboxSession {
    .init(request: .init(promptId: "inline", anchorRect: .init(x: 0, y: 0, width: 720, height: 450),
      initialValue: ""))
  }

  func testSameDefaultRetainsCompletionAcrossBatchesAndMatchingTyping() {
    var model = session()
    _ = model.edit(displayValue: "what")
    XCTAssertTrue(model.apply(inlineBatch(" is my ip", changed: true)))
    XCTAssertEqual(model.inlineCompletionSuffix, " is my ip")
    for (index, typed) in ["what ", "what i", "what is", "what is ", "what is m"].enumerated() {
      _ = model.edit(displayValue: typed)
      let suffix = String("what is my ip".dropFirst(typed.count))
      XCTAssertEqual(model.inlineCompletionSuffix, suffix, "Matching typing must not wait for a reply")
      XCTAssertTrue(model.apply(inlineBatch(nil, sequence: index + 2)))
      XCTAssertEqual(model.inlineCompletionSuffix, suffix, "An unchanged default can omit inline metadata")
      XCTAssertEqual(model.rawValue, typed)
    }
  }

  func testMismatchingAndFullyTypedInputNeverReuseAnOldSuffix() {
    for typed in ["what else", "what is my ip", "", "猫"] {
      var model = session()
      _ = model.edit(displayValue: "what")
      _ = model.apply(inlineBatch(" is my ip", changed: true))
      _ = model.edit(displayValue: typed)
      XCTAssertEqual(model.inlineCompletionSuffix, "", typed)
      XCTAssertNil(model.acceptInlineCompletion())
      XCTAssertEqual(model.rawValue, typed)
    }
  }

  func testChangedDefaultAndEmptyResultsClearCompletion() {
    var model = session()
    _ = model.edit(displayValue: "what")
    _ = model.apply(inlineBatch(" is my ip", changed: true))
    _ = model.apply(inlineBatch(nil, changed: true, sequence: 2, fill: "what", id: "literal"))
    XCTAssertEqual(model.inlineCompletionSuffix, "")
    _ = model.apply(inlineBatch(" is my ip", changed: true, sequence: 3))
    _ = model.apply(.init(suggestions: [], defaultMatchChanged: false, resultSeq: 4,
      sessionId: "stream", done: true))
    XCTAssertEqual(model.inlineCompletionSuffix, "")
  }

  func testDeletingOrPastingCannotBeUndoneByAResultBatch() {
    var model = session()
    _ = model.edit(displayValue: "what")
    _ = model.apply(inlineBatch(" is my ip", changed: true))
    _ = model.edit(displayValue: "what", preventInlineAutocomplete: true)
    _ = model.apply(inlineBatch(" is my ip", changed: true, sequence: 2))
    XCTAssertEqual(model.inlineCompletionSuffix, "")
    XCTAssertTrue(model.preventInlineAutocomplete)
    _ = model.edit(displayValue: "what ")
    _ = model.apply(inlineBatch("is my ip", changed: true, sequence: 3))
    XCTAssertEqual(model.inlineCompletionSuffix, "is my ip")
  }

  func testInlineCompletionBelongsOnlyToTheNativeDefault() {
    var model = session()
    _ = model.edit(displayValue: "what")
    let literal = RadiusNativeOmniboxSuggestion(id: "literal", title: "what", fillIntoEdit: "what")
    _ = model.apply(.init(suggestions: [literal] + inlineBatch(" is my ip").suggestions,
      defaultIndex: 0, defaultMatchChanged: true))
    XCTAssertEqual(model.inlineCompletionSuffix, "", "A lower-ranked suggestion is not the default")
    _ = model.apply(.init(suggestions: [literal] + inlineBatch(" is my ip").suggestions,
      defaultIndex: 1, defaultMatchChanged: true))
    XCTAssertEqual(model.inlineCompletionSuffix, " is my ip")
  }
}

@MainActor
private final class InlineEditorMutationProbe: NSObject {
  let field: NSTextView
  var values: [String] = []
  init(field: NSTextView) {
    self.field = field
    super.init()
    NotificationCenter.default.addObserver(self, selector: #selector(record),
      name: NSTextStorage.didProcessEditingNotification, object: field.textStorage)
  }
  @objc private func record() { values.append(field.string) }
  deinit { NotificationCenter.default.removeObserver(self) }
}

@MainActor
final class RadiusNativeOmniboxInlineEditorTests: XCTestCase {
  private func descendants(_ view: NSView) -> [NSView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }

  private func withEditor(_ body: (RadiusNativeOmniboxEditorView, NSTextField, NSTextView,
    () -> [RadiusNativeOmniboxInputEvent]) throws -> Void) throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 700),
      styleMask: [.titled], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let editor = RadiusNativeOmniboxEditorView(frame: .zero)
    editor.commandPalette = true
    window.contentView?.addSubview(editor)
    var events: [RadiusNativeOmniboxInputEvent] = []
    XCTAssertTrue(editor.show(request: .init(promptId: "inline", anchorRect: .init(x: 80, y: 80, width: 720, height: 450),
      initialValue: "", selectInitialText: false), onInput: { events.append($0) }, onResolve: { _ in }))
    defer { editor.dismissActiveSession(); window.close() }
    let input = try XCTUnwrap(descendants(editor).first { $0.accessibilityIdentifier() == "radius.omnibar.input" } as? NSTextField)
    let field = try XCTUnwrap(input.currentEditor() as? NSTextView)
    try body(editor, input, field, { events })
    XCTAssertFalse(window.isVisible, "No global input or user window required")
  }

  func testRepeatedResultsAndMatchingKeystrokesKeepTheSuffixSelected() throws {
    try withEditor { editor, _, field, events in
      field.insertText("what", replacementRange: field.selectedRange())
      XCTAssertEqual(events().last?.value, "what")
      XCTAssertTrue(editor.update(inlineBatch(" is my ip", changed: true)))
      XCTAssertEqual(field.string, "what is my ip")
      XCTAssertEqual(field.selectedRange(), NSRange(location: 4, length: 9))
      let eventCount = events().count
      for seq in 2...4 {
        XCTAssertTrue(editor.update(inlineBatch(" is my ip", sequence: seq)))
        XCTAssertEqual(field.string, "what is my ip")
        XCTAssertEqual(field.selectedRange(), NSRange(location: 4, length: 9))
      }
      XCTAssertEqual(events().count, eventCount, "Rendering is not a user input")
      for (index, character) in [" ", "i", "s", " ", "m"].enumerated() {
        field.insertText(character, replacementRange: field.selectedRange())
        let typed = String("what is my ip".prefix(5 + index))
        XCTAssertEqual(events().last?.value, typed)
        XCTAssertEqual(field.string, "what is my ip")
        XCTAssertEqual(field.selectedRange(), NSRange(location: 5 + index, length: 8 - index))
        XCTAssertTrue(editor.update(inlineBatch(nil, sequence: 5 + index)))
        XCTAssertEqual(field.string, "what is my ip")
        XCTAssertEqual(field.selectedRange(), NSRange(location: 5 + index, length: 8 - index))
      }
    }
  }

  func testNonmatchingSpaceAndBackspaceRemainLiteral() throws {
    try withEditor { editor, _, field, events in
      field.insertText("what", replacementRange: field.selectedRange())
      XCTAssertTrue(editor.update(inlineBatch(" is my ip", changed: true)))
      field.insertText(" else", replacementRange: field.selectedRange())
      XCTAssertEqual(field.string, "what else")
      XCTAssertEqual(events().last?.value, "what else")
      editor.debugReplaceText("")
      field.insertText("what", replacementRange: field.selectedRange())
      XCTAssertTrue(editor.update(inlineBatch(" is my ip", changed: true, sequence: 2)))
      XCTAssertFalse(editor.debugPerformCommand(#selector(NSResponder.deleteBackward(_:))))
      field.deleteBackward(nil)
      XCTAssertEqual(field.string, "what")
      XCTAssertTrue(editor.update(inlineBatch(" is my ip", changed: true, sequence: 3)))
      XCTAssertEqual(field.string, "what")
      XCTAssertEqual(field.selectedRange(), NSRange(location: 4, length: 0))
    }
  }

  func testSelectionAndCompositionBelongToTheUserDuringStreamingUpdates() throws {
    try withEditor { editor, _, field, _ in
      field.insertText("what", replacementRange: field.selectedRange())
      XCTAssertTrue(editor.update(inlineBatch(" is my ip", changed: true)))
      field.setSelectedRange(NSRange(location: 2, length: 0))
      XCTAssertTrue(editor.update(inlineBatch(" is my ip", sequence: 2)))
      XCTAssertEqual(field.string, "what is my ip")
      XCTAssertEqual(field.selectedRange(), NSRange(location: 2, length: 0))
      field.setMarkedText("あ", selectedRange: NSRange(location: 1, length: 0),
        replacementRange: field.selectedRange())
      let composed = field.string
      XCTAssertTrue(editor.update(inlineBatch(" is my ip", sequence: 3)))
      XCTAssertTrue(field.hasMarkedText())
      XCTAssertEqual(field.string, composed)
      field.unmarkText()
    }
  }

  func testChangedDefaultReplacesTheCompletionAndEmptyResultsRestoreLiteralInput() throws {
    try withEditor { editor, _, field, _ in
      field.insertText("what", replacementRange: field.selectedRange())
      XCTAssertTrue(editor.update(inlineBatch(" is my ip", changed: true)))
      XCTAssertTrue(editor.update(inlineBatch(" is ai", changed: true, sequence: 2,
        fill: "what is ai", id: "ai")))
      XCTAssertEqual(field.string, "what is ai")
      XCTAssertEqual(field.selectedRange(), NSRange(location: 4, length: 6))
      XCTAssertTrue(editor.update(.init(suggestions: [], defaultMatchChanged: true,
        resultSeq: 3, sessionId: "stream", done: true)))
      XCTAssertEqual(field.string, "what")
      XCTAssertEqual(field.selectedRange(), NSRange(location: 4, length: 0))
    }
  }

  func testResultUpdatesNeverWriteAnIntermediateLiteralFrame() throws {
    try withEditor { editor, _, field, _ in
      field.insertText("what", replacementRange: field.selectedRange())
      XCTAssertTrue(editor.update(inlineBatch(" is my ip", changed: true)))
      let probe = InlineEditorMutationProbe(field: field)
      for seq in 2...8 {
        XCTAssertTrue(editor.update(inlineBatch(seq.isMultiple(of: 2) ? nil : " is my ip", sequence: seq)))
      }
      XCTAssertFalse(probe.values.contains("what"), "Streaming batches must never erase and redraw the suffix")
      XCTAssertEqual(field.selectedRange(), NSRange(location: 4, length: 9))
      XCTAssertTrue(editor.update(inlineBatch(" is ai", changed: true, sequence: 9,
        fill: "what is ai", id: "ai")))
      XCTAssertFalse(probe.values.contains("what"), "A changed default should transition directly to the new completion")
      XCTAssertEqual(field.string, "what is ai")
    }
  }

  func testUnicodePrefixUsesUTF16SelectionAndFinalCharacterDoesNotDuplicateTheSuffix() throws {
    try withEditor { editor, _, field, events in
      let prefix = "🦊 café"
      field.insertText(prefix, replacementRange: field.selectedRange())
      XCTAssertTrue(editor.update(inlineBatch(" noir", changed: true, fill: prefix + " noir")))
      let length = (prefix as NSString).length
      XCTAssertEqual(field.selectedRange(), NSRange(location: length, length: 5))
      for (index, character) in [" ", "n", "o", "i", "r"].enumerated() {
        field.insertText(character, replacementRange: field.selectedRange())
        XCTAssertEqual(field.string, prefix + " noir")
        XCTAssertEqual(field.selectedRange(), NSRange(location: length + index + 1, length: 4 - index))
      }
      XCTAssertEqual(events().last?.value, prefix + " noir")
      field.insertText(" ", replacementRange: field.selectedRange())
      XCTAssertEqual(field.string, prefix + " noir ")
      XCTAssertEqual(events().last?.value, prefix + " noir ")
    }
  }
}
