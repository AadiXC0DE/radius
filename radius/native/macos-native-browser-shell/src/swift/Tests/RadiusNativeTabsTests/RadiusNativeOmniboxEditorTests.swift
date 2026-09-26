import AppKit
import XCTest

@testable import RadiusNativeTabs

private final class RadiusNativeOmniboxTestRootView: NSView {
  override var isFlipped: Bool { true }
}

@MainActor
final class RadiusNativeOmniboxEditorTests: XCTestCase {
  func testEditorOwnsFocusStreamsInputAndResolvesSelectedSuggestion() throws {
    let window = NSWindow(
      contentRect: CGRect(x: 0, y: 0, width: 900, height: 700),
      styleMask: [.titled],
      backing: .buffered,
      defer: false
    )
    let root = RadiusNativeOmniboxTestRootView(frame: window.contentView?.bounds ?? .zero)
    root.wantsLayer = true
    window.contentView?.addSubview(root)
    let editor = RadiusNativeOmniboxEditorView(frame: .zero)
    root.addSubview(editor)

    var inputs: [RadiusNativeOmniboxInputEvent] = []
    var responses: [RadiusNativeOmniboxResponse] = []
    XCTAssertTrue(
      editor.show(
        request: .init(
          promptId: "prompt",
          anchorRect: .init(x: 120, y: 8, width: 620, height: 456),
          initialValue: "",
          placeholder: "Search or enter URL",
          appearance: "dark"
        ),
        onInput: { inputs.append($0) },
        onResolve: { responses.append($0) }
      ))
    XCTAssertTrue(editor.isSessionActive)
    XCTAssertTrue(editor.debugTextFieldIsFirstResponder)
    let initialDiagnostics = editor.debugDiagnostics()
    XCTAssertEqual(initialDiagnostics.editorFrame, .init(x: 120, y: 8, width: 620, height: 99))
    XCTAssertEqual(initialDiagnostics.textFieldFrame.x, 166)
    XCTAssertEqual(initialDiagnostics.textFieldFrame.y, 28)
    XCTAssertEqual(initialDiagnostics.paintFrame, .init(x: 96, y: 8, width: 668, height: 163))
    XCTAssertEqual(initialDiagnostics.textFieldFrame.height, 26)

    editor.debugReplaceText("rad")
    XCTAssertEqual(inputs.last?.value, "rad")
    XCTAssertEqual(inputs.last?.preventInlineAutocomplete, true)
    let compactHeight = editor.debugFrameHeight

    XCTAssertTrue(
      editor.update(
        .init(
          suggestions: [
            .init(
              id: "radius",
              title: "Radius",
              url: "https://radius.test",
              fillIntoEdit: "radius.test",
              requestId: "request",
              nativeLineIndex: 3
            ),
            .init(id: "radio", title: "Radio", url: "https://radio.test"),
          ],
          selection: .init(line: 0, matchId: "radius"),
          defaultIndex: 0,
          resultSeq: 1,
          sessionId: "session"
        )))
    XCTAssertEqual(editor.debugSuggestionCount, 2)
    XCTAssertEqual(editor.debugSelectedIndex, 0)
    XCTAssertGreaterThan(editor.debugFrameHeight, compactHeight)

    editor.debugMoveSelection(by: 1)
    XCTAssertEqual(editor.debugSelectedIndex, 1)
    XCTAssertEqual(inputs.last?.type, "selection")
    XCTAssertEqual(inputs.last?.selectedSuggestion?.id, "radio")

    editor.debugSubmit()
    XCTAssertFalse(editor.isSessionActive)
    XCTAssertEqual(responses.last?.action, "submit")
    XCTAssertEqual(responses.last?.value, "https://radio.test")
    XCTAssertEqual(responses.last?.selectedSuggestion?.id, "radio")
  }

  func testEscapeEquivalentDismissesOnlyTheCurrentPrompt() {
    let window = NSWindow(
      contentRect: CGRect(x: 0, y: 0, width: 800, height: 600),
      styleMask: [.titled],
      backing: .buffered,
      defer: false
    )
    let editor = RadiusNativeOmniboxEditorView(frame: .zero)
    window.contentView?.addSubview(editor)
    var responses: [RadiusNativeOmniboxResponse] = []
    XCTAssertTrue(
      editor.show(
        request: .init(
          promptId: "prompt",
          anchorRect: .init(x: 100, y: 8, width: 600, height: 456),
          initialValue: "https://radius.test"
        ),
        onInput: { _ in },
        onResolve: { responses.append($0) }
      ))
    XCTAssertFalse(editor.hide(promptId: "stale"))
    XCTAssertTrue(editor.isSessionActive)
    XCTAssertTrue(editor.hide(promptId: "prompt"))
    XCTAssertEqual(responses, [.init(action: "dismiss", value: nil)])
  }

  func testReanchorPreservesPromptIdentityAndEditedValue() {
    let window = NSWindow(
      contentRect: CGRect(x: 0, y: 0, width: 1_200, height: 800),
      styleMask: [.titled],
      backing: .buffered,
      defer: false
    )
    let editor = RadiusNativeOmniboxEditorView(frame: .zero)
    window.contentView?.addSubview(editor)
    XCTAssertTrue(
      editor.show(
        request: .init(
          promptId: "reanchor",
          targetTabId: 9,
          targetCellId: "cell-9",
          sourceNativeLayoutRevision: 21,
          anchorRect: .init(x: 100, y: 8, width: 600, height: 456),
          initialValue: "https://before.test"
        ),
        onInput: { _ in },
        onResolve: { _ in }
      ))
    editor.debugReplaceText("https://edited.test")

    XCTAssertTrue(
      editor.reanchor(
        anchorRect: .init(x: 260, y: 12, width: 520, height: 456),
        accentColor: "#6750a4",
        appearance: "dark"
      ))

    XCTAssertEqual(editor.activePromptId, "reanchor")
    XCTAssertEqual(editor.activeTargetTabId, 9)
    XCTAssertEqual(editor.activeTargetCellId, "cell-9")
    XCTAssertEqual(editor.activeSourceNativeLayoutRevision, 21)
    XCTAssertEqual(editor.debugTextValue, "https://edited.test")
    XCTAssertEqual(
      editor.debugDiagnostics().editorFrame,
      .init(x: 260, y: 12, width: 520, height: 99)
    )
  }

  func testExternalPasteIsNormalizedAsAFullValueEdit() {
    let window = NSWindow(
      contentRect: CGRect(x: 0, y: 0, width: 800, height: 600),
      styleMask: [.titled],
      backing: .buffered,
      defer: false
    )
    let editor = RadiusNativeOmniboxEditorView(frame: .zero)
    window.contentView?.addSubview(editor)
    var inputs: [RadiusNativeOmniboxInputEvent] = []
    XCTAssertTrue(
      editor.show(
        request: .init(
          promptId: "paste",
          anchorRect: .init(x: 100, y: 8, width: 600, height: 456),
          initialValue: "old value"
        ),
        onInput: { inputs.append($0) },
        onResolve: { _ in }
      ))

    let pasteboard = NSPasteboard.withUniqueName()
    pasteboard.declareTypes([.string], owner: nil)
    pasteboard.setString("  https://radius.test/a\n\tb  ", forType: .string)
    XCTAssertTrue(editor.debugCommitExternalText(from: pasteboard))
    XCTAssertEqual(editor.debugTextValue, "https://radius.test/a b")
    XCTAssertEqual(inputs.last?.value, "https://radius.test/a b")
    XCTAssertEqual(inputs.last?.preventInlineAutocomplete, true)

    editor.debugUndo()
    XCTAssertEqual(editor.debugTextValue, "old value")
    XCTAssertEqual(inputs.last?.value, "old value")
    XCTAssertEqual(inputs.last?.preventInlineAutocomplete, true)

    editor.debugRedo()
    XCTAssertEqual(editor.debugTextValue, "https://radius.test/a b")
    XCTAssertEqual(inputs.last?.value, "https://radius.test/a b")
    XCTAssertEqual(inputs.last?.preventInlineAutocomplete, true)
  }

  func testBackspaceClearsAnEmptyKeywordScopeBeforeEditing() {
    let window = NSWindow(
      contentRect: CGRect(x: 0, y: 0, width: 800, height: 600),
      styleMask: [.titled],
      backing: .buffered,
      defer: false
    )
    let editor = RadiusNativeOmniboxEditorView(frame: .zero)
    window.contentView?.addSubview(editor)
    var inputs: [RadiusNativeOmniboxInputEvent] = []
    XCTAssertTrue(
      editor.show(
        request: .init(
          promptId: "scope",
          anchorRect: .init(x: 100, y: 8, width: 600, height: 456),
          initialValue: "tabs ",
          scope: .init(keyword: "tabs", label: "Tabs", placeholder: "Search tabs")
        ),
        onInput: { inputs.append($0) },
        onResolve: { _ in }
      ))

    XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.deleteBackward(_:))))
    XCTAssertEqual(editor.debugTextValue, "")
    XCTAssertEqual(inputs.last?.value, "")
    XCTAssertEqual(inputs.last?.preventInlineAutocomplete, true)
  }
}
