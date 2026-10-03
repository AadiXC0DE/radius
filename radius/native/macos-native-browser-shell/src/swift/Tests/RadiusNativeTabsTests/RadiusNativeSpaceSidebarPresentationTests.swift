import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeSpaceSidebarPresentationTests: XCTestCase {
  private final class Time { var value = 0.0 }
  @MainActor private final class Fixture {
    let window: NSWindow
    let controller: RadiusNativeBrowserShellController
    let defaults: UserDefaults
    let suite = "SpaceSidebar.\(UUID().uuidString)"
    var state: RadiusNativeBrowserShellState
    var geometry: RadiusNativeBrowserGeometry?
    var intents: [[String: Any]] = []
    let ownsWindow: Bool
    let time = Time()
    let clock: RadiusRowAnimationClock

    init(id: Int, collapsed: Bool = true, width: Double = 290, window: NSWindow? = nil) throws {
      _ = NSApplication.shared
      ownsWindow = window == nil
      self.window = window ?? NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 720),
        styleMask: [.borderless], backing: .buffered, defer: false)
      self.window.isReleasedWhenClosed = false
      defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
      let time = self.time
      clock = RadiusRowAnimationClock(now: { time.value }, automaticallyDriven: false)
      state = .init(revision: 1, nativeRevision: 1, nativeLayoutRevision: 1,
        shellId: "space-sidebar-\(id)", sidebarCollapsed: collapsed, activeTabId: id,
        sidebarWidth: width, singlePaneLayout: .init(layoutRevision: 1, enabled: true, targetWebContentsId: id),
        tabs: [.init(tabId: id, title: "Space \(id)", url: "https://example.test", active: true)])
      var recordGeometry: ((RadiusNativeBrowserGeometry) -> Void)?
      var recordIntent: (([String: Any]) -> Void)?
      controller = RadiusNativeBrowserShellController(sourceView: try XCTUnwrap(self.window.contentView),
        state: state, intentDelivery: .legacyJSON { recordIntent?($0) },
        geometryHandler: { recordGeometry?($0) }, sidebarPreferenceStore: .init(defaults: defaults),
        motionCoordinator: RadiusTabMotionCoordinator(rowClock: clock))
      recordGeometry = { [weak self] in self?.geometry = $0 }
      recordIntent = { [weak self] in self?.intents.append($0) }
      controller.debugSetReducedMotion(true)
      XCTAssertTrue(controller.attach())
      self.window.contentView?.layoutSubtreeIfNeeded()
      intents = []
    }

    func close() {
      controller.detach()
      XCTAssertFalse(window.isVisible, "No test window may appear on the user's desktop")
      if ownsWindow { window.close() }
      defaults.removePersistentDomain(forName: suite)
    }
  }

  func testLegacyHandoffKeepsInsetSidebarOpenEvenWithReducedMotion() throws {
    let a = try Fixture(id: 1), b = try Fixture(id: 2)
    defer { b.close(); a.close() }
    let viewport = b.geometry?.viewportRect
    XCTAssertTrue(a.controller.revealCollapsedSidebarOverlay())
    let frame = a.controller.debugSidebarFrameInRoot
    XCTAssertFalse(b.controller.transitionSpace(from: a.controller, direction: 1), "Reduced Motion skips paging, not presentation transfer")
    XCTAssertTrue(b.controller.debugCollapsedSidebarOverlayVisible)
    XCTAssertTrue(b.controller.debugFloatingSidebarVisible)
    XCTAssertTrue(b.controller.debugSidebarCollapsed)
    XCTAssertEqual(b.controller.debugSidebarFrameInRoot, frame)
    XCTAssertEqual(b.controller.debugSidebarOpacity, 1)
    XCTAssertEqual(b.geometry?.viewportRect, viewport, "Floating reveal must not reserve page width")
    XCTAssertTrue(b.intents.isEmpty, "Transient reveal is not a tab or pin command")
    b.controller.update(state: b.state, animated: false)
    XCTAssertEqual(b.controller.debugSidebarFrameInRoot, frame, "A renderer refresh must not collapse the inherited overlay")
    XCTAssertTrue(b.controller.debugFloatingSidebarVisible)
  }

  func testRetainedSameWindowHandoffTransfersOverlayBeforeOutgoingCleanup() throws {
    let a = try Fixture(id: 1), b = try Fixture(id: 2, window: a.window)
    defer { b.close(); a.close() }
    XCTAssertTrue(a.controller.setSpacePresented(true))
    XCTAssertTrue(b.controller.setSpacePresented(false))
    XCTAssertTrue(a.controller.revealCollapsedSidebarOverlay())
    let frame = a.controller.debugSidebarFrameInRoot, viewport = b.geometry?.viewportRect
    for _ in 0..<3 {
      XCTAssertTrue(b.controller.presentSpace(from: a.controller, direction: 1))
      XCTAssertEqual(b.controller.debugSidebarFrameInRoot, frame)
      XCTAssertTrue(b.controller.debugFloatingSidebarVisible)
      XCTAssertEqual(b.geometry?.viewportRect, viewport)
      XCTAssertTrue(a.controller.presentSpace(from: b.controller, direction: -1))
      XCTAssertTrue(a.controller.debugFloatingSidebarVisible)
      XCTAssertEqual(a.controller.debugSidebarFrameInRoot, frame)
    }
    XCTAssertTrue(a.intents.isEmpty && b.intents.isEmpty)
  }

  func testStaleDestinationPinAndWidthDoNotChangeThePulledOutFrame() throws {
    let a = try Fixture(id: 1, width: 330), b = try Fixture(id: 2, collapsed: false, width: 220)
    defer { b.close(); a.close() }
    XCTAssertTrue(a.controller.revealCollapsedSidebarOverlay())
    _ = b.controller.transitionSpace(from: a.controller, direction: 1)
    XCTAssertTrue(b.controller.debugSidebarCollapsed)
    XCTAssertTrue(b.controller.debugFloatingSidebarVisible)
    XCTAssertEqual(b.controller.debugSidebarFrameInRoot, a.controller.debugSidebarFrameInRoot)
    XCTAssertNil(b.geometry?.sidebarFrame)
    XCTAssertEqual(b.intents.filter { $0["action"] as? String == "set-sidebar-collapsed" }.count, 1)
    XCTAssertFalse(b.defaults.bool(forKey: "radius.native-sidebar.presentation.collapsed"),
      "Switching presentation must not persist or overwrite another profile's preferences")
  }

  func testHiddenSourceDoesNotResurrectAnOldDestinationOverlayAndEscapeStillDismisses() throws {
    let a = try Fixture(id: 1), b = try Fixture(id: 2)
    defer { b.close(); a.close() }
    XCTAssertTrue(a.controller.revealCollapsedSidebarOverlay())
    _ = b.controller.transitionSpace(from: a.controller, direction: 1)
    let escape = try XCTUnwrap(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [],
      timestamp: 1, windowNumber: b.window.windowNumber, context: nil,
      characters: "\u{1b}", charactersIgnoringModifiers: "\u{1b}", isARepeat: false, keyCode: 53))
    XCTAssertNil(b.controller.handleSidebarOverlayEvent(escape))
    XCTAssertFalse(b.controller.debugFloatingSidebarVisible)
    _ = a.controller.transitionSpace(from: b.controller, direction: -1)
    XCTAssertFalse(a.controller.debugFloatingSidebarVisible)
    XCTAssertTrue(a.controller.debugSidebarCollapsed)
    XCTAssertTrue(a.controller.revealCollapsedSidebarOverlay())
    NotificationCenter.default.post(name: NSWindow.didResignKeyNotification, object: a.window)
    XCTAssertFalse(a.controller.debugFloatingSidebarVisible, "Real app focus loss still dismisses a settled overlay")
  }

  func testSourceFocusLossDoesNotCollapseAnOutgoingPageBorrowedByTheNewWindow() throws {
    let a = try Fixture(id: 1), b = try Fixture(id: 2)
    defer { b.close(); a.close() }
    XCTAssertTrue(a.controller.revealCollapsedSidebarOverlay())
    a.controller.debugSetReducedMotion(false); b.controller.debugSetReducedMotion(false)
    XCTAssertTrue(b.controller.transitionSpace(from: a.controller, direction: 1))
    let frame = a.controller.debugSidebarFrameInRoot
    NotificationCenter.default.post(name: NSWindow.didResignKeyNotification, object: a.window)
    XCTAssertTrue(a.controller.debugCollapsedSidebarOverlayVisible)
    XCTAssertEqual(a.controller.debugSidebarFrameInRoot, frame)
    XCTAssertTrue(b.controller.debugFloatingSidebarVisible)
    b.controller.debugSetReducedMotion(true)
    XCTAssertTrue(b.controller.debugFloatingSidebarVisible)
  }

  func testDestinationOldHideAnimationCannotResumeAfterHandoff() throws {
    let a = try Fixture(id: 1), b = try Fixture(id: 2)
    defer { b.close(); a.close() }
    XCTAssertTrue(a.controller.revealCollapsedSidebarOverlay())
    XCTAssertTrue(b.controller.revealCollapsedSidebarOverlay())
    a.controller.debugSetReducedMotion(false); b.controller.debugSetReducedMotion(false)
    XCTAssertTrue(b.controller.hideCollapsedSidebarOverlay())
    b.time.value += 0.02; b.clock.advance()
    XCTAssertLessThan(b.controller.debugSidebarOpacity, 1)
    XCTAssertTrue(b.controller.transitionSpace(from: a.controller, direction: 1))
    let frame = a.controller.debugSidebarFrameInRoot
    b.time.value += 0.1; b.clock.advance()
    XCTAssertEqual(b.controller.debugSidebarFrameInRoot, frame)
    XCTAssertEqual(b.controller.debugSidebarOpacity, 1)
    NotificationCenter.default.post(name: NSWindow.didResignKeyNotification, object: b.window)
    XCTAssertFalse(b.controller.debugFloatingSidebarVisible,
      "Real focus loss of the destination still dismisses during a page transition")
  }

  func testDestinationPendingPointerExitIsCancelledByHandoff() throws {
    let a = try Fixture(id: 1), b = try Fixture(id: 2)
    defer { b.close(); a.close() }
    XCTAssertTrue(a.controller.revealCollapsedSidebarOverlay())
    XCTAssertTrue(b.controller.revealCollapsedSidebarOverlay())
    let outside = try XCTUnwrap(NSEvent.mouseEvent(with: .mouseMoved,
      location: .init(x: 800, y: 300), modifierFlags: [], timestamp: 1,
      windowNumber: b.window.windowNumber, context: nil, eventNumber: 1, clickCount: 0, pressure: 0))
    _ = b.controller.handleSidebarOverlayEvent(outside)
    _ = b.controller.transitionSpace(from: a.controller, direction: 1)
    RunLoop.main.run(until: Date().addingTimeInterval(0.18))
    XCTAssertTrue(b.controller.debugFloatingSidebarVisible)
    XCTAssertEqual(b.controller.debugSidebarFrameInRoot, a.controller.debugSidebarFrameInRoot)
  }
}
