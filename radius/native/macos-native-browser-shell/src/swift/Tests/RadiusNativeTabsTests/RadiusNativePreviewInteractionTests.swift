import AppKit
import XCTest

@testable import RadiusNativeTabs

@MainActor
final class RadiusNativePreviewInteractionTests: XCTestCase {
  private func isolatedScreen() throws -> NSScreen {
    guard let displayID = ProcessInfo.processInfo.environment["CODEX_VIRTUAL_DISPLAY_ID"].flatMap(UInt32.init) else {
      throw XCTSkip("Run under macos-virtual-display-lab to present native UI off the physical display")
    }
    return try XCTUnwrap(NSScreen.screens.first {
      ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == displayID
    })
  }

  private func request() throws -> RadiusNativeSplitMenuRequest {
    let tabs = (1...14).map { ["tabId": $0, "title": "Tab \($0)"] as [String: Any] }
    return try JSONDecoder().decode(RadiusNativeSplitMenuRequest.self,
      from: JSONSerialization.data(withJSONObject: [
        "anchorRect": ["x": 0, "y": 0, "width": 24, "height": 24],
        "tabs": tabs, "includeNewTabItem": true]))
  }

  func testSplitMenuUsesAppKitHighlightingForDirectOverflowAndNewTabItems() throws {
    let session = RadiusNativeSplitMenuSession(promptId: "hover-test", request: try request(),
      sourceView: NSView(), onPreview: { _ in }, onResolve: { _ in })
    let menu = session.buildMenu()
    let items = menu.items + menu.items.flatMap { $0.submenu?.items ?? [] }
    let actions = items.filter { $0.action != nil && $0.submenu == nil }
    XCTAssertEqual(actions.count, 15)
    for item in actions {
      XCTAssertNil(item.view, "\(item.title) must retain native menu tracking, selection and highlighting")
      XCTAssertNotNil(item.image)
      XCTAssertNotNil(item.identifier)
    }
  }

  func testSplitMenuHighlightPublishesOnePreviewAndClearsOnExit() throws {
    var previews: [Int?] = []
    let session = RadiusNativeSplitMenuSession(promptId: "hover-preview", request: try request(),
      sourceView: NSView(), onPreview: { previews.append($0.tabId) }, onResolve: { _ in })
    let menu = session.buildMenu()
    let first = try XCTUnwrap(menu.items.first { $0.title == "Tab 1" })
    let overflow = try XCTUnwrap(menu.items.first { $0.submenu != nil }?.submenu)
    let last = try XCTUnwrap(overflow.items.last)
    session.menu(menu, willHighlight: first)
    session.menu(menu, willHighlight: first)
    session.menu(overflow, willHighlight: last)
    session.menu(menu, willHighlight: nil)
    session.menuDidClose(menu)
    XCTAssertEqual(previews, [1, 14, nil])
  }

  func testPreviewPanelOwnsMouseMovesWithoutTakingKeyboardFocus() throws {
    let screen = try isolatedScreen()
    let foreground = NSWorkspace.shared.frontmostApplication?.processIdentifier
    let owner = NSPanel(contentRect: CGRect(x: screen.frame.minX + 40, y: screen.frame.minY + 40,
      width: 800, height: 600), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    owner.isReleasedWhenClosed = false
    owner.hidesOnDeactivate = false
    defer { owner.close() }
    XCTAssertTrue(screen.frame.contains(owner.frame))
    let source = try XCTUnwrap(owner.contentView)
    let request = try JSONDecoder().decode(RadiusNativeTabHoverCardRequest.self,
      from: Data("""
        {"anchorRect":{"x":20,"y":40,"width":180,"height":32},
         "coordinateSpace":"view","title":"Preview","url":"https://preview.test"}
        """.utf8))
    let keyWindow = NSApp.keyWindow
    let session = RadiusNativeTabHoverCardSession(promptId: "pointer-isolation", request: request,
      sourceView: source, onEvent: { _ in })
    defer { session.dismiss() }
    XCTAssertTrue(session.present())
    let panel = try XCTUnwrap(owner.childWindows?.first)
    XCTAssertTrue(panel.acceptsMouseMovedEvents, "Mouse movement must belong to the preview, not the page behind it")
    XCTAssertFalse(panel.ignoresMouseEvents)
    XCTAssertTrue(screen.frame.contains(panel.frame))
    XCTAssertTrue(NSApp.keyWindow === keyWindow)
    XCTAssertEqual(NSWorkspace.shared.frontmostApplication?.processIdentifier, foreground)
    XCTAssertTrue(session.dismiss())
    XCTAssertTrue(owner.childWindows?.isEmpty ?? true)
  }

  func testPresentedSplitMenuHighlightsAndResolvesSelectionExactlyOnce() throws {
    let screen = try isolatedScreen()
    let foreground = NSWorkspace.shared.frontmostApplication?.processIdentifier
    let owner = NSPanel(contentRect: CGRect(x: screen.frame.minX + 40, y: screen.frame.minY + 100,
      width: 800, height: 700), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    owner.isReleasedWhenClosed = false; owner.hidesOnDeactivate = false
    defer { owner.close() }
    XCTAssertTrue(screen.frame.contains(owner.frame))
    let source = NSView(frame: CGRect(x: 300, y: 600, width: 24, height: 24))
    try XCTUnwrap(owner.contentView).addSubview(source)
    owner.orderFront(nil)
    var responses: [RadiusNativeSplitMenuResponse] = []
    var previews: [Int?] = []
    let session = RadiusNativeSplitMenuSession(promptId: "real-menu", request: try request(),
      sourceView: source, onPreview: { previews.append($0.tabId) }, onResolve: { responses.append($0) })
    var highlighted = false
    var timer: Timer?
    let observer = NotificationCenter.default.addObserver(forName: NSMenu.didBeginTrackingNotification,
      object: nil, queue: .main) { notification in
      MainActor.assumeIsolated {
        guard let menu = notification.object as? NSMenu, menu.title == "Split with tab" else { return }
        var tick = 0
        timer = Timer(timeInterval: 0.05, repeats: true) { timer in
          MainActor.assumeIsolated {
            tick += 1
            if tick == 1 {
              let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [],
                timestamp: 0, windowNumber: owner.windowNumber, context: nil,
                characters: "\u{f701}", charactersIgnoringModifiers: "\u{f701}", isARepeat: false, keyCode: 125)!
              // Process-local queue only; never synthesize a global keypress.
              NSApp.postEvent(event, atStart: false)
            } else if let item = menu.highlightedItem, item.title == "Tab 1" {
              highlighted = item.isHighlighted && item.view == nil
              timer.invalidate()
              menu.performActionForItem(at: menu.index(of: item))
            } else if tick >= 20 {
              timer.invalidate(); session.dismiss()
            }
          }
        }
        RunLoop.main.add(timer!, forMode: .eventTracking)
        RunLoop.main.add(timer!, forMode: .default)
      }
    }
    defer { NotificationCenter.default.removeObserver(observer); timer?.invalidate(); session.dismiss() }
    session.present()
    XCTAssertTrue(highlighted, "AppKit must visibly highlight the selected tab row in its real menu loop")
    XCTAssertTrue(previews.contains(1))
    XCTAssertEqual(responses, [.init(action: .select, tabId: 1)])
    XCTAssertNil(previews.last ?? nil)
    XCTAssertFalse(session.dismiss())
    XCTAssertEqual(NSWorkspace.shared.frontmostApplication?.processIdentifier, foreground)
  }
}
