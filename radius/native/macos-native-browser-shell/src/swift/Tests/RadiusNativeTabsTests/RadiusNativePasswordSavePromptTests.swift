import AppKit
import Foundation
import XCTest

@testable import RadiusNativeTabs

final class RadiusNativePasswordSavePromptTests: XCTestCase {
  @MainActor
  func testFullShellRoutesPointerToPromptAfterLayoutAndSpaceHostPreparation() throws {
    for retainedSpaceHost in [false, true] {
      let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1100, height: 760),
        styleMask: [.borderless], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      defer { window.close() }
      let content = try XCTUnwrap(window.contentView)
      let suite = "PasswordPromptHitTest.\(UUID().uuidString)"
      let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
      defer { defaults.removePersistentDomain(forName: suite) }
      let state = RadiusNativeBrowserShellState(shellId: "prompt-hit-test", activeTabId: 1,
        sidebarWidth: 250, singlePaneLayout: .init(enabled: true, targetWebContentsId: 1),
        tabs: [.init(tabId: 1, title: "Example", url: "https://example.test", active: true)])
      let controller = RadiusNativeBrowserShellController(sourceView: content, state: state,
        intentDelivery: .legacyJSON { _ in }, sidebarPreferenceStore: .init(defaults: defaults))
      XCTAssertTrue(controller.attach())
      defer { controller.detach() }
      if retainedSpaceHost { XCTAssertTrue(controller.setSpacePresented(true)) }
      let request = try JSONDecoder().decode(RadiusNativePasswordSavePromptRequest.self,
        from: Data(#"{"host":"example.test","appearance":"light"}"#.utf8))
      XCTAssertTrue(controller.showPasswordSavePrompt(promptId: "prompt", request: request, resolveHandler: { _ in }))
      for resized in [false, true] {
        if resized { window.setContentSize(.init(width: 1200, height: 820)) }
        controller.update(state: state, animated: false)
        content.layoutSubtreeIfNeeded()
        for action in ["save", "decline", "never"] {
          let button = try XCTUnwrap(find(action, in: content))
          let point = button.convert(.init(x: button.bounds.midX, y: button.bounds.midY), to: content.superview)
          let hit = content.hitTest(point)
          XCTAssertTrue(hit === button,
            "Expected \(action), got \(String(describing: hit)); retained=\(retainedSpaceHost), resized=\(resized)")
        }
      }
    }
  }

  @MainActor
  private final class Canvas: NSView {
    override var isFlipped: Bool { true }
    override func draw(_ dirtyRect: NSRect) {
      NSColor.windowBackgroundColor.setFill()
      bounds.fill()
    }
  }

  @MainActor
  private func find(_ identifier: String, in view: NSView) -> NSView? {
    if view.accessibilityIdentifier() == "radius.password-save-prompt.\(identifier)" { return view }
    return view.subviews.lazy.compactMap { self.find(identifier, in: $0) }.first
  }

  @MainActor
  private func fixture(dark: Bool = false, update: Bool = false,
    body: (NSWindow, NSView, RadiusNativePasswordSavePromptSession, () -> [RadiusNativePasswordSavePromptDecision]) throws -> Void
  ) throws {
    let request = try JSONDecoder().decode(RadiusNativePasswordSavePromptRequest.self,
      from: JSONSerialization.data(withJSONObject: ["host": "accounts.example.test",
        "isUpdate": update, "appearance": dark ? "dark" : "light"]))
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 900, height: 700),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let root = Canvas(frame: .init(x: 0, y: 0, width: 900, height: 700))
    root.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    window.contentView = root
    var decisions: [RadiusNativePasswordSavePromptDecision] = []
    let session = RadiusNativePasswordSavePromptSession(promptId: "owned-password-layout", request: request,
      rootView: root, overlayFrame: root.bounds, onResolve: { decisions.append($0) })
    XCTAssertTrue(session.present())
    defer { session.dismiss() }
    try body(window, root, session, { decisions })
    XCTAssertFalse(window.isVisible, "The fixture must never appear on the user's screen")
  }

  @MainActor
  func testRenderedCardReadsTopToBottomInSaveAndUpdateModesAfterResize() throws {
    for dark in [false, true] { for update in [false, true] {
      try fixture(dark: dark, update: update) { _, root, session, _ in
        let overlay = try XCTUnwrap(find("swift", in: root))
        let card = try XCTUnwrap(find("card", in: root))
        let title = try XCTUnwrap(find("title", in: root) as? NSTextField)
        let description = try XCTUnwrap(find("description", in: root))
        let host = try XCTUnwrap(find("host", in: root))
        let buttons = try ["never", "decline", "save"].map { try XCTUnwrap(find($0, in: root)) }
        XCTAssertEqual(title.stringValue, update ? "Update this password?" : "Save this password?")
        for size in [CGSize(width: 900, height: 700), CGSize(width: 503, height: 254)] {
          session.updateOverlayFrame(.init(origin: .zero, size: size))
          root.layoutSubtreeIfNeeded()
          // Compare rendered coordinates in the top-down overlay, not raw card
          // frames: an unflipped card can have correct numbers but reversed UI.
          func visual(_ view: NSView) -> CGRect { view.convert(view.bounds, to: overlay) }
          let frame = visual(card)
          XCTAssertEqual(visual(title).minY - frame.minY, 28)
          XCTAssertLessThan(visual(title).maxY, visual(description).minY)
          XCTAssertLessThan(visual(description).maxY, visual(host).minY)
          for button in buttons {
            XCTAssertTrue(frame.contains(visual(button)))
            XCTAssertLessThan(visual(host).maxY, visual(button).minY)
            XCTAssertEqual(frame.maxY - visual(button).maxY, 24)
          }
          XCTAssertEqual(Set(buttons.map { visual($0).minY }).count, 1)
        }
        if let path = ProcessInfo.processInfo.environment["RADIUS_PASSWORD_LAYOUT_RENDER_DIR"] {
          let crop = card.convert(card.bounds, to: root).insetBy(dx: -12, dy: -12)
          let bitmap = try XCTUnwrap(root.bitmapImageRepForCachingDisplay(in: crop))
          root.cacheDisplay(in: crop, to: bitmap)
          try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
            .write(to: URL(fileURLWithPath: path).appendingPathComponent("\(update ? "update" : "save")-\(dark ? "dark" : "light").png"))
        }
      }
    } }
  }

  @MainActor
  func testVisibleButtonsAndKeyboardPreserveDecisionsAndCleanup() throws {
    let actions: [(String, RadiusNativePasswordSavePromptDecision)] = [
      ("save", .save), ("decline", .decline), ("never", .never),
      ("return", .save), ("escape", .decline), ("outside", .decline),
    ]
    for (action, expected) in actions {
      try fixture { window, root, session, decisions in
        let overlay = try XCTUnwrap(find("swift", in: root))
        if let button = find(action, in: root) as? NSButton {
          let point = button.convert(CGPoint(x: button.bounds.midX, y: button.bounds.midY), to: root)
          XCTAssertTrue(overlay.hitTest(point) === button, "Visible button and click target must agree")
          button.performClick(nil)
        } else if action == "outside" {
          let point = overlay.convert(CGPoint(x: 4, y: 4), to: nil)
          let event = try XCTUnwrap(NSEvent.mouseEvent(with: .leftMouseDown, location: point,
            modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber, context: nil,
            eventNumber: 1, clickCount: 1, pressure: 1))
          overlay.mouseDown(with: event)
        } else {
          let event = try XCTUnwrap(NSEvent.keyEvent(with: .keyDown, location: .zero,
            modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber, context: nil,
            characters: action == "return" ? "\r" : "\u{1b}", charactersIgnoringModifiers: "",
            isARepeat: false, keyCode: action == "return" ? 36 : 53))
          overlay.keyDown(with: event)
        }
        session.debugResolve(.never)
        XCTAssertEqual(decisions(), [expected])
        XCTAssertFalse(session.isVisible)
        XCTAssertNil(find("swift", in: root))
      }
    }
  }

  func testRequestDecodingBoundsUntrustedStrings() throws {
    let request = try JSONDecoder().decode(
      RadiusNativePasswordSavePromptRequest.self,
      from: Data(#"""
      {
        "origin":"https://accounts.example.test/login",
        "host":"accounts.example.test",
        "username":"radius@example.test",
        "isUpdate":true,
        "appearance":"dark"
      }
      """#.utf8)
    )
    XCTAssertEqual(request.host, "accounts.example.test")
    XCTAssertEqual(request.username, "radius@example.test")
    XCTAssertTrue(request.isUpdate)
    XCTAssertEqual(request.appearance, .dark)
  }

  func testCardIsCenteredInTheAuthoritativeBrowserFrame() throws {
    let frame = try XCTUnwrap(RadiusNativePasswordSavePromptLayout.cardFrame(
      in: CGRect(x: 0, y: 0, width: 900, height: 700)
    ))
    XCTAssertEqual(frame, CGRect(x: 222, y: 247, width: 455, height: 206))
    XCTAssertNil(RadiusNativePasswordSavePromptLayout.cardFrame(
      in: CGRect(x: 0, y: 0, width: 490, height: 240)
    ))
  }

  @MainActor
  func testSessionOwnsOverlayLifetimeAndEmitsOneDecision() throws {
    let request = try JSONDecoder().decode(
      RadiusNativePasswordSavePromptRequest.self,
      from: Data(#"""
      {
        "origin":"https://example.test",
        "host":"example.test",
        "username":"user",
        "isUpdate":false,
        "appearance":"light"
      }
      """#.utf8)
    )
    let window = NSWindow(
      contentRect: CGRect(x: 0, y: 0, width: 900, height: 700),
      styleMask: [.borderless],
      backing: .buffered,
      defer: false
    )
    let root = NSView(frame: window.contentView?.bounds ?? .zero)
    window.contentView = root
    var decisions: [RadiusNativePasswordSavePromptDecision] = []
    let session = RadiusNativePasswordSavePromptSession(
      promptId: "prompt-1",
      request: request,
      rootView: root,
      overlayFrame: root.bounds,
      onResolve: { decisions.append($0) }
    )

    XCTAssertTrue(session.present())
    XCTAssertTrue(session.isVisible)
    XCTAssertEqual(session.debugOverlayFrame, root.bounds)
    session.debugResolve(.save)
    session.debugResolve(.never)
    XCTAssertFalse(session.isVisible)
    XCTAssertEqual(decisions, [.save])
  }
}
