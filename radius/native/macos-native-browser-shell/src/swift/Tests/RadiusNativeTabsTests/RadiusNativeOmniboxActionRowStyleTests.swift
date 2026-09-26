import AppKit
import XCTest

@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeOmniboxActionRowStyleTests: XCTestCase {
  private func descendants(_ view: NSView) -> [NSView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }

  private func makeEditor(dark: Bool = false, width: CGFloat = 720, grouped: Bool = false) -> (NSWindow, RadiusNativeOmniboxEditorView) {
    let window = NSWindow(
      contentRect: CGRect(x: 0, y: 0, width: 1000, height: 700),
      styleMask: [.titled], backing: .buffered, defer: false)
    let editor = RadiusNativeOmniboxEditorView(frame: .zero)
    editor.commandPalette = true
    window.contentView?.addSubview(editor)
    XCTAssertTrue(editor.show(
      request: .init(
        promptId: "style", anchorRect: .init(x: 40, y: 40, width: Double(width), height: 456),
        initialValue: "", selectInitialText: false, appearance: dark ? "dark" : "light",
        suggestions: (grouped ? [
          .init(id: "group", title: "New Tab in Group", paletteAction: "new-tab-in-group", type: "radius-action")
        ] : []) + [
          .init(id: "terminal", title: "New Terminal", paletteAction: "new-terminal",
                type: "radius-action", affordance: "Hold ⌘ to split"),
          .init(id: "chat", title: "New Chat", paletteAction: "new-chat",
                type: "radius-action", affordance: "Hold ⌘ to split"),
        ]),
      onInput: { _ in }, onResolve: { _ in }))
    return (window, editor)
  }

  private func actionRows(_ editor: RadiusNativeOmniboxEditorView) -> [NSView] {
    descendants(editor).filter {
      !$0.isHidden && $0.accessibilityIdentifier().hasPrefix("radius.omnibar.suggestion.")
    }
  }

  func testActionRowsUseLargeNeutralIconsCenteredTextAndTrailingHints() throws {
    let (window, editor) = makeEditor()
    defer { editor.dismissActiveSession() }
    for (index, row) in actionRows(editor).enumerated() {
      let icon = try XCTUnwrap(row.subviews.compactMap { $0 as? NSImageView }.first)
      let labels = row.subviews.compactMap { $0 as? NSTextField }
      let title = try XCTUnwrap(labels.first { $0.stringValue.hasPrefix("New ") })
      XCTAssertEqual(icon.frame.size, CGSize(width: 20, height: 20))
      let color = try XCTUnwrap(icon.contentTintColor?.usingColorSpace(.sRGB))
      XCTAssertEqual(color.redComponent, index == editor.debugSelectedIndex ? 0.24 : 0)
      XCTAssertEqual(color.greenComponent, color.redComponent)
      XCTAssertEqual(color.blueComponent, color.redComponent)
      XCTAssertEqual(color.alphaComponent, 1)
      XCTAssertEqual(icon.frame.midY, row.bounds.midY, accuracy: 0.5)
      XCTAssertEqual(title.frame.midY, row.bounds.midY, accuracy: 0.5)
      XCTAssertLessThanOrEqual(title.frame.height, title.fittingSize.height + 1)
      XCTAssertFalse(title.stringValue.contains("Hold"))
      let hint = try XCTUnwrap(labels.first { $0.stringValue == "Hold ⌘ to split" })
      XCTAssertEqual(hint.alignment, .right)
      XCTAssertEqual(hint.frame.midY, row.bounds.midY, accuracy: 0.5)
      XCTAssertEqual(hint.frame.maxX, row.bounds.width - 16, accuracy: 0.5)
      XCTAssertLessThanOrEqual(title.frame.maxX + 12, hint.frame.minX)
      // Text and hint are passive: the entire row retains the same click owner.
      for view in [title, hint] {
        let point = row.convert(NSPoint(x: view.frame.midX, y: view.frame.midY), to: row.superview)
        XCTAssertTrue(row.hitTest(point) === row)
      }
    }
    XCTAssertFalse(window.isVisible)
    try render(editor, name: "actions-light")
  }

  func testDarkNarrowRowsAndReusedSearchRowsKeepTheirOwnPresentation() throws {
    let (window, editor) = makeEditor(dark: true, width: 360)
    defer { editor.dismissActiveSession() }
    for (index, row) in actionRows(editor).enumerated() {
      let icon = try XCTUnwrap(row.subviews.compactMap { $0 as? NSImageView }.first)
      let color = try XCTUnwrap(icon.contentTintColor?.usingColorSpace(.sRGB))
      XCTAssertEqual(color.redComponent, index == editor.debugSelectedIndex ? 0.82 : 1)
      XCTAssertEqual(color.greenComponent, color.redComponent)
      XCTAssertEqual(color.blueComponent, color.redComponent)
      let labels = row.subviews.compactMap { $0 as? NSTextField }
      let title = try XCTUnwrap(labels.first { $0.stringValue.hasPrefix("New ") })
      let hint = try XCTUnwrap(labels.first { $0.stringValue == "Hold ⌘ to split" })
      XCTAssertGreaterThan(title.frame.width, 90)
      XCTAssertLessThanOrEqual(title.frame.maxX + 12, hint.frame.minX)
      XCTAssertEqual(hint.frame.maxX, row.bounds.width - 16)
    }
    try render(editor, name: "actions-dark-narrow")
    editor.debugReplaceText("example")
    XCTAssertTrue(editor.update(.init(suggestions: [
      .init(id: "result", title: "Example", url: "https://example.test",
            type: "open-tab", affordance: "Switch to Tab")
    ])))
    let searchRow = try XCTUnwrap(actionRows(editor).first)
    XCTAssertFalse(searchRow.subviews.contains {
      $0.accessibilityIdentifier() == "radius.omnibar.action-icon-background" && !$0.isHidden
    })
    let icon = try XCTUnwrap(searchRow.subviews.compactMap { $0 as? NSImageView }.first)
    XCTAssertEqual(icon.frame.size, CGSize(width: 16, height: 16))
    let labels = searchRow.subviews.compactMap { $0 as? NSTextField }
    XCTAssertTrue(labels.contains { !$0.isHidden && $0.stringValue.contains("Example  ·  Switch to Tab") })
    XCTAssertFalse(labels.contains { !$0.isHidden && $0.stringValue == "Hold ⌘ to split" })
    editor.debugReplaceText("")
    XCTAssertEqual(actionRows(editor).count, 2)
    XCTAssertFalse(window.isVisible)
  }

  func testHoverSelectionAndCommandHintKeepStableGeometryAndRowClickTarget() throws {
    let (window, editor) = makeEditor()
    defer { editor.dismissActiveSession() }
    let rows = actionRows(editor)
    let row = try XCTUnwrap(rows.last)
    let labels = row.subviews.compactMap { $0 as? NSTextField }
    let title = try XCTUnwrap(labels.first { $0.stringValue == "New Chat" })
    let hint = try XCTUnwrap(labels.first { $0.stringValue == "Hold ⌘ to split" })
    let titleFrame = title.frame
    let hintFrame = hint.frame
    let hover = try XCTUnwrap(NSEvent.enterExitEvent(
      with: .mouseEntered, location: .zero, modifierFlags: [], timestamp: 1,
      windowNumber: window.windowNumber, context: nil, eventNumber: 1,
      trackingNumber: 1, userData: nil))
    row.mouseEntered(with: hover)
    XCTAssertEqual(editor.debugSelectedIndex, 1)
    XCTAssertEqual(title.frame, titleFrame)
    XCTAssertEqual(hint.frame, hintFrame)
    editor.debugSetCommandHeld(true)
    XCTAssertEqual(hint.stringValue, "Split right")
    XCTAssertEqual(title.frame, titleFrame)
    XCTAssertEqual(hint.frame, hintFrame)
    XCTAssertEqual(hint.alignment, .right)
    XCTAssertTrue(row.accessibilityLabel()?.contains("Split right") == true)
    try render(editor, name: "actions-command-held")
    editor.debugSetCommandHeld(false)
    XCTAssertEqual(hint.stringValue, "Hold ⌘ to split")
    XCTAssertEqual(title.frame, titleFrame)
    XCTAssertEqual(hint.frame, hintFrame)
    XCTAssertFalse(window.isVisible)
  }

  func testTerminalAndChatHavePassiveRoundedBackgroundsWithoutMovingContent() throws {
    for dark in [false, true] {
      let (window, editor) = makeEditor(dark: dark, grouped: true)
      defer { editor.dismissActiveSession() }
      let rows = actionRows(editor)
      XCTAssertEqual(rows.count, 3)
      for (index, row) in rows.enumerated() {
        let background = try XCTUnwrap(row.subviews.first {
          $0.accessibilityIdentifier() == "radius.omnibar.action-icon-background"
        })
        if index == 0 {
          XCTAssertTrue(background.isHidden, "The group icon is outside this styling request")
          continue
        }
        XCTAssertFalse(background.isHidden)
        XCTAssertFalse(background.isAccessibilityElement())
        XCTAssertFalse(background.acceptsFirstResponder)
        XCTAssertEqual(background.frame.size, CGSize(width: 24, height: 24))
        XCTAssertEqual(background.layer?.cornerRadius, 5)
        let icon = try XCTUnwrap(row.subviews.compactMap { $0 as? NSImageView }.first)
        XCTAssertEqual(background.frame.midX, icon.frame.midX)
        XCTAssertEqual(background.frame.midY, icon.frame.midY)
        XCTAssertEqual(icon.frame.size, CGSize(width: 20, height: 20))
        let title = try XCTUnwrap(row.subviews.compactMap { $0 as? NSTextField }.first {
          $0.stringValue.hasPrefix("New ")
        })
        XCTAssertEqual(title.frame.minX, 44)
        XCTAssertLessThan(background.frame.maxX, title.frame.minX)
        let paint = try XCTUnwrap(background.layer?.backgroundColor)
        XCTAssertGreaterThan(paint.alpha, 0)
        XCTAssertLessThan(paint.alpha, 0.3)
        let point = row.convert(NSPoint(x: background.frame.midX, y: background.frame.midY), to: row.superview)
        XCTAssertTrue(row.hitTest(point) === row)
        let frame = background.frame
        XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.moveDown(_:))))
        XCTAssertEqual(editor.debugSelectedIndex, index)
        XCTAssertEqual(background.frame, frame)
        XCTAssertNotEqual(background.layer?.backgroundColor, paint)
        editor.debugSetCommandHeld(true)
        XCTAssertEqual(background.frame, frame)
      }
      XCTAssertFalse(window.isVisible)
    }
  }

  func testInputDividerIsOpaqueNeutralGrayInBothAppearances() throws {
    for dark in [false, true] {
      let (window, editor) = makeEditor(dark: dark)
      defer { editor.dismissActiveSession() }
      let divider = try XCTUnwrap(descendants(editor).first {
        !$0.isHidden && $0.frame.height == 1 && $0.frame.width > 300
      })
      let color = try XCTUnwrap(NSColor(cgColor: try XCTUnwrap(divider.layer?.backgroundColor))?.usingColorSpace(.sRGB))
      XCTAssertEqual(color.alphaComponent, 1)
      XCTAssertEqual(color.redComponent, dark ? 0.36 : 0.76, accuracy: 0.001)
      XCTAssertEqual(color.redComponent, color.greenComponent, accuracy: 0.001)
      XCTAssertEqual(color.greenComponent, color.blueComponent, accuracy: 0.001)
      XCTAssertEqual(divider.frame.minX, 12)
      XCTAssertFalse(divider.acceptsFirstResponder)
      XCTAssertFalse(window.isVisible)
    }
  }

  func testInputDividerTracksVisibleRowsThroughTypingResultsAndClear() throws {
    for dark in [false, true] {
      let (window, editor) = makeEditor(dark: dark)
      defer { editor.dismissActiveSession() }
      let divider = try XCTUnwrap(descendants(editor).first {
        $0.frame.height == 1 && $0.frame.width > 300
      })
      let input = try XCTUnwrap(descendants(editor).first {
        $0.accessibilityIdentifier() == "radius.omnibar.input"
      })
      let inputFrame = input.frame
      XCTAssertEqual(actionRows(editor).count, 2)
      XCTAssertFalse(divider.isHidden, "Default actions count as visible results")

      for index in 0..<3 {
        editor.debugReplaceText("query-\(index)")
        XCTAssertTrue(actionRows(editor).isEmpty)
        XCTAssertTrue(divider.isHidden, "Do not paint a divider while waiting for results")
        XCTAssertTrue(editor.debugTextFieldIsFirstResponder)
        XCTAssertEqual(input.frame, inputFrame)

        XCTAssertTrue(editor.update(.init(suggestions: [
          .init(id: "result-\(index)", title: "Result", url: "https://example.test")
        ])))
        XCTAssertEqual(actionRows(editor).count, 1)
        XCTAssertFalse(divider.isHidden)
        if index == 0 { try render(editor, name: dark ? "divider-result-dark" : "divider-result-light") }

        XCTAssertTrue(editor.update(.init(suggestions: [])))
        XCTAssertTrue(actionRows(editor).isEmpty)
        XCTAssertTrue(divider.isHidden, "An empty result update clears the divider")
        XCTAssertTrue(editor.debugTextFieldIsFirstResponder)
        XCTAssertEqual(input.frame, inputFrame)
        editor.debugSetCommandHeld(true)
        XCTAssertTrue(divider.isHidden)
        if index == 0 { try render(editor, name: dark ? "divider-empty-dark" : "divider-empty-light") }

        editor.debugReplaceText("")
        XCTAssertEqual(actionRows(editor).count, 2)
        XCTAssertFalse(divider.isHidden, "Clearing the query restores the default action separator")
      }
      XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.cancelOperation(_:))))
      XCTAssertFalse(editor.isSessionActive)
      XCTAssertFalse(window.isVisible)
    }
  }

  func testInputDividerStartsHiddenForEmptySessionsAndStaysHiddenInline() throws {
    let (window, editor) = makeEditor()
    defer { editor.dismissActiveSession() }
    let divider = try XCTUnwrap(descendants(editor).first {
      $0.frame.height == 1 && $0.frame.width > 300
    })
    for value in ["", "https://example.test/"] {
      XCTAssertTrue(editor.show(request: .init(promptId: "empty",
        anchorRect: .init(x: 40, y: 40, width: 720, height: 456),
        initialValue: value, suggestions: []), onInput: { _ in }, onResolve: { _ in }))
      XCTAssertTrue(actionRows(editor).isEmpty)
      XCTAssertTrue(divider.isHidden, "No separator on the first frame without rows")
      if value.isEmpty { try render(editor, name: "divider-empty-initial-light") }
    }
    XCTAssertTrue(editor.hide(promptId: "empty"))
    editor.commandPalette = false
    XCTAssertTrue(editor.show(request: .init(promptId: "inline",
      anchorRect: .init(x: 40, y: 40, width: 720, height: 456),
      initialValue: "example", suggestions: [
        .init(id: "result", title: "Example", url: "https://example.test")
      ]), onInput: { _ in }, onResolve: { _ in }))
    editor.debugReplaceText("example query")
    XCTAssertTrue(editor.update(.init(suggestions: [
      .init(id: "result", title: "Example", url: "https://example.test")
    ])))
    XCTAssertEqual(actionRows(editor).count, 1)
    XCTAssertTrue(divider.isHidden, "Inline presentation never uses the palette divider")
    XCTAssertFalse(window.isVisible)
  }

  func testTerminalUsesRoundedPromptWithoutChangingTheRowTarget() throws {
    for dark in [false, true] {
      let (window, editor) = makeEditor(dark: dark)
      defer { editor.dismissActiveSession() }
      let row = try XCTUnwrap(actionRows(editor).first)
      let icon = try XCTUnwrap(row.subviews.compactMap { $0 as? NSImageView }.first)
      XCTAssertTrue(icon.image === RadiusNativeOmniboxTerminalGlyph.image)
      XCTAssertEqual(icon.image?.size, CGSize(width: 20, height: 20))
      XCTAssertTrue(icon.image?.isTemplate == true)
      XCTAssertEqual(RadiusNativeOmniboxTerminalGlyph.strokeWidth, 4.0 / 3, accuracy: 0.001)
      let outline = RadiusNativeOmniboxTerminalGlyph.outline().copy(
        strokingWithWidth: RadiusNativeOmniboxTerminalGlyph.strokeWidth,
        lineCap: .round, lineJoin: .round, miterLimit: 10)
      XCTAssertEqual(outline.boundingBoxOfPath.width, 44.0 / 3, accuracy: 0.001)
      XCTAssertEqual(outline.boundingBoxOfPath.midX, 10, accuracy: 0.001)
      XCTAssertTrue(outline.boundingBoxOfPath.contains(RadiusNativeOmniboxTerminalGlyph.prompt().boundingBoxOfPath))
      let point = icon.convert(NSPoint(x: icon.bounds.midX, y: icon.bounds.midY), to: row.superview)
      XCTAssertTrue(row.hitTest(point) === row)
      XCTAssertFalse(window.isVisible)
      try render(editor, name: dark ? "terminal-divider-dark" : "terminal-divider-light")
    }
  }

  func testSelectedPaletteUsesSoftGrayTextGlyphsAndIconTiles() throws {
    for dark in [false, true] {
      let (window, editor) = makeEditor(dark: dark)
      defer { editor.dismissActiveSession() }
      let rows = actionRows(editor)
      XCTAssertEqual(rows.count, 2)
      let frames = rows.map(\.frame)
      for index in [0, 1, 0] {
        if editor.debugSelectedIndex != index { editor.debugMoveSelection(by: index == 0 ? -1 : 1) }
        let row = rows[index]
        let title = try XCTUnwrap(row.subviews.compactMap { $0 as? NSTextField }.first {
          $0.stringValue.hasPrefix("New ")
        })
        let titleColor = try XCTUnwrap((title.attributedStringValue.attribute(
          .foregroundColor, at: 0, effectiveRange: nil) as? NSColor)?.usingColorSpace(.sRGB))
        let icon = try XCTUnwrap(row.subviews.compactMap { $0 as? NSImageView }.first)
        let iconColor = try XCTUnwrap(icon.contentTintColor?.usingColorSpace(.sRGB))
        for color in [titleColor, iconColor] {
          XCTAssertEqual(color.redComponent, dark ? 0.82 : 0.24, accuracy: 0.001)
          XCTAssertEqual(color.greenComponent, color.redComponent, accuracy: 0.001)
          XCTAssertEqual(color.blueComponent, color.redComponent, accuracy: 0.001)
          XCTAssertEqual(color.alphaComponent, 1)
        }
        let tile = try XCTUnwrap(row.subviews.first {
          $0.accessibilityIdentifier() == "radius.omnibar.action-icon-background"
        })
        let tileColor = try XCTUnwrap(NSColor(cgColor: try XCTUnwrap(tile.layer?.backgroundColor))?.usingColorSpace(.sRGB))
        XCTAssertEqual(tileColor.redComponent, dark ? 0.70 : 0.50, accuracy: 0.001)
        XCTAssertEqual(tileColor.greenComponent, tileColor.redComponent, accuracy: 0.001)
        XCTAssertEqual(tileColor.blueComponent, tileColor.redComponent, accuracy: 0.001)
        XCTAssertEqual(tileColor.alphaComponent, dark ? 0.14 : 0.10, accuracy: 0.001)
        let hint = try XCTUnwrap(row.subviews.compactMap { $0 as? NSTextField }.first {
          $0.stringValue == "Hold ⌘ to split"
        })
        let hintColor = try XCTUnwrap(hint.textColor?.usingColorSpace(.sRGB))
        XCTAssertEqual(hintColor.redComponent, dark ? 0.76 : 0.28, accuracy: 0.001)
        XCTAssertEqual(rows.map(\.frame), frames)
      }
      try render(editor, name: dark ? "soft-selection-dark" : "soft-selection-light")
      XCTAssertFalse(window.isVisible)
    }
  }

  private func render(_ editor: NSView, name: String) throws {
    guard let directory = ProcessInfo.processInfo.environment["RADIUS_PALETTE_STYLE_RENDER_DIR"] else { return }
    editor.layoutSubtreeIfNeeded()
    let bitmap = try XCTUnwrap(editor.bitmapImageRepForCachingDisplay(in: editor.bounds))
    editor.cacheDisplay(in: editor.bounds, to: bitmap)
    let png = try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
    try png.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
  }
}
