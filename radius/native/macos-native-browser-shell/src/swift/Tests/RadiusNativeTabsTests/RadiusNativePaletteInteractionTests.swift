import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativePaletteInteractionTests: XCTestCase {
  private final class Root: NSView { override var isFlipped: Bool { true } }
  private func fixture(_ body: (RadiusNativeOmniboxEditorView, NSWindow, NSView) throws -> Void) rethrows {
    let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 1000, height: 760),
      styleMask: [.borderless], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    let root = Root(frame: CGRect(x: 0, y: 0, width: 1000, height: 760)); window.contentView = root
    let editor = RadiusNativeOmniboxEditorView(frame: .zero); editor.commandPalette = true
    root.addSubview(editor)
    defer { editor.dismissActiveSession(); window.close() }
    try body(editor, window, root)
    XCTAssertFalse(window.isVisible)
  }
  private func request(_ id: String = "palette", value: String = "") -> RadiusNativeOmniboxShowRequest {
    .init(promptId: id, targetTabId: 1, sourceNativeLayoutRevision: 1,
      anchorRect: .init(RadiusNativeSidebarBrowserGeometry.searchAnchor(in: CGRect(x: 0, y: 0, width: 1000, height: 760))),
      initialValue: value, placeholder: "Search or Enter URL…")
  }
  private func results(sequence: Int = 1) -> RadiusNativeOmniboxUpdateRequest {
    .init(suggestions: (0..<8).map { (i: Int) in .init(id: "row-\(i)", title: "Owned row \(i)",
      url: "https://example.test/\(i)", requestId: "request", nativeLineIndex: i) },
      selection: .init(line: 0, matchId: "row-0"), defaultIndex: 0, resultSeq: sequence, sessionId: "owned")
  }

  func testArrowKeysSelectAndReturnKeepsNativeIdentityExactlyOnce() throws {
    try fixture { editor, _, _ in
      var responses: [RadiusNativeOmniboxResponse] = []
      XCTAssertTrue(editor.show(request: request(), onInput: { _ in }, onResolve: { responses.append($0) }))
      XCTAssertTrue(editor.update(results()))
      XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.moveDown(_:))))
      XCTAssertEqual(editor.debugSelectedIndex, 1)
      XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.moveUp(_:))))
      XCTAssertEqual(editor.debugSelectedIndex, 0)
      editor.debugMoveSelection(by: 7)
      XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.insertNewline(_:))))
      editor.debugSubmit()
      XCTAssertEqual(responses.count, 1)
      XCTAssertEqual(responses.first?.value, "https://example.test/7")
      XCTAssertEqual(responses.first?.selectedSuggestion?.requestId, "request")
      XCTAssertEqual(responses.first?.selectedSuggestion?.nativeLineIndex, 7)
    }
  }

  func testThirtyRepeatedOpenEditEscapeCyclesDoNotLeaveInputOrCallbacksAlive() throws {
    try fixture { editor, _, _ in
      var responses: [RadiusNativeOmniboxResponse] = []
      for index in 0..<30 {
        let id = "cycle-\(index)"
        XCTAssertTrue(editor.show(request: request(id), onInput: { _ in }, onResolve: { responses.append($0) }))
        editor.debugReplaceText("cycle \(index)")
        XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.cancelOperation(_:))))
        XCTAssertFalse(editor.isSessionActive)
        XCTAssertFalse(editor.hide(promptId: id))
        XCTAssertFalse(editor.update(results()))
        XCTAssertEqual(responses.count, index + 1)
        XCTAssertEqual(responses.last?.action, "dismiss")
      }
    }
  }

  func testPromptReplacementRejectsOldDismissAndRestoresCurrentInput() throws {
    try fixture { editor, _, _ in
      var first: [RadiusNativeOmniboxResponse] = [], second: [RadiusNativeOmniboxResponse] = []
      XCTAssertTrue(editor.show(request: request("first"), onInput: { _ in }, onResolve: { first.append($0) }))
      editor.debugReplaceText("discarded")
      XCTAssertTrue(editor.show(request: request("second", value: "current"), onInput: { _ in }, onResolve: { second.append($0) }))
      XCTAssertEqual(first.count, 1)
      XCTAssertFalse(editor.hide(promptId: "first"))
      XCTAssertEqual(editor.debugTextValue, "current")
      XCTAssertTrue(editor.hide(promptId: "second"))
      XCTAssertEqual(second.count, 1)
    }
  }

  func testPalettePasteUndoRedoUsesOnlyOwnedPasteboard() throws {
    try fixture { editor, _, _ in
      XCTAssertTrue(editor.show(request: request(value: "before"), onInput: { _ in }, onResolve: { _ in }))
      let pasteboard = NSPasteboard.withUniqueName()
      defer { pasteboard.releaseGlobally() }
      pasteboard.setString("  https://example.test/a\n\tb  ", forType: .string)
      XCTAssertTrue(editor.debugCommitExternalText(from: pasteboard))
      XCTAssertEqual(editor.debugTextValue, "https://example.test/a b")
      editor.debugUndo(); XCTAssertEqual(editor.debugTextValue, "before")
      editor.debugRedo(); XCTAssertEqual(editor.debugTextValue, "https://example.test/a b")
    }
  }

  func testMarkedTextOwnsReturnEscapeAndArrowKeys() throws {
    try fixture { editor, window, _ in
      var responses: [RadiusNativeOmniboxResponse] = []
      XCTAssertTrue(editor.show(request: request(), onInput: { _ in }, onResolve: { responses.append($0) }))
      let fieldEditor = try XCTUnwrap(window.firstResponder as? NSTextView)
      fieldEditor.setMarkedText("に", selectedRange: NSRange(location: 1, length: 0), replacementRange: NSRange(location: NSNotFound, length: 0))
      XCTAssertTrue(fieldEditor.hasMarkedText())
      for selector in [#selector(NSResponder.insertNewline(_:)), #selector(NSResponder.cancelOperation(_:)), #selector(NSResponder.moveDown(_:)), #selector(NSResponder.moveUp(_:)), #selector(NSResponder.insertTab(_:))] {
        XCTAssertFalse(editor.debugPerformCommand(selector))
      }
      XCTAssertTrue(responses.isEmpty)
      fieldEditor.unmarkText()
      XCTAssertTrue(editor.hide(promptId: "palette"))
    }
  }

  func testResizeKeepsInputSelectionAndRowsBoundedAcrossSmallAndLargeWindows() throws {
    try fixture { editor, _, root in
      XCTAssertTrue(editor.show(request: request(value: "typed"), onInput: { _ in }, onResolve: { _ in }))
      XCTAssertTrue(editor.update(results()))
      editor.debugMoveSelection(by: 7)
      for size in [CGSize(width: 640, height: 360), CGSize(width: 1800, height: 1100), CGSize(width: 800, height: 500)] {
        root.frame.size = size
        let anchor = RadiusNativeSidebarBrowserGeometry.searchAnchor(in: root.bounds)
        XCTAssertTrue(editor.reanchor(anchorRect: .init(anchor), accentColor: "#7DAFEF", appearance: "dark"))
        root.layoutSubtreeIfNeeded()
        let diagnostics = editor.debugDiagnostics()
        XCTAssertTrue(root.bounds.contains(diagnostics.editorFrame.cgRect))
        XCTAssertEqual(diagnostics.editorFrame.x + diagnostics.editorFrame.width / 2, size.width / 2)
        XCTAssertEqual(diagnostics.selectedIndex, 7)
        XCTAssertEqual(diagnostics.suggestionCount, 8)
      }
    }
  }
}
