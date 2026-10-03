import AppKit
import XCTest

@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeOmniboxInitialURLSelectionTests: XCTestCase {
  private func descendants(_ view: NSView) -> [NSView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }

  func testDocumentURLIsFullySelectedAndTypingReplacesItWithoutChangingPage() throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 700),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let editor = RadiusNativeOmniboxEditorView(frame: .zero)
    editor.commandPalette = true
    window.contentView?.addSubview(editor)
    var inputs: [RadiusNativeOmniboxInputEvent] = []
    var responses: [RadiusNativeOmniboxResponse] = []
    let url = "https://example.test/café?q=a%20b&next=%2F#🌍"
    XCTAssertTrue(editor.show(request: .init(promptId: "selected-url",
      anchorRect: .init(x: 100, y: 80, width: 720, height: 456),
      initialValue: url, selectInitialText: true),
      onInput: { inputs.append($0) }, onResolve: { responses.append($0) }))
    defer { editor.dismissActiveSession() }
    let textField = try XCTUnwrap(descendants(editor).first {
      $0.accessibilityIdentifier() == "radius.omnibar.input"
    } as? NSTextField)
    let fieldEditor = try XCTUnwrap(textField.currentEditor() as? NSTextView)
    XCTAssertTrue(window.firstResponder === fieldEditor)
    XCTAssertEqual(editor.debugTextValue, url)
    XCTAssertEqual(fieldEditor.selectedRange(), NSRange(location: 0, length: (url as NSString).length))
    XCTAssertTrue(inputs.isEmpty, "Presenting the URL is not a typed edit")
    XCTAssertTrue(responses.isEmpty, "Opening the selector must not submit or navigate")

    XCTAssertTrue(editor.update(.init(suggestions: [
      .init(id: "current", title: "Current page", url: url, fillIntoEdit: url),
    ], resultSeq: 1, sessionId: "url-results")))
    XCTAssertEqual(fieldEditor.selectedRange(), NSRange(location: 0, length: (url as NSString).length),
      "Suggestion arrival must preserve select-all")
    fieldEditor.insertText("replacement", replacementRange: NSRange(location: NSNotFound, length: 0))
    XCTAssertEqual(fieldEditor.string, "replacement")
    XCTAssertEqual(editor.debugTextValue, "replacement")
    XCTAssertEqual(inputs.last?.value, "replacement")
    XCTAssertTrue(responses.isEmpty)
    XCTAssertTrue(editor.hide(promptId: "selected-url"))
    XCTAssertEqual(responses.last?.action, "dismiss")
    XCTAssertFalse(window.isVisible, "This test must not show a window or touch the user's pointer")
  }
}
