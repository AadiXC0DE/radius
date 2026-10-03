import AppKit
import XCTest

@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeOmniboxSearchRowLayoutTests: XCTestCase {
  private let suggestions: [RadiusNativeOmniboxSuggestion] = [
    .init(id: "search", title: "asd", subtitle: "Google Search", type: "search-suggest"),
    .init(id: "entity", title: "ASDRP - Aspiring Scholars Directed Research Program",
      subtitle: "Google Search", type: "search-suggest-entity", entityId: "program"),
    .init(id: "url", title: "Radius Browser", subtitle: "radius.test", url: "https://radius.test"),
    .init(id: "tail", title: "… a better browser", contentsPrefix: "how to build", type: "search-suggest-tail"),
    .init(id: "answer", title: "Answer", answerType: 1, answerHeadline: "42", answerSubhead: "The answer"),
    .init(id: "tab", title: "Open tab", type: "open-tab", actionHints: ["Switch to this tab"], deletable: true),
    .init(id: "unicode", title: "Café 日本語", subtitle: "Google Search", type: "search-suggest"),
  ]

  private func descendants(_ view: NSView) -> [NSView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }

  private func rows(_ editor: NSView) -> [NSView] {
    descendants(editor).filter {
      !$0.isHidden && $0.accessibilityIdentifier().hasPrefix("radius.omnibar.suggestion.")
    }
  }

  private func makeEditor(width: CGFloat = 720, palette: Bool = true, dark: Bool = false)
    -> (NSWindow, RadiusNativeOmniboxEditorView) {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1001, height: 701),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let editor = RadiusNativeOmniboxEditorView(frame: .zero)
    editor.commandPalette = palette
    window.contentView?.addSubview(editor)
    XCTAssertTrue(editor.show(request: .init(promptId: "search-centering",
      anchorRect: .init(x: 100.25, y: 110.25, width: Double(width), height: 456),
      initialValue: "", selectInitialText: false, appearance: dark ? "dark" : "light",
      suggestions: suggestions), onInput: { _ in }, onResolve: { _ in }))
    editor.debugReplaceText("asdrp")
    XCTAssertTrue(editor.update(.init(suggestions: suggestions)))
    editor.layoutSubtreeIfNeeded()
    return (window, editor)
  }

  private func assertCentered(_ editor: NSView, file: StaticString = #filePath, line: UInt = #line) throws {
    for row in rows(editor) {
      let title = try XCTUnwrap(row.subviews.compactMap { $0 as? NSTextField }.first)
      // Center the natural single-line text, not an oversized field whose text
      // cell paints at its top. Allow only physical-pixel rounding differences.
      XCTAssertEqual(title.frame.height, ceil(title.fittingSize.height), accuracy: 0.5, file: file, line: line)
      XCTAssertEqual(title.frame.midY, row.bounds.midY, accuracy: 0.5, file: file, line: line)
      XCTAssertEqual(title.maximumNumberOfLines, 1, file: file, line: line)
      let backing = title.convertToBacking(title.bounds)
      XCTAssertEqual(backing.minY, backing.minY.rounded(), accuracy: 0.001, file: file, line: line)
      XCTAssertEqual(title.layer?.contentsScale, row.window?.backingScaleFactor, file: file, line: line)
      for accessory in row.subviews.filter({ ($0 is NSImageView || $0 is NSButton) && !$0.isHidden }) {
        XCTAssertEqual(accessory.frame.midY, row.bounds.midY, accuracy: 0.5, file: file, line: line)
      }
      for button in row.subviews.compactMap({ $0 as? NSButton }).filter({ !$0.isHidden }) {
        XCTAssertLessThanOrEqual(title.frame.maxX, button.frame.minX, file: file, line: line)
      }
    }
  }

  func testSearchRowsCenterNaturalTextAndAccessoriesAcrossWidthsAndAppearances() throws {
    for palette in [false, true] {
      for dark in [false, true] {
        for width: CGFloat in [360, 720] {
          let (window, editor) = makeEditor(width: width, palette: palette, dark: dark)
          defer { editor.dismissActiveSession(); window.close() }
          XCTAssertEqual(rows(editor).count, suggestions.count)
          try assertCentered(editor)
          XCTAssertFalse(window.isVisible)
        }
      }
    }
  }

  func testSelectionAndResultReuseKeepTheSameCenteredBaseline() throws {
    let (window, editor) = makeEditor()
    defer { editor.dismissActiveSession(); window.close() }
    let originalFrames = rows(editor).map { $0.subviews.compactMap { $0 as? NSTextField }.first!.frame }
    for _ in suggestions {
      editor.debugMoveSelection(by: 1)
      editor.layoutSubtreeIfNeeded()
      try assertCentered(editor)
      XCTAssertEqual(rows(editor).map { $0.subviews.compactMap { $0 as? NSTextField }.first!.frame }, originalFrames)
    }
    editor.debugReplaceText("")
    XCTAssertTrue(editor.update(.init(suggestions: [
      .init(id: "terminal", title: "New Terminal", paletteAction: "new-terminal", type: "radius-action", affordance: "Hold ⌘ to split")
    ])))
    editor.layoutSubtreeIfNeeded()
    try assertCentered(editor)
    editor.debugReplaceText("asdrp")
    XCTAssertTrue(editor.update(.init(suggestions: suggestions)))
    editor.layoutSubtreeIfNeeded()
    try assertCentered(editor)
    XCTAssertEqual(rows(editor).map { $0.subviews.compactMap { $0 as? NSTextField }.first!.frame }, originalFrames)
    XCTAssertFalse(window.isVisible)
  }

  func testSearchRowsRenderAtOneAndTwoTimesPixelDensity() throws {
    for dark in [false, true] {
      let (window, editor) = makeEditor(dark: dark)
      defer { editor.dismissActiveSession(); window.close() }
      editor.debugMoveSelection(by: 1)
      editor.layoutSubtreeIfNeeded()
      if let directory = ProcessInfo.processInfo.environment["RADIUS_SEARCH_ROW_RENDER_DIR"] {
        for scale in [1, 2] {
          let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil,
            pixelsWide: Int(editor.bounds.width) * scale, pixelsHigh: Int(editor.bounds.height) * scale,
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
          bitmap.size = editor.bounds.size
          editor.cacheDisplay(in: editor.bounds, to: bitmap)
          try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to:
            URL(fileURLWithPath: directory).appendingPathComponent("search-\(dark ? "dark" : "light")-\(scale)x.png"))
        }
      }
      try assertCentered(editor)
      XCTAssertFalse(window.isVisible)
    }
  }
}
