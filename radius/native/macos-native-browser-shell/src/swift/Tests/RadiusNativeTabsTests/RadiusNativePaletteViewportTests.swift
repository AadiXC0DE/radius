import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativePaletteViewportTests: XCTestCase {
  private final class Root: NSView { override var isFlipped: Bool { true } }
  private final class Window: NSWindow {
    var synchronousDisplays = 0
    override func display() { synchronousDisplays += 1; super.display() }
  }

  private func fixture(_ body: (RadiusNativeOmniboxEditorView, Window, NSView) throws -> Void) rethrows {
    let window = Window(contentRect: CGRect(x: 0, y: 0, width: 1000, height: 900),
      styleMask: [.borderless], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    let root = Root(frame: CGRect(x: 0, y: 0, width: 1000, height: 900))
    window.contentView = root
    let editor = RadiusNativeOmniboxEditorView(frame: .zero)
    editor.commandPalette = true
    root.addSubview(editor)
    defer { editor.dismissActiveSession(); window.close() }
    XCTAssertTrue(editor.show(request: .init(promptId: "owned-viewport", targetTabId: 1,
      anchorRect: .init(RadiusNativeSidebarBrowserGeometry.searchAnchor(in: root.bounds)),
      initialValue: "needle"), onInput: { _ in }, onResolve: { _ in }))
    try body(editor, window, root)
    XCTAssertFalse(window.isVisible)
  }

  private func results(_ order: [Int] = Array(0..<8), sequence: Int = 1) -> RadiusNativeOmniboxUpdateRequest {
    .init(suggestions: order.map { .init(id: "row-\($0)", title: "Owned row \($0)",
      url: "https://example.test/\($0)", requestId: "request", nativeLineIndex: $0) },
      resultSeq: sequence, sessionId: "owned")
  }

  private func scrollView(in view: NSView) -> NSScrollView? {
    if let scroll = view as? NSScrollView { return scroll }
    return view.subviews.lazy.compactMap { self.scrollView(in: $0) }.first
  }

  private func assertSelectedRowVisible(_ editor: RadiusNativeOmniboxEditorView,
    file: StaticString = #filePath, line: UInt = #line) throws {
    let scroll = try XCTUnwrap(scrollView(in: editor), file: file, line: line)
    let document = try XCTUnwrap(scroll.documentView, file: file, line: line)
    let index = try XCTUnwrap(editor.debugSelectedIndex, file: file, line: line)
    let row = document.subviews[index]
    XCTAssertTrue(scroll.documentVisibleRect.contains(row.frame),
      "Selected row \(index) \(row.frame) is outside \(scroll.documentVisibleRect)", file: file, line: line)
  }

  func testShrinkingPaletteKeepsKeyboardSelectionVisible() throws {
    try fixture { editor, _, root in
      XCTAssertTrue(editor.update(results()))
      editor.debugMoveSelection(by: 7)
      try assertSelectedRowVisible(editor)
      for size in [CGSize(width: 640, height: 360), CGSize(width: 1800, height: 1100),
        CGSize(width: 800, height: 400)] {
        root.frame.size = size
        XCTAssertTrue(editor.reanchor(anchorRect: .init(RadiusNativeSidebarBrowserGeometry.searchAnchor(in: root.bounds)),
          accentColor: "#7DAFEF", appearance: "light"))
        XCTAssertEqual(editor.debugSelectedIndex, 7)
        try assertSelectedRowVisible(editor)
      }
    }
  }

  func testStreamingReorderKeepsSameSelectedMatchVisible() throws {
    try fixture { editor, _, root in
      root.frame.size = CGSize(width: 640, height: 360)
      XCTAssertTrue(editor.reanchor(anchorRect: .init(RadiusNativeSidebarBrowserGeometry.searchAnchor(in: root.bounds)),
        accentColor: "#7DAFEF", appearance: "light"))
      XCTAssertTrue(editor.update(results()))
      XCTAssertEqual(editor.debugSelectedIndex, 0)
      try assertSelectedRowVisible(editor)
      XCTAssertTrue(editor.update(results([1, 2, 3, 4, 5, 6, 7, 0], sequence: 2)))
      XCTAssertEqual(editor.debugSelectedIndex, 7)
      try assertSelectedRowVisible(editor)
    }
  }

  func testUnchangedStreamingTextPreservesCaretWithoutSynchronousWindowDisplay() throws {
    try fixture { editor, window, _ in
      XCTAssertTrue(editor.update(results()))
      let fieldEditor = try XCTUnwrap(window.firstResponder as? NSTextView)
      fieldEditor.setSelectedRange(NSRange(location: 2, length: 1))
      window.synchronousDisplays = 0
      for sequence in 2...21 {
        XCTAssertTrue(editor.update(results(sequence: sequence)))
        XCTAssertEqual(fieldEditor.selectedRange(), NSRange(location: 2, length: 1))
      }
      XCTAssertEqual(window.synchronousDisplays, 0,
        "Streaming results must not synchronously repaint the entire browser window")
    }
  }

  func testUnchangedResultsDoNotUndoManualScrolling() throws {
    try fixture { editor, _, root in
      root.frame.size = CGSize(width: 640, height: 360)
      XCTAssertTrue(editor.reanchor(anchorRect: .init(RadiusNativeSidebarBrowserGeometry.searchAnchor(in: root.bounds)),
        accentColor: "#7DAFEF", appearance: "light"))
      XCTAssertTrue(editor.update(results()))
      let scroll = try XCTUnwrap(scrollView(in: editor))
      scroll.contentView.scroll(to: CGPoint(x: 0, y: 100))
      scroll.reflectScrolledClipView(scroll.contentView)
      let manualOrigin = scroll.documentVisibleRect.origin
      XCTAssertGreaterThan(manualOrigin.y, 0)
      for sequence in 2...6 { XCTAssertTrue(editor.update(results(sequence: sequence))) }
      XCTAssertEqual(scroll.documentVisibleRect.origin, manualOrigin)
    }
  }

  func testSameValueExternalEditStillAppliesExplicitSelection() throws {
    try fixture { editor, window, _ in
      let fieldEditor = try XCTUnwrap(window.firstResponder as? NSTextView)
      fieldEditor.setSelectedRange(NSRange(location: 2, length: 1))
      editor.debugReplaceText("needle")
      XCTAssertEqual(editor.debugTextValue, "needle")
      XCTAssertEqual(fieldEditor.selectedRange(), NSRange(location: 6, length: 0))
      editor.debugReplaceText("changed")
      XCTAssertEqual(fieldEditor.string, "changed")
      XCTAssertEqual(fieldEditor.selectedRange(), NSRange(location: 7, length: 0))
    }
  }
}
