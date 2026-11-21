import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeOmniboxFocusOwnershipTests: XCTestCase {
  private final class PageView: NSView {
    override var acceptsFirstResponder: Bool { true }
  }

  func testSubmittedPageCannotStealFocusFromReopenedPalette() throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 700),
      styleMask: [.titled], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let page = PageView(frame: .init(x: 0, y: 0, width: 1000, height: 700))
    let palette = RadiusNativeOmniboxEditorView(frame: .zero)
    palette.commandPalette = true
    window.contentView?.addSubview(page)
    window.contentView?.addSubview(palette)
    defer { palette.dismissActiveSession(); window.close() }
    var responses: [RadiusNativeOmniboxResponse] = []

    for iteration in 0..<5 {
      XCTAssertTrue(palette.show(request: .init(promptId: "search-\(iteration)",
        anchorRect: .init(x: 80, y: 80, width: 720, height: 456),
        initialValue: "first search", selectInitialText: false),
        onInput: { _ in }, onResolve: { responses.append($0) }))
      XCTAssertTrue(palette.debugPerformCommand(#selector(NSResponder.insertNewline(_:))))
      XCTAssertFalse(palette.isSessionActive)
      XCTAssertTrue(window.makeFirstResponder(page), "Submitted navigation may own focus")

      XCTAssertTrue(palette.show(request: .init(promptId: "next-\(iteration)",
        anchorRect: .init(x: 80, y: 80, width: 720, height: 456),
        initialValue: "", selectInitialText: false),
        onInput: { _ in }, onResolve: { responses.append($0) }))
      let fieldEditor = try XCTUnwrap(window.firstResponder as? NSTextView)
      fieldEditor.insertText("second", replacementRange: .init(location: NSNotFound, length: 0))
      let selection = fieldEditor.selectedRange()

      // The previous navigation attaches/focuses its render widget after Cmd+T.
      XCTAssertFalse(window.makeFirstResponder(page), "An active palette owns keyboard input")
      XCTAssertTrue(window.firstResponder === fieldEditor)
      XCTAssertEqual(fieldEditor.selectedRange(), selection)
      fieldEditor.insertText(" search", replacementRange: .init(location: NSNotFound, length: 0))
      XCTAssertEqual(palette.debugTextValue, "second search", "Typing needs no recovery click")
      XCTAssertTrue(palette.debugPerformCommand(#selector(NSResponder.cancelOperation(_:))))
      XCTAssertTrue(window.makeFirstResponder(page), "Dismissal releases ownership immediately")
    }
    XCTAssertEqual(responses.count, 10)
    XCTAssertFalse(window.isVisible, "Use only a hidden test window and process-local input")
  }

  func testCompositionKeepsFocusAndExplicitTeardownReleasesIt() throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 700),
      styleMask: [.titled], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let page = PageView(frame: .zero)
    let palette = RadiusNativeOmniboxEditorView(frame: .zero)
    window.contentView?.addSubview(page)
    window.contentView?.addSubview(palette)
    defer { palette.dismissActiveSession(); window.close() }

    for commandPalette in [false, true] {
      palette.commandPalette = commandPalette
      XCTAssertTrue(palette.show(request: .init(promptId: "composition-\(commandPalette)",
        anchorRect: .init(x: 80, y: 80, width: 720, height: 456),
        initialValue: "", selectInitialText: false), onInput: { _ in }, onResolve: { _ in }))
      let fieldEditor = try XCTUnwrap(window.firstResponder as? NSTextView)
      fieldEditor.setMarkedText("あ", selectedRange: .init(location: 1, length: 0),
        replacementRange: .init(location: NSNotFound, length: 0))
      XCTAssertTrue(fieldEditor.hasMarkedText())
      XCTAssertFalse(window.makeFirstResponder(page))
      XCTAssertFalse(window.makeFirstResponder(nil))
      XCTAssertTrue(window.firstResponder === fieldEditor)
      XCTAssertTrue(fieldEditor.hasMarkedText(), "Page focus must not commit an in-progress input method")
      // Uses the same dismissal path as app deactivation/window teardown.
      palette.dismissActiveSession()
      XCTAssertTrue(window.makeFirstResponder(page))
      XCTAssertTrue(window.firstResponder === page)
    }
    XCTAssertFalse(window.isVisible)
  }

  func testPassivePreviewDoesNotAcquireOrBlockFocus() throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 700),
      styleMask: [.titled], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let page = PageView(frame: .zero)
    let palette = RadiusNativeOmniboxEditorView(frame: .zero)
    window.contentView?.addSubview(page)
    window.contentView?.addSubview(palette)
    defer { palette.dismissActiveSession(); window.close() }
    XCTAssertTrue(window.makeFirstResponder(page))
    XCTAssertTrue(palette.show(request: .init(promptId: "preview",
      anchorRect: .init(x: 80, y: 80, width: 720, height: 456), initialValue: "Preview"),
      onInput: { _ in }, onResolve: { _ in }, passivePreview: true))
    XCTAssertTrue(window.firstResponder === page)
    XCTAssertTrue(window.makeFirstResponder(nil))
    XCTAssertFalse(window.isVisible)
  }
}
