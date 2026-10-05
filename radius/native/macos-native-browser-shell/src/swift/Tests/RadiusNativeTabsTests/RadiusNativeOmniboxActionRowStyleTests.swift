import AppKit
import XCTest

@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeOmniboxActionRowStyleTests: XCTestCase {
  private func descendants(_ view: NSView) -> [NSView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }

  private func assertCenteredInk(_ field: NSTextField, in chip: NSView,
    file: StaticString = #filePath, line: UInt = #line) throws {
    let hint = try XCTUnwrap(field as? RadiusNativeOmniboxShortcutLabel, file: file, line: line)
    let layout = try XCTUnwrap(hint.visibleLayout(in: hint.bounds), file: file, line: line)
    let scale = hint.window?.backingScaleFactor ?? 1
    let ink = hint.convert(layout.renderedInk(in: hint.bounds, scale: scale), to: chip)
    XCTAssertEqual(ink.midX, chip.bounds.midX, accuracy: 0.5 / scale, file: file, line: line)
    XCTAssertEqual(ink.midY, chip.bounds.midY, accuracy: 0.5 / scale, file: file, line: line)
    XCTAssertGreaterThanOrEqual(ink.minX, 8 - 0.5 / scale, file: file, line: line)
    XCTAssertGreaterThanOrEqual(chip.bounds.maxX - ink.maxX, 8 - 0.5 / scale, file: file, line: line)
  }

  private func makeEditor(dark: Bool = false, width: CGFloat = 720, grouped: Bool = false,
    selectionClock: RadiusRowAnimationClock? = nil) -> (NSWindow, RadiusNativeOmniboxEditorView) {
    let window = NSWindow(
      contentRect: CGRect(x: 0, y: 0, width: 1000, height: 700),
      styleMask: [.titled], backing: .buffered, defer: false)
    let editor = RadiusNativeOmniboxEditorView(frame: .zero, selectionClock: selectionClock)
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
      XCTAssertEqual(hint.alignment, .center)
      XCTAssertEqual(hint.frame.midY, row.bounds.midY, accuracy: 0.5)
      let chip = try XCTUnwrap(row.subviews.first {
        $0.accessibilityIdentifier() == "radius.omnibar.action-shortcut-background"
      })
      XCTAssertEqual(chip.frame.maxX, row.bounds.width - 16, accuracy: 0.5)
      XCTAssertEqual(hint.frame, chip.frame)
      try assertCenteredInk(hint, in: chip)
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
    XCTAssertFalse(searchRow.subviews.contains {
      $0.accessibilityIdentifier() == "radius.omnibar.action-shortcut-background" && !$0.isHidden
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
    let chip = try XCTUnwrap(row.subviews.first {
      $0.accessibilityIdentifier() == "radius.omnibar.action-shortcut-background"
    })
    let titleFrame = title.frame
    let hintFrame = hint.frame
    let chipFrame = chip.frame
    let font = try XCTUnwrap(hint.font)
    let originalTextWidth = RadiusNativeOmniboxShortcutLabel.measuredWidth(hint.stringValue, font: font)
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
    XCTAssertEqual(hint.frame, chip.frame)
    XCTAssertEqual(hint.alignment, .center)
    let splitTextWidth = RadiusNativeOmniboxShortcutLabel.measuredWidth(hint.stringValue, font: font)
    XCTAssertEqual(chip.frame.width, chipFrame.width
      - RadiusNativeOmniboxShortcutMetrics.width(for: originalTextWidth)
      + RadiusNativeOmniboxShortcutMetrics.width(for: splitTextWidth),
      "The visible background must fit Split right, not reserve the longer modifier hint's width")
    XCTAssertLessThan(chip.frame.width, chipFrame.width)
    XCTAssertEqual(chip.frame.maxX, chipFrame.maxX)
    try assertCenteredInk(hint, in: chip)
    XCTAssertTrue(row.accessibilityLabel()?.contains("Split right") == true)
    try render(editor, name: "actions-command-held")
    editor.debugSetCommandHeld(false)
    XCTAssertEqual(hint.stringValue, "Hold ⌘ to split")
    XCTAssertEqual(title.frame, titleFrame)
    XCTAssertEqual(hint.frame, hintFrame)
    XCTAssertEqual(chip.frame, chipFrame)
    XCTAssertFalse(window.isVisible)
  }

  func testSplitRightBackgroundFitsCurrentTextInLightDarkAndNarrowRows() throws {
    for dark in [false, true] {
      for width: CGFloat in [320, 720] {
        let (window, editor) = makeEditor(dark: dark, width: width)
        defer { editor.dismissActiveSession() }
        let rows = actionRows(editor)
        let frames = rows.map(\.frame)
        for held in [true, false, true] {
          editor.debugSetCommandHeld(held)
          for row in rows {
            let chip = try XCTUnwrap(row.subviews.first {
              $0.accessibilityIdentifier() == "radius.omnibar.action-shortcut-background"
            })
            let hint = try XCTUnwrap(row.subviews.compactMap { $0 as? NSTextField }.first {
              $0.stringValue == (held ? "Split right" : "Hold ⌘ to split")
            })
            let textWidth = RadiusNativeOmniboxShortcutLabel.measuredWidth(hint.stringValue, font: try XCTUnwrap(hint.font))
            XCTAssertEqual(chip.frame.width, RadiusNativeOmniboxShortcutMetrics.width(for: textWidth),
              "Only the current glyph ink and eight-point side padding belong in the background")
            XCTAssertEqual(chip.frame.maxX, row.bounds.maxX - 16)
            XCTAssertEqual(hint.frame, chip.frame)
            try assertCenteredInk(hint, in: chip)
            let point = row.convert(NSPoint(x: chip.frame.midX, y: chip.frame.midY), to: row.superview)
            XCTAssertTrue(row.hitTest(point) === row)
          }
          XCTAssertEqual(rows.map(\.frame), frames)
        }
        try render(editor, name: "split-right-\(dark ? "dark" : "light")-\(Int(width))")
        XCTAssertTrue(editor.debugTextFieldIsFirstResponder)
        XCTAssertFalse(window.isVisible)
      }
    }
  }

  func testOnlyTheHoveredOrKeyboardSelectedRowShowsItsSplitHint() throws {
    for dark in [false, true] {
      for width: CGFloat in [360, 720] {
        let (window, editor) = makeEditor(dark: dark, width: width)
        defer { editor.dismissActiveSession() }
        let rows = actionRows(editor)
        let frames = rows.map { $0.subviews.map(\.frame) }
        @MainActor func assertVisibleHint(at index: Int, held: Bool) throws {
          XCTAssertEqual(editor.debugSelectedIndex, index)
          for (rowIndex, row) in rows.enumerated() {
            let hint = try XCTUnwrap(row.subviews.compactMap { $0 as? RadiusNativeOmniboxShortcutLabel }.first)
            let chip = try XCTUnwrap(row.subviews.first {
              $0.accessibilityIdentifier() == "radius.omnibar.action-shortcut-background"
            })
            XCTAssertEqual(hint.isHidden, rowIndex != index)
            XCTAssertEqual(chip.isHidden, rowIndex != index)
            XCTAssertEqual(hint.stringValue, held ? "Split right" : "Hold ⌘ to split")
            XCTAssertTrue(row.accessibilityCustomActions()?.contains { $0.name == "Open in Split" } == true,
              "Hiding the visual hint must not remove the accessible action")
          }
        }
        try assertVisibleHint(at: 0, held: false)
        let hover = try XCTUnwrap(NSEvent.enterExitEvent(
          with: .mouseEntered, location: .zero, modifierFlags: [], timestamp: 1,
          windowNumber: window.windowNumber, context: nil, eventNumber: 1,
          trackingNumber: 1, userData: nil))
        rows[1].mouseEntered(with: hover)
        try assertVisibleHint(at: 1, held: false)
        XCTAssertEqual(rows.map { $0.subviews.map(\.frame) }, frames)
        editor.debugSetCommandHeld(true)
        try assertVisibleHint(at: 1, held: true)
        let heldFrames = rows.map { $0.subviews.map(\.frame) }
        editor.debugMoveSelection(by: -1)
        editor.debugSetCommandHeld(true)
        try assertVisibleHint(at: 0, held: true)
        XCTAssertEqual(rows.map { $0.subviews.map(\.frame) }, heldFrames)
        rows[1].mouseEntered(with: hover)
        try assertVisibleHint(at: 0, held: true) // A stationary pointer cannot override arrow keys.
        editor.debugSetCommandHeld(false)
        try assertVisibleHint(at: 0, held: false)
        XCTAssertEqual(rows.map { $0.subviews.map(\.frame) }, frames)
        XCTAssertTrue(editor.debugTextFieldIsFirstResponder)
        XCTAssertFalse(window.isVisible)
      }
    }
  }

  func testConsolidatedGroupMenuOffersSplitOnEveryCreationRow() throws {
    let commands = [
      ("new-chat-in-group", "New Chat in Group"), ("new-terminal-in-group", "New Terminal in Group"),
      ("new-terminal", "New Terminal"), ("new-chat", "New Chat"),
    ]
    for dark in [false, true] {
      for width: CGFloat in [360, 720] {
        var time = 0.0
        let clock = RadiusRowAnimationClock(now: { time }, automaticallyDriven: false)
        let (window, editor) = makeEditor(dark: dark, width: width, selectionClock: clock)
        editor.dismissActiveSession()
        var responses: [RadiusNativeOmniboxResponse] = []
        XCTAssertTrue(editor.show(request: .init(
          promptId: "consolidated", anchorRect: .init(x: 40, y: 40, width: Double(width), height: 456),
          initialValue: "", appearance: dark ? "dark" : "light",
          suggestions: commands.map { .init(id: $0.0, title: $0.1, paletteAction: $0.0,
            type: "radius-action", affordance: "Hold ⌘ to split") } + [
              .init(id: "contact", title: "Contact the team", paletteAction: "contact-team", type: "radius-action")
            ]), onInput: { _ in }, onResolve: { responses.append($0) }))
        defer { editor.dismissActiveSession() }
        let rows = actionRows(editor)
        XCTAssertEqual(rows.count, 5)
        let frames = rows.map(\.frame)
        for held in [false, true, false] {
          editor.debugSetCommandHeld(held)
          for (index, row) in rows.prefix(4).enumerated() {
            let hover = try XCTUnwrap(NSEvent.enterExitEvent(
              with: .mouseEntered, location: .zero, modifierFlags: [], timestamp: 1,
              windowNumber: window.windowNumber, context: nil, eventNumber: 1,
              trackingNumber: 1, userData: nil))
            row.mouseEntered(with: hover)
            editor.debugSetCommandHeld(held)
            XCTAssertEqual(editor.debugSelectedIndex, index)
            for (candidateIndex, candidate) in rows.enumerated() {
              let candidateChip = try XCTUnwrap(candidate.subviews.first {
                $0.accessibilityIdentifier() == "radius.omnibar.action-shortcut-background"
              })
              XCTAssertEqual(candidateChip.isHidden, candidateIndex != index)
            }
            let hint = try XCTUnwrap(row.subviews.compactMap { $0 as? NSTextField }.first {
              $0.stringValue == (held ? "Split right" : "Hold ⌘ to split")
            })
            let title = try XCTUnwrap(row.subviews.compactMap { $0 as? NSTextField }.first {
              $0.stringValue == commands[index].1
            })
            let chip = try XCTUnwrap(row.subviews.first {
              $0.accessibilityIdentifier() == "radius.omnibar.action-shortcut-background"
            })
            XCTAssertEqual(chip.frame.maxX, row.bounds.maxX - 16)
            XCTAssertLessThanOrEqual(title.frame.maxX + 12, chip.frame.minX)
            try assertCenteredInk(hint, in: chip)
            XCTAssertTrue(row.accessibilityLabel()?.contains(held ? "Split right" : "Hold ⌘ to split") == true)
          }
          XCTAssertEqual(rows.map(\.frame), frames)
          XCTAssertFalse(rows[4].subviews.contains {
            !$0.isHidden && $0.accessibilityIdentifier() == "radius.omnibar.action-shortcut-background"
          })
          time = (time + RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000).nextUp
          clock.advance()
          let highlight = try XCTUnwrap(descendants(editor).compactMap { $0 as? RadiusNativeOmniboxSelectionHighlight }.first)
          XCTAssertEqual(highlight.frame, rows[3].frame)
          XCTAssertEqual(clock.activeCount, 0)
          try render(editor, name: "consolidated-\(dark)-\(Int(width))-\(held)")
        }
        editor.debugMoveSelection(by: 1)
        XCTAssertEqual(editor.debugSelectedIndex, 4)
        XCTAssertFalse(rows.contains { row in row.subviews.contains {
          !$0.isHidden && $0.accessibilityIdentifier() == "radius.omnibar.action-shortcut-background"
        } }, "Contact the team has no split hint, including on previously selected rows")
        XCTAssertTrue(responses.isEmpty)
        XCTAssertFalse(window.isVisible)
      }
    }
  }

  func testShortcutInkRemainsCenteredAtFractionalPanelPositions() throws {
    let (window, editor) = makeEditor(width: 360.5)
    defer { editor.dismissActiveSession() }
    for offset: Double in [0.25, 0.5, 0.75] {
      XCTAssertTrue(editor.reanchor(anchorRect: .init(x: 40 + offset, y: 40 + offset,
        width: 360 + offset, height: 456), accentColor: "#80B1EF", appearance: "light"))
      editor.layoutSubtreeIfNeeded()
      for row in actionRows(editor) {
        let chip = try XCTUnwrap(row.subviews.first {
          $0.accessibilityIdentifier() == "radius.omnibar.action-shortcut-background"
        })
        let hint = try XCTUnwrap(row.subviews.compactMap { $0 as? RadiusNativeOmniboxShortcutLabel }.first)
        try assertCenteredInk(hint, in: chip)
      }
    }
    XCTAssertFalse(window.isVisible)
  }

  func testPointerAndKeyboardSelectionLetGlassThroughWithoutFadingContent() throws {
    for dark in [false, true] {
      let (window, editor) = makeEditor(dark: dark)
      defer { editor.dismissActiveSession() }
      let rows = actionRows(editor)
      let highlight = try XCTUnwrap(descendants(editor).compactMap {
        $0 as? RadiusNativeOmniboxSelectionHighlight
      }.first)
      let frames = rows.map(\.frame)
      let usesGlass = !NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
        && !NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
      let expectedAlpha: CGFloat = usesGlass ? (dark ? 0.30 : 0.38) : 1
      XCTAssertEqual(try XCTUnwrap(highlight.layer?.backgroundColor).alpha, expectedAlpha, accuracy: 0.001)
      let hover = try XCTUnwrap(NSEvent.enterExitEvent(with: .mouseEntered, location: .zero,
        modifierFlags: [], timestamp: 1, windowNumber: window.windowNumber, context: nil,
        eventNumber: 1, trackingNumber: 1, userData: nil))
      rows[1].mouseEntered(with: hover)
      XCTAssertEqual(editor.debugSelectedIndex, 1)
      XCTAssertEqual(try XCTUnwrap(highlight.layer?.backgroundColor).alpha, expectedAlpha, accuracy: 0.001)
      rows[1].mouseExited(with: try XCTUnwrap(NSEvent.enterExitEvent(with: .mouseExited, location: .zero,
        modifierFlags: [], timestamp: 2, windowNumber: window.windowNumber, context: nil,
        eventNumber: 2, trackingNumber: 1, userData: nil)))
      XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.moveUp(_:))))
      XCTAssertEqual(editor.debugSelectedIndex, 0)
      XCTAssertEqual(try XCTUnwrap(highlight.layer?.backgroundColor).alpha, expectedAlpha, accuracy: 0.001)
      XCTAssertEqual(try XCTUnwrap(rows[1].layer?.backgroundColor).alpha, 0)
      XCTAssertEqual(rows.map(\.frame), frames)
      for row in rows {
        XCTAssertEqual(row.layer?.backgroundColor?.alpha, 0, "Only one shared highlight paints the selection")
        XCTAssertEqual(row.alphaValue, 1, "Only the fill is translucent, not text or icons")
        XCTAssertTrue(row.subviews.allSatisfy { $0.alphaValue == 1 })
        XCTAssertTrue(row.hitTest(CGPoint(x: row.frame.midX, y: row.frame.midY)) === row)
      }
      XCTAssertTrue(editor.debugTextFieldIsFirstResponder)
      editor.debugReplaceText("example")
      XCTAssertTrue(editor.update(.init(suggestions: [
        .init(id: "result", title: "Example", url: "https://example.test")
      ])))
      let result = try XCTUnwrap(actionRows(editor).first)
      XCTAssertEqual(result.layer?.backgroundColor?.alpha, 0)
      XCTAssertFalse(highlight.isHidden)
      XCTAssertEqual(try XCTUnwrap(highlight.layer?.backgroundColor).alpha, expectedAlpha, accuracy: 0.001,
        "Search results and default actions share the same glass highlight")
      XCTAssertFalse(window.isVisible)
    }
  }

  func testEveryEmptySearchActionHasAPassiveRoundedIconBackgroundWithoutMovingContent() throws {
    for dark in [false, true] {
      let (window, editor) = makeEditor(dark: dark, grouped: true)
      defer { editor.dismissActiveSession() }
      let rows = actionRows(editor)
      XCTAssertEqual(rows.count, 3)
      for (index, row) in rows.enumerated() {
        let background = try XCTUnwrap(row.subviews.first {
          $0.accessibilityIdentifier() == "radius.omnibar.action-icon-background"
        })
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
        if index > 0 {
          XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.moveDown(_:))))
          XCTAssertEqual(editor.debugSelectedIndex, index)
          XCTAssertEqual(background.frame, frame)
          XCTAssertNotEqual(background.layer?.backgroundColor, paint)
        }
        editor.debugSetCommandHeld(true)
        XCTAssertEqual(background.frame, frame)
      }
      XCTAssertFalse(window.isVisible)
    }
  }

  func testEveryActionIconAndBoundShortcutHasAMatchingPassiveGrayTile() throws {
    let actions: [RadiusNativeOmniboxSuggestion] = [
      .init(id: "close", title: "Close Tab", type: "radius-command", affordance: "⌘W", actionId: "tabs.close"),
      .init(id: "restore", title: "Reopen Closed Tab", type: "radius-command", affordance: "⇧⌘T", actionId: "tabs.reopen-closed"),
      .init(id: "next", title: "Next Tab", type: "radius-command", affordance: "⇧⌘]", actionId: "tabs.next"),
      .init(id: "previous", title: "Previous Tab", type: "radius-command", affordance: "⇧⌘[", actionId: "tabs.previous"),
      .init(id: "left", title: "Add Left Split", type: "radius-command", actionId: "tabs.split-left"),
      .init(id: "right", title: "Add Right Split", type: "radius-command", affordance: "⌘D", actionId: "tabs.split-right"),
      .init(id: "custom", title: "Open Dashboard", type: "radius-command", affordance: "⌃⌥⇧⌘D", actionId: "custom.dashboard"),
      .init(id: "profile", title: "Switch to Profile 9", type: "radius-command", affordance: "⌃9",
        actionId: "profiles.switch-9", actionDisabledReason: "This profile does not exist."),
    ]
    for dark in [false, true] {
      for width in [320.0, 720.0] {
        let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 900, height: 650),
          styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        defer { window.close() }
        let editor = RadiusNativeOmniboxEditorView(frame: .zero)
        editor.commandPalette = true
        window.contentView?.addSubview(editor)
        XCTAssertTrue(editor.show(request: .init(promptId: "accessories",
          anchorRect: .init(x: 40, y: 40, width: width, height: 456), initialValue: "",
          accentColor: "#8F8DFF", appearance: dark ? "dark" : "light", actions: actions,
          actionsTabEnabled: true, initialActionsMode: true), onInput: { _ in }, onResolve: { _ in }))
        editor.layoutSubtreeIfNeeded()
        let rows = actionRows(editor)
        XCTAssertEqual(rows.count, actions.count)
        for (row, action) in zip(rows, actions) {
          let iconTile = try XCTUnwrap(row.subviews.first {
            $0.accessibilityIdentifier() == "radius.omnibar.action-icon-background"
          })
          let shortcutTile = try XCTUnwrap(row.subviews.first {
            $0.accessibilityIdentifier() == "radius.omnibar.action-shortcut-background"
          })
          XCTAssertFalse(iconTile.isHidden, action.id)
          XCTAssertEqual(iconTile.frame.size, CGSize(width: 24, height: 24))
          XCTAssertEqual(shortcutTile.isHidden, action.affordance == nil, action.id)
          let icon = try XCTUnwrap(row.subviews.compactMap { $0 as? NSImageView }.first)
          let optics = RadiusNativeActionIconOptics.forSymbol(RadiusNativeActionIcons.symbol(for: action.actionId))
          XCTAssertEqual(icon.frame.size, CGSize(width: 20 * optics.scale, height: 20 * optics.scale))
          XCTAssertEqual(icon.frame.midX, iconTile.frame.midX)
          XCTAssertEqual(icon.frame.midY, iconTile.frame.midY)
          let title = try XCTUnwrap(row.subviews.compactMap { $0 as? NSTextField }.first {
            $0.stringValue == action.title
          })
          XCTAssertEqual(title.frame.minX, 44)
          for tile in [iconTile, shortcutTile] where !tile.isHidden {
            XCTAssertFalse(tile.isAccessibilityElement())
            XCTAssertFalse(tile.acceptsFirstResponder)
            XCTAssertEqual(tile.layer?.cornerRadius, 5)
            XCTAssertTrue(row.bounds.contains(tile.frame))
            let color = try XCTUnwrap(NSColor(cgColor: try XCTUnwrap(tile.layer?.backgroundColor))?.usingColorSpace(.sRGB))
            XCTAssertEqual(color.redComponent, color.greenComponent, accuracy: 0.001)
            XCTAssertEqual(color.greenComponent, color.blueComponent, accuracy: 0.001)
            XCTAssertGreaterThan(color.alphaComponent, 0)
            XCTAssertLessThan(color.alphaComponent, 0.3)
            let point = row.convert(NSPoint(x: tile.frame.midX, y: tile.frame.midY), to: row.superview)
            XCTAssertTrue(row.hitTest(point) === row)
          }
          if let shortcut = action.affordance {
            let hint = try XCTUnwrap(row.subviews.compactMap { $0 as? NSTextField }.first { $0.stringValue == shortcut })
            XCTAssertEqual(shortcutTile.layer?.backgroundColor, iconTile.layer?.backgroundColor)
            XCTAssertEqual(shortcutTile.frame.height, 24)
            XCTAssertEqual(shortcutTile.frame.midY, row.bounds.midY)
            XCTAssertEqual(shortcutTile.frame.maxX, row.bounds.maxX - 16)
            XCTAssertEqual(hint.frame, shortcutTile.frame)
            XCTAssertEqual(shortcutTile.frame.width,
              RadiusNativeOmniboxShortcutMetrics.width(for:
                RadiusNativeOmniboxShortcutLabel.measuredWidth(shortcut, font: try XCTUnwrap(hint.font))))
            try assertCenteredInk(hint, in: shortcutTile)
            XCTAssertLessThanOrEqual(title.frame.maxX + 12, shortcutTile.frame.minX)
            XCTAssertTrue(row.accessibilityLabel()?.contains(shortcut) == true)
          }
        }
        let frames = rows.map { $0.subviews.map(\.frame) }
        editor.debugMoveSelection(by: 1)
        editor.layoutSubtreeIfNeeded()
        XCTAssertEqual(rows.map { $0.subviews.map(\.frame) }, frames, "Selection must not resize accessories")
        editor.debugSetCommandHeld(true)
        XCTAssertEqual(rows.map { $0.subviews.map(\.frame) }, frames)
        XCTAssertTrue(editor.debugTextFieldIsFirstResponder)
        try render(editor, name: "action-accessories-\(dark ? "dark" : "light")-\(Int(width))")
        XCTAssertFalse(window.isVisible)
      }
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
