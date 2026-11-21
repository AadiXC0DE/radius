import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeOmniboxDialogFocusTests: XCTestCase {
  private func fixture(
    _ body: (NSWindow, RadiusNativeBrowserShellController, RadiusNativeBrowserShellState) throws -> Void
  ) throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1100, height: 760),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let content = try XCTUnwrap(window.contentView)
    let suite = "OmniboxDialogFocus.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let state = RadiusNativeBrowserShellState(shellId: "dialog-focus", activeTabId: 1,
      sidebarWidth: 250, singlePaneLayout: .init(enabled: true, targetWebContentsId: 1),
      tabs: [.init(tabId: 1, title: "Example", url: "https://example.test", active: true)])
    let controller = RadiusNativeBrowserShellController(sourceView: content, state: state,
      intentDelivery: .legacyJSON { _ in }, sidebarPreferenceStore: .init(defaults: defaults))
    XCTAssertTrue(controller.attach())
    defer { controller.detach() }
    try body(window, controller, state)
    XCTAssertFalse(window.isVisible, "Only hidden windows and process-local input are used")
  }

  private func showPalette(_ controller: RadiusNativeBrowserShellController,
    state: RadiusNativeBrowserShellState, resolve: @escaping (RadiusNativeOmniboxResponse) -> Void
  ) {
    XCTAssertTrue(controller.showOmnibox(request: .init(promptId: "palette",
      targetTabId: 1, sourceNativeLayoutRevision: state.nativeLayoutRevision,
      anchorRect: .init(x: 80, y: 80, width: 720, height: 456),
      initialValue: "do not submit", selectInitialText: false),
      inputHandler: { _ in }, resolveHandler: resolve))
    XCTAssertTrue(controller.omniboxDiagnosticsForTest().textFieldIsFirstResponder)
  }

  private func assertHandoff(_ responses: [RadiusNativeOmniboxResponse]) throws {
    XCTAssertEqual(responses.count, 1)
    let response = try XCTUnwrap(responses.first)
    XCTAssertEqual(response.action, "dismiss")
    let json = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(response)) as? [String: Any])
    XCTAssertEqual(json["restorePageFocus"] as? Bool, false,
      "The asynchronous renderer response must not restore page focus over the dialog")
  }

  private func press(_ code: UInt16, in window: NSWindow) throws {
    let event = try XCTUnwrap(NSEvent.keyEvent(with: .keyDown, location: .zero,
      modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber, context: nil,
      characters: code == 36 ? "\r" : "\u{1b}", charactersIgnoringModifiers: "",
      isARepeat: false, keyCode: code))
    // Route through the actual responder, not directly to the intended dialog.
    try XCTUnwrap(window.firstResponder).keyDown(with: event)
  }

  private func drainPendingFocus() {
    let drained = expectation(description: "queued palette focus completed")
    DispatchQueue.main.async { drained.fulfill() }
    wait(for: [drained], timeout: 2)
  }

  func testPasswordDialogOwnsReturnAndEscapeAfterPaletteHandoff() throws {
    for code: UInt16 in [36, 53] {
      try fixture { window, controller, state in
        var responses: [RadiusNativeOmniboxResponse] = []
        var decisions: [RadiusNativePasswordSavePromptDecision] = []
        showPalette(controller, state: state) { responses.append($0) }
        let request = try JSONDecoder().decode(RadiusNativePasswordSavePromptRequest.self,
          from: Data(#"{"host":"example.test","appearance":"light"}"#.utf8))
        XCTAssertTrue(controller.showPasswordSavePrompt(promptId: "password", request: request) {
          decisions.append($0)
        })
        XCTAssertFalse(controller.omniboxDiagnosticsForTest().active)
        drainPendingFocus()
        XCTAssertEqual((window.firstResponder as? NSView)?.accessibilityIdentifier(),
          "radius.password-save-prompt.swift")
        try press(code, in: window)
        XCTAssertEqual(decisions, [code == 36 ? .save : .decline])
        XCTAssertFalse(controller.hidePasswordSavePrompt(promptId: "password"))
        try assertHandoff(responses)
      }
    }
  }

  func testChooserOwnsEscapeAfterPaletteHandoffAndCanRepeat() throws {
    try fixture { window, controller, state in
      for _ in 0..<3 {
        var responses: [RadiusNativeOmniboxResponse] = []
        var decisions: [RadiusNativeChooserDialogResponse] = []
        showPalette(controller, state: state) { responses.append($0) }
        let request = try JSONDecoder().decode(RadiusNativeChooserDialogRequest.self,
          from: Data(#"{"kind":"usb-device","origin":"https://devices.example.test","devices":[{"deviceId":"usb-1","name":"Radius Device"}]}"#.utf8))
        XCTAssertTrue(controller.showChooserDialog(promptId: "chooser", request: request) {
          decisions.append($0)
        })
        XCTAssertFalse(controller.omniboxDiagnosticsForTest().active)
        drainPendingFocus()
        XCTAssertEqual((window.firstResponder as? NSView)?.accessibilityIdentifier(),
          "radius.chooser-dialog.swift")
        try press(53, in: window)
        XCTAssertEqual(decisions, [.cancel])
        XCTAssertFalse(controller.hideChooserDialog(promptId: "chooser"))
        try assertHandoff(responses)
      }
    }
  }

  func testUnpresentableDialogsDoNotReleasePaletteFocus() throws {
    try fixture { window, controller, state in
      var responses: [RadiusNativeOmniboxResponse] = []
      showPalette(controller, state: state) { responses.append($0) }
      let root = try XCTUnwrap(window.contentView)
      let passwordRequest = try JSONDecoder().decode(RadiusNativePasswordSavePromptRequest.self,
        from: Data(#"{"host":"example.test"}"#.utf8))
      let password = RadiusNativePasswordSavePromptSession(promptId: "password", request: passwordRequest,
        rootView: root, overlayFrame: .init(x: 0, y: 0, width: 1, height: 1), onResolve: { _ in })
      let chooserRequest = try JSONDecoder().decode(RadiusNativeChooserDialogRequest.self,
        from: Data(#"{"kind":"usb-device","origin":"https://devices.example.test","devices":[]}"#.utf8))
      let chooser = RadiusNativeChooserDialogSession(promptId: "chooser", request: chooserRequest,
        rootView: root, overlayFrame: .init(x: 0, y: 0, width: 1, height: 1), onResolve: { _ in })
      var handoffs = 0
      let handoff = {
        handoffs += 1
        _ = controller.hideOmnibox(promptId: "palette")
      }
      XCTAssertFalse(password.present(beforePresent: handoff))
      XCTAssertFalse(chooser.present(beforePresent: handoff))
      XCTAssertEqual(handoffs, 0)
      XCTAssertTrue(responses.isEmpty)
      XCTAssertTrue(controller.omniboxDiagnosticsForTest().active)
      XCTAssertTrue(controller.omniboxDiagnosticsForTest().textFieldIsFirstResponder)
    }
  }

  func testOrdinaryPaletteDismissalKeepsDefaultPageFocusRestoration() throws {
    try fixture { _, controller, state in
      var responses: [RadiusNativeOmniboxResponse] = []
      showPalette(controller, state: state) { responses.append($0) }
      XCTAssertTrue(controller.hideOmnibox(promptId: "palette"))
      XCTAssertEqual(responses, [.init(action: "dismiss", value: nil)])
      let response = try XCTUnwrap(responses.first)
      let json = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(response)) as? [String: Any])
      XCTAssertNil(json["restorePageFocus"], "Normal dismissals keep the existing response shape")
    }
  }
}
