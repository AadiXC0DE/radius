import AppKit
import XCTest
@testable import RadiusNativeTabs

/// Exercise the actual attached sidebar row without showing a window or
/// sending global input. Optional images contain only test-owned native views.
@MainActor
final class RadiusNativeNewTabButtonTests: XCTestCase {
  private func withButton(dark: Bool = false, split: Bool = false,
    _ body: (NSView, NSView, RadiusNativeTabRowView, NSWindow, () -> [String], RadiusNativeBrowserShellController) throws -> Void
  ) throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 600),
      styleMask: [.borderless], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    defer { window.close() }
    let canvas = try XCTUnwrap(window.contentView)
    let source = NSView(frame: canvas.bounds)
    canvas.addSubview(source)
    let suite = "NewTabButtonTests.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    var actions: [String] = []
    let controller = RadiusNativeBrowserShellController(sourceView: source,
      state: .init(shellId: "new-tab-button", dark: dark, activeTabId: 1, sidebarWidth: 320,
        singlePaneLayout: .init(enabled: !split, targetWebContentsId: split ? nil : 1),
        splitPaneToolbars: split ? [
          .init(presentationRevision: 1, cellId: "one", tabId: 1,
            addressBarPresentation: .init(tabId: 1, url: "radius://terminal")),
          .init(presentationRevision: 1, cellId: "two", tabId: 2,
            addressBarPresentation: .init(tabId: 2, url: "radius://terminal")),
        ] : [],
        tabs: [.init(tabId: 1, title: "Selected test tab", active: true),
          .init(tabId: 2, title: "Other tab")],
        splitLayout: .init(slots: [.init(id: "slot", root: split
          ? .split(id: "split", axis: .horizontal,
            children: [.leaf(id: "one", tabId: 1), .leaf(id: "two", tabId: 2)], sizes: [0.5, 0.5])
          : .leaf(id: "one", tabId: 1))], activeSlotId: "slot", focusedCellId: "one")),
      intentHandler: { if let action = $0["action"] as? String { actions.append(action) } },
      sidebarPreferenceStore: .init(defaults: defaults),
      chatPanelPreferenceStore: .init(defaults: defaults))
    controller.debugSetReducedMotion(true)
    XCTAssertTrue(controller.attach())
    defer { controller.detach() }
    canvas.layoutSubtreeIfNeeded()
    func descendants(_ view: NSView) -> [NSView] {
      view.subviews.flatMap { [$0] + descendants($0) }
    }
    let views = descendants(canvas)
    let button = try XCTUnwrap(views.first {
      $0.accessibilityIdentifier() == "radius.native-shell.new-tab"
    })
    let background = try XCTUnwrap(button.subviews.first)
    let selectedTab = try XCTUnwrap(views.compactMap { $0 as? RadiusNativeTabRowView }.first {
      $0.item.kind == .tab && $0.item.active
    })
    try body(button, background, selectedTab, window, { actions }, controller)
    XCTAssertFalse(window.isVisible)
  }

  func testIdleIsTransparentAndHoverUsesTheThemeInBothAppearances() throws {
    for dark in [false, true] {
      try withButton(dark: dark) { button, background, selectedTab, _, _, _ in
        XCTAssertEqual(background.layer?.backgroundColor?.alpha, 0,
          "New Tab is an action, not a permanently selected tab.")
        let selectedPaint = selectedTab.subviews.map { $0.layer?.backgroundColor }
        let frame = button.frame
        for hovered in [false, true, false] {
          if hovered { button.mouseEntered(with: NSEvent()) }
          else { button.mouseExited(with: NSEvent()) }
          button.layoutSubtreeIfNeeded()
          let color = RadiusNativeTabAppearance.radiusDefaults.hoverSurface(dark: dark)
          let expected = hovered ? NSColor(srgbRed: color.red, green: color.green,
            blue: color.blue, alpha: color.alpha) : .clear
          XCTAssertEqual(background.layer?.backgroundColor, expected.cgColor)
          XCTAssertEqual(button.frame, frame)
          XCTAssertEqual(selectedTab.subviews.map { $0.layer?.backgroundColor }, selectedPaint)
          if let directory = ProcessInfo.processInfo.environment["RADIUS_NEW_TAB_BUTTON_IMAGES"] {
            let name = "\(dark ? "dark" : "light")-\(hovered ? "hover" : "idle").png"
            let url = URL(fileURLWithPath: directory).appendingPathComponent(name)
            if !FileManager.default.fileExists(atPath: url.path) {
              let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil,
                pixelsWide: Int(button.bounds.width) * 2, pixelsHigh: Int(button.bounds.height) * 2,
                bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
              bitmap.size = button.bounds.size
              button.cacheDisplay(in: button.bounds, to: bitmap)
              let png = try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
              try png.write(to: url, options: .withoutOverwriting)
            }
          }
        }
      }
    }
  }

  func testRepeatedHoverClickAndAccessibilityPressDoNotLatchTheBackground() throws {
    try withButton { button, background, _, _, actions, _ in
      XCTAssertEqual(button.accessibilityRole(), .button)
      XCTAssertEqual(button.accessibilityLabel(), "New tab")
      for _ in 0..<5 {
        button.mouseEntered(with: NSEvent())
        XCTAssertGreaterThan(try XCTUnwrap(background.layer?.backgroundColor?.alpha), 0)
        button.mouseUp(with: NSEvent())
        button.mouseExited(with: NSEvent())
        XCTAssertEqual(background.layer?.backgroundColor?.alpha, 0)
      }
      XCTAssertEqual(actions(), Array(repeating: "new-tab", count: 5))
      XCTAssertTrue(button.accessibilityPerformPress())
      XCTAssertEqual(actions(), Array(repeating: "new-tab", count: 6))
      XCTAssertEqual(background.layer?.backgroundColor?.alpha, 0)
    }
  }

  func testHideAndDetachClearTheTransientHover() throws {
    try withButton { button, background, _, _, _, _ in
      button.mouseEntered(with: NSEvent())
      button.viewDidHide()
      XCTAssertEqual(background.layer?.backgroundColor?.alpha, 0)
      button.mouseEntered(with: NSEvent())
      button.removeFromSuperview()
      XCTAssertEqual(background.layer?.backgroundColor?.alpha, 0)
    }
  }

  private func editor(in view: NSView) throws -> RadiusNativeOmniboxEditorView {
    func descendants(_ view: NSView) -> [NSView] {
      view.subviews.flatMap { [$0] + descendants($0) }
    }
    return try XCTUnwrap(descendants(view).compactMap { $0 as? RadiusNativeOmniboxEditorView }.first)
  }

  private func request(_ id: String, split: Bool = false, value: String = "", tabId: Int = 1) -> RadiusNativeOmniboxShowRequest {
    .init(promptId: id, targetTabId: tabId, targetCellId: split ? "one" : nil,
      sourceNativeLayoutRevision: 0,
      anchorRect: .init(x: 0, y: 0, width: 720, height: 200), initialValue: value,
      suggestions: [
        .init(id: "terminal", title: "New Terminal", paletteAction: "new-terminal", type: "radius-action"),
        .init(id: "chat", title: "New Chat", paletteAction: "new-chat", type: "radius-action"),
      ])
  }

  func testOpenPaletteFillSurvivesPointerExitTypingAndResizeThenEscapeClearsIt() throws {
    for dark in [false, true] {
      for split in [false, true] {
        try withButton(dark: dark, split: split) { button, background, selectedTab, window, _, controller in
          let editor = try editor(in: XCTUnwrap(window.contentView))
          let color = RadiusNativeTabAppearance.radiusDefaults.activeSurface(dark: dark)
          let expected = NSColor(srgbRed: color.red, green: color.green, blue: color.blue, alpha: color.alpha).cgColor
          let selectedPaint = selectedTab.subviews.map { $0.layer?.backgroundColor }
          let frame = button.frame
          var responses: [RadiusNativeOmniboxResponse] = []
          for index in 0..<3 {
            let id = "open-\(index)"
            XCTAssertTrue(controller.showOmnibox(request: request(id, split: split,
              value: index == 0 ? "" : "https://example.test/"),
              inputHandler: { _ in }, resolveHandler: { responses.append($0) }))
            XCTAssertEqual(background.layer?.backgroundColor, expected)
            button.mouseEntered(with: NSEvent())
            button.mouseExited(with: NSEvent())
            XCTAssertEqual(background.layer?.backgroundColor, expected)
            XCTAssertTrue(controller.replaceOmniboxTextForTest(promptId: id, value: "typed search"))
            XCTAssertTrue(controller.updateOmnibox(.init(suggestions: [.init(id: "search", title: "Search result")])))
            XCTAssertEqual(background.layer?.backgroundColor, expected)
            XCTAssertTrue(controller.replaceOmniboxTextForTest(promptId: id, value: ""))
            window.setContentSize(.init(width: 1000 + index * 10, height: 600))
            window.contentView?.layoutSubtreeIfNeeded()
            XCTAssertEqual(background.layer?.backgroundColor, expected)
            XCTAssertEqual(button.frame, frame)
            XCTAssertEqual(selectedTab.subviews.map { $0.layer?.backgroundColor }, selectedPaint)
            XCTAssertFalse(controller.hideOmnibox(promptId: "stale"))
            XCTAssertEqual(background.layer?.backgroundColor, expected)
            if index == 0, let directory = ProcessInfo.processInfo.environment["RADIUS_NEW_TAB_BUTTON_IMAGES"] {
              try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
              let bitmap = try XCTUnwrap(button.bitmapImageRepForCachingDisplay(in: button.bounds))
              button.cacheDisplay(in: button.bounds, to: bitmap)
              try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to:
                URL(fileURLWithPath: directory).appendingPathComponent("\(dark ? "dark" : "light")-\(split ? "split" : "single")-palette.png"))
            }
            XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.cancelOperation(_:))))
            XCTAssertEqual(responses.count, index + 1)
            XCTAssertEqual(responses.last?.action, "dismiss")
            XCTAssertEqual(background.layer?.backgroundColor?.alpha, 0)
          }
          XCTAssertFalse(controller.showOmnibox(request: request("wrong-target", split: split, tabId: 999),
            inputHandler: { _ in }, resolveHandler: { _ in XCTFail("Rejected show must not resolve") }))
          XCTAssertEqual(background.layer?.backgroundColor?.alpha, 0)
        }
      }
    }
  }

  func testReplacementSubmitOutsideClickAndDetachReleaseThePaletteFill() throws {
    try withButton { button, background, _, window, _, controller in
      let editor = try editor(in: XCTUnwrap(window.contentView))
      var responses: [RadiusNativeOmniboxResponse] = []
      @MainActor func show(_ id: String) {
        XCTAssertTrue(controller.showOmnibox(request: request(id), inputHandler: { _ in },
          resolveHandler: { responses.append($0) }))
        XCTAssertEqual(background.layer?.backgroundColor?.alpha, 1)
      }
      show("first")
      show("replacement")
      XCTAssertEqual(responses.count, 1)
      XCTAssertFalse(controller.hideOmnibox(promptId: "first"))
      XCTAssertEqual(background.layer?.backgroundColor?.alpha, 1)
      editor.debugSubmit(commandHeld: true)
      XCTAssertEqual(responses.last?.action, "submit")
      XCTAssertEqual(responses.last?.selectedSuggestion?.id, "terminal")
      XCTAssertEqual(background.layer?.backgroundColor?.alpha, 0)

      show("click")
      func descendants(_ view: NSView) -> [NSView] {
        view.subviews.flatMap { [$0] + descendants($0) }
      }
      let chat = try XCTUnwrap(descendants(editor).first {
        $0.accessibilityIdentifier() == "radius.omnibar.suggestion.chat"
      })
      let click = try XCTUnwrap(NSEvent.mouseEvent(with: .leftMouseDown,
        location: chat.convert(.init(x: 30, y: chat.bounds.midY), to: nil),
        modifierFlags: [], timestamp: 1, windowNumber: window.windowNumber,
        context: nil, eventNumber: 1, clickCount: 1, pressure: 1))
      chat.mouseDown(with: click)
      XCTAssertEqual(responses.last?.selectedSuggestion?.id, "chat")
      XCTAssertEqual(background.layer?.backgroundColor?.alpha, 0)

      show("outside")
      let event = try XCTUnwrap(NSEvent.mouseEvent(with: .leftMouseDown,
        location: .init(x: 990, y: 5), modifierFlags: [], timestamp: 1,
        windowNumber: window.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: 1))
      _ = editor.preparePointerEventForDispatch(event)
      XCTAssertFalse(editor.isSessionActive)
      XCTAssertEqual(background.layer?.backgroundColor?.alpha, 0)

      show("hide")
      button.mouseEntered(with: NSEvent())
      XCTAssertTrue(controller.hideOmnibox(promptId: "hide"))
      XCTAssertEqual(background.layer?.backgroundColor?.alpha, 0.5, "Dismissal retains only genuine hover")
      button.mouseExited(with: NSEvent())
      XCTAssertEqual(background.layer?.backgroundColor?.alpha, 0)
      show("detach")
      controller.detach()
      XCTAssertFalse(editor.isSessionActive)
      XCTAssertEqual(background.layer?.backgroundColor?.alpha, 0)
    }
  }
}
