import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeSidebarToggleMotionTests: XCTestCase {
  private final class Time { var value = 0.0 }
  private final class PointerWindow: NSWindow {
    var pointerLocation: CGPoint = .zero
    override var mouseLocationOutsideOfEventStream: NSPoint { pointerLocation }
  }

  @MainActor private final class Fixture {
    let window: PointerWindow
    let controller: RadiusNativeBrowserShellController
    let clock: RadiusRowAnimationClock
    let time = Time()
    let defaults: UserDefaults
    let suite = "SidebarToggleMotion.\(UUID().uuidString)"
    var state: RadiusNativeBrowserShellState
    var geometries: [RadiusNativeBrowserGeometry] = []
    var intents: [[String: Any]] = []

    init(collapsed: Bool = false, automaticallyDriven: Bool = false, windowControls: Bool = false) throws {
      _ = NSApplication.shared
      window = PointerWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 720),
        styleMask: windowControls ? [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView]
          : [.borderless], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      window.titleVisibility = .hidden; window.titlebarAppearsTransparent = true
      defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
      let source = NSView(frame: .init(x: 0, y: 0, width: 1000, height: 720))
      window.contentView = source
      let time = self.time
      clock = automaticallyDriven ? RadiusRowAnimationClock()
        : RadiusRowAnimationClock(now: { time.value }, automaticallyDriven: false)
      state = .init(revision: 1, nativeRevision: 1, nativeLayoutRevision: 1,
        shellId: "sidebar-toggle-motion", sidebarCollapsed: collapsed,
        activeTabId: 1, sidebarWidth: 290,
        singlePaneLayout: .init(layoutRevision: 1, enabled: true, targetWebContentsId: 1),
        tabs: [.init(tabId: 1, title: "Owned test page", url: "https://example.test", active: true)])
      // Captures are installed after initialization; no external page or app is opened.
      var recordGeometry: ((RadiusNativeBrowserGeometry) -> Void)?
      var recordIntent: (([String: Any]) -> Void)?
      controller = RadiusNativeBrowserShellController(sourceView: source, state: state,
        intentDelivery: .legacyJSON { recordIntent?($0) },
        geometryHandler: { recordGeometry?($0) },
        sidebarPreferenceStore: .init(defaults: defaults),
        motionCoordinator: RadiusTabMotionCoordinator(rowClock: clock))
      recordGeometry = { [weak self] in self?.geometries.append($0) }
      recordIntent = { [weak self] in self?.intents.append($0) }
      controller.debugSetReducedMotion(true)
      XCTAssertTrue(controller.attach())
      source.layoutSubtreeIfNeeded()
      controller.debugSetReducedMotion(false)
    }

    var duration: Double { RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1000 }
    var dismissDuration: Double { RadiusNativeMotionConfiguration.sidebarDismissDurationMilliseconds / 1000 }
    var revealDuration: Double { RadiusNativeMotionConfiguration.sidebarRevealDurationMilliseconds / 1000 }
    func settle() { advance(revealDuration + 0.001) }
    func advance(_ elapsed: Double) { time.value += elapsed; clock.advance() }
    func refresh() { controller.update(state: state, animated: false) }
    func view(_ identifier: String) throws -> NSView {
      @MainActor func descendants(_ view: NSView) -> [NSView] {
        view.subviews.flatMap { [$0] + descendants($0) }
      }
      return try XCTUnwrap(descendants(try XCTUnwrap(window.contentView)).first {
        $0.accessibilityIdentifier() == identifier
      })
    }
    @discardableResult
    func mouse(_ type: NSEvent.EventType = .mouseMoved, at point: CGPoint) throws -> NSEvent? {
      let root = try view("radius.native-shell.root")
      window.pointerLocation = root.convert(point, to: nil)
      let event = try XCTUnwrap(NSEvent.mouseEvent(with: type,
        location: window.pointerLocation, modifierFlags: [], timestamp: time.value,
        windowNumber: window.windowNumber, context: nil, eventNumber: 1,
        clickCount: type == .leftMouseDown ? 1 : 0, pressure: 0))
      return controller.handleSidebarOverlayEvent(event)
    }
    func close() {
      controller.detach()
      XCTAssertEqual(clock.activeCount, 0)
      XCTAssertFalse(window.isVisible, "Tests must not show on the user's desktop")
      window.close()
      defaults.removePersistentDomain(forName: suite)
    }
  }

  func testShortcutHideAndShowSurviveUnanimatedStateRefresh() throws {
    let f = try Fixture()
    defer { f.close() }
    for collapsed in [true, false] {
      let start = f.controller.debugSidebarFrameInRoot
      XCTAssertTrue(f.controller.requestSidebarToggleFromShortcut())
      XCTAssertEqual(f.controller.debugSidebarCollapsed, collapsed)
      XCTAssertEqual(f.geometries.last?.sidebarFrame == nil, collapsed,
        "Committed viewport reservation changes immediately, not after motion")
      XCTAssertEqual(f.controller.debugSidebarFrameInRoot, start)
      XCTAssertGreaterThan(f.clock.activeCount, 0, "The shared clock must own this transition")
      f.advance(f.duration / 4)
      let moving = f.controller.debugSidebarFrameInRoot
      let opacity = f.controller.debugSidebarOpacity
      XCTAssertNotEqual(moving, start)
      XCTAssertLessThan(moving.minX, 0)
      XCTAssertGreaterThan(moving.maxX, 0)
      XCTAssertGreaterThan(opacity, 0)
      XCTAssertEqual(opacity, 1, "The drawer must slide away without fading its contents")
      f.refresh()
      XCTAssertEqual(f.controller.debugSidebarFrameInRoot, moving,
        "A metadata/acknowledgement layout must not finish an active toggle")
      XCTAssertEqual(f.controller.debugSidebarOpacity, opacity)
      f.settle()
      XCTAssertEqual(f.controller.debugSidebarFrameInRoot.minX, collapsed ? -296 : 0, accuracy: 0.001)
      XCTAssertEqual(f.controller.debugSidebarOpacity, collapsed ? 0 : 1)
      XCTAssertEqual(f.clock.activeCount, 0)
    }
    XCTAssertEqual(f.intents.filter { $0["action"] as? String == "set-sidebar-collapsed" }.count, 2)
  }

  func testFloatingRevealAndDismissAnimateGlassWithSidebarWithoutResizingPage() throws {
    let f = try Fixture(collapsed: true)
    defer { f.close() }
    let geometry = f.geometries.last
    let backdrop = try f.view("radius.native-shell.floating-sidebar-backdrop")
    for shown in [true, false] {
      XCTAssertTrue(shown ? f.controller.revealCollapsedSidebarOverlay() : f.controller.hideCollapsedSidebarOverlay())
      f.advance(f.duration / 4)
      let moving = f.controller.debugSidebarFrameInRoot
      let opacity = f.controller.debugSidebarOpacity
      XCTAssertGreaterThan(moving.minX, -296)
      XCTAssertLessThan(moving.minX, 6)
      XCTAssertEqual(backdrop.frame, moving)
      XCTAssertEqual(backdrop.alphaValue, opacity, accuracy: 0.000001)
      XCTAssertFalse(backdrop.isHidden)
      f.refresh()
      XCTAssertEqual(f.controller.debugSidebarFrameInRoot, moving)
      XCTAssertEqual(backdrop.frame, moving)
      XCTAssertEqual(backdrop.alphaValue, opacity)
      f.settle()
      XCTAssertEqual(f.controller.debugSidebarFrameInRoot.minX, shown ? 6 : -296, accuracy: 0.001)
      XCTAssertEqual(f.controller.debugSidebarOpacity, shown ? 1 : 0)
      XCTAssertEqual(f.geometries.last, geometry, "Temporary presentation must not resize Chromium")
      XCTAssertEqual(f.clock.activeCount, 0)
    }
    XCTAssertTrue(f.intents.isEmpty)
  }

  func testRevealHasSmallOvershootAndHeaderTracksEveryFrame() throws {
    let f = try Fixture(collapsed: true)
    defer { f.close() }
    let root = try f.view("radius.native-shell.root")
    let address = try f.view("radius.toolbar.url-surface.1:n")
    let copy = try f.view("radius.sidebar.copy-link")
    let toggle = try f.view("radius.toolbar.toggle-sidebar")
    let navigation = try XCTUnwrap(toggle.superview)
    let backdrop = try f.view("radius.native-shell.floating-sidebar-backdrop")
    XCTAssertTrue(f.controller.revealCollapsedSidebarOverlay())
    let start = f.controller.debugSidebarFrameInRoot
    let addressOffset = address.convert(address.bounds, to: root).minX - start.minX
    let copyOffset = copy.convert(copy.bounds, to: root).minX - start.minX
    let navOffset = navigation.frame.minX - start.minX
    var peak: CGFloat = 6
    for _ in 0..<44 {
      f.advance(0.005)
      let frame = f.controller.debugSidebarFrameInRoot
      peak = max(peak, frame.minX)
      XCTAssertEqual(f.controller.debugSidebarOpacity, 1)
      XCTAssertFalse(address.isHidden)
      XCTAssertFalse(copy.isHidden)
      XCTAssertFalse(navigation.isHidden)
      XCTAssertEqual(address.convert(address.bounds, to: root).minX - frame.minX, addressOffset, accuracy: 0.001)
      XCTAssertEqual(copy.convert(copy.bounds, to: root).minX - frame.minX, copyOffset, accuracy: 0.001)
      XCTAssertEqual(navigation.frame.minX - frame.minX, navOffset, accuracy: 0.001)
      XCTAssertEqual(backdrop.frame, frame)
      f.refresh()
    }
    XCTAssertGreaterThan(peak - 6, 3, "The reveal should have a visible but subtle spring overshoot")
    XCTAssertLessThan(peak - 6, 6)
    XCTAssertEqual(f.controller.debugSidebarFrameInRoot.minX, 6)
    XCTAssertEqual(f.clock.activeCount, 0)
  }

  func testHoverDismissalAndFocusModeKeepHeaderVisibleUntilOffscreen() throws {
    for floating in [false, true] {
      let f = try Fixture(collapsed: floating)
      defer { f.close() }
      if floating { XCTAssertTrue(f.controller.revealCollapsedSidebarOverlay()); f.settle() }
      let root = try f.view("radius.native-shell.root")
      let address = try f.view("radius.toolbar.url-surface.1:n")
      let copy = try f.view("radius.sidebar.copy-link")
      let navigation = try XCTUnwrap(try f.view("radius.toolbar.toggle-sidebar").superview)
      if floating { XCTAssertTrue(f.controller.hideCollapsedSidebarOverlay()) }
      else { XCTAssertTrue(f.controller.requestSidebarToggleFromShortcut()) }
      XCTAssertFalse(address.isHidden, "Dismissal must not remove the address bar before the first frame")
      XCTAssertFalse(navigation.isHidden)
      let start = f.controller.debugSidebarFrameInRoot
      let addressOffset = address.convert(address.bounds, to: root).minX - start.minX
      for _ in 0..<7 {
        f.advance(f.dismissDuration / 8)
        let frame = f.controller.debugSidebarFrameInRoot
        XCTAssertGreaterThan(frame.maxX, 0)
        XCTAssertEqual(f.controller.debugSidebarOpacity, 1)
        XCTAssertFalse(address.isHidden)
        XCTAssertFalse(copy.isHidden)
        XCTAssertFalse(navigation.isHidden)
        XCTAssertEqual(address.convert(address.bounds, to: root).minX - frame.minX, addressOffset, accuracy: 0.001)
        f.refresh()
      }
      f.advance(f.dismissDuration / 8 + 0.000001)
      XCTAssertEqual(f.controller.debugSidebarFrameInRoot.maxX, 0)
      XCTAssertEqual(f.controller.debugSidebarOpacity, 0)
      XCTAssertTrue(address.isHidden)
      XCTAssertTrue(copy.isHidden)
      XCTAssertTrue(navigation.isHidden)
      XCTAssertEqual(f.clock.activeCount, 0)
    }
  }

  func testNativeTrafficLightsFollowHeaderAndStayUnclippedUntilDismissalFinishes() throws {
    let f = try Fixture(windowControls: true)
    defer { f.close() }
    let root = try f.view("radius.native-shell.root")
    let toggle = try f.view("radius.toolbar.toggle-sidebar")
    let close = try XCTUnwrap(f.window.standardWindowButton(.closeButton))
    let originalTarget = close.target
    let originalAction = close.action
    for collapsed in [true, false] {
      XCTAssertTrue(f.controller.requestSidebarToggleFromShortcut())
      let steps = Int((collapsed ? f.dismissDuration : f.revealDuration) / 0.01)
      for _ in 0..<(steps - 1) {
        f.advance(0.01)
        f.window.contentView?.layoutSubtreeIfNeeded()
        f.refresh()
        let toggleFrame = toggle.convert(toggle.bounds, to: root)
        let frame = close.convert(close.bounds, to: root)
        XCTAssertEqual(frame.midY, toggleFrame.midY, accuracy: 0.001)
        XCTAssertEqual(frame.minX - toggleFrame.minX, 16 - RadiusNativeSidebarBrowserGeometry.navigation(sidebarWidth: 260).minX, accuracy: 0.001)
        XCTAssertFalse(close.isHidden)
        XCTAssertLessThanOrEqual(close.visibleRect.minY, close.bounds.minY)
        XCTAssertGreaterThanOrEqual(close.visibleRect.maxY, close.bounds.maxY,
          "The native titlebar must not clip the bottom of the relocated control")
        XCTAssertTrue(close.target === originalTarget)
        XCTAssertEqual(close.action, originalAction)
      }
      f.settle()
      XCTAssertEqual(close.isHidden, collapsed)
    }
  }

  func testTrafficLightsKeepSystemTitlebarAncestryThroughFullscreenAndDetach() throws {
    let f = try Fixture(windowControls: true)
    let close = try XCTUnwrap(f.window.standardWindowButton(.closeButton))
    let host = try XCTUnwrap(close.superview)
    NotificationCenter.default.post(name: NSWindow.willEnterFullScreenNotification, object: f.window)
    XCTAssertTrue(close.superview === host)
    XCTAssertFalse(close.isHidden)
    NotificationCenter.default.post(name: NSWindow.didExitFullScreenNotification, object: f.window)
    XCTAssertTrue(close.superview === host)
    f.close()
    XCTAssertTrue(close.superview === host)
  }

  func testHoverRegionDoesNotShrinkToTheAnimatedSidebarFrame() throws {
    let f = try Fixture(collapsed: true)
    defer { f.close() }
    try f.mouse(at: .init(x: 2, y: 160))
    XCTAssertTrue(f.controller.debugCollapsedSidebarOverlayVisible)
    XCTAssertEqual(f.controller.debugSidebarFrameInRoot.maxX, 0)
    for point in [CGPoint(x: 2, y: 160), CGPoint(x: 5, y: 160), CGPoint(x: 200, y: 160)] {
      XCTAssertFalse(f.controller.hideCollapsedSidebarOverlayIfPointerOutside(point),
        "The pointer is entering the revealed sidebar even before the first display tick")
    }
    f.settle()
    XCTAssertTrue(f.controller.debugCollapsedSidebarOverlayVisible)
    XCTAssertEqual(f.controller.debugSidebarFrameInRoot.minX, 6)
  }

  func testPointerReentryReversesHoverDismissalFromTheCurrentFrame() throws {
    let f = try Fixture(collapsed: true)
    defer { f.close() }
    let geometry = f.geometries.last
    let backdrop = try f.view("radius.native-shell.floating-sidebar-backdrop")
    try f.mouse(at: .init(x: 2, y: 160))
    f.settle()
    for _ in 0..<3 {
      XCTAssertTrue(f.controller.hideCollapsedSidebarOverlayIfPointerOutside(.init(x: 600, y: 160)))
      f.advance(f.duration / 4)
      let moving = f.controller.debugSidebarFrameInRoot
      let opacity = f.controller.debugSidebarOpacity
      XCTAssertGreaterThan(moving.maxX, 8)
      try f.mouse(at: .init(x: moving.maxX / 2, y: 160))
      XCTAssertTrue(f.controller.debugCollapsedSidebarOverlayVisible,
        "Reentering the still-visible card must reverse its pointer-exit dismissal")
      XCTAssertEqual(f.controller.debugSidebarFrameInRoot, moving)
      XCTAssertEqual(f.controller.debugSidebarOpacity, opacity)
      f.refresh()
      f.advance(f.duration / 4)
      XCTAssertGreaterThan(f.controller.debugSidebarFrameInRoot.minX, moving.minX)
      XCTAssertEqual(backdrop.frame, f.controller.debugSidebarFrameInRoot)
      XCTAssertEqual(backdrop.alphaValue, f.controller.debugSidebarOpacity)
      f.settle()
      XCTAssertEqual(f.controller.debugSidebarFrameInRoot.minX, 6)
      XCTAssertEqual(f.controller.debugSidebarOpacity, 1)
      XCTAssertEqual(f.clock.activeCount, 0)
    }
    XCTAssertEqual(f.geometries.last, geometry)
    XCTAssertTrue(f.intents.isEmpty)
  }

  func testFinishedHoverDismissalRequiresTheRevealEdgeAgain() throws {
    let f = try Fixture(collapsed: true)
    defer { f.close() }
    try f.mouse(at: .init(x: 2, y: 160))
    f.settle()
    XCTAssertTrue(f.controller.hideCollapsedSidebarOverlayIfPointerOutside(.init(x: 600, y: 160)))
    f.settle()
    try f.mouse(at: .init(x: 30, y: 160))
    XCTAssertFalse(f.controller.debugCollapsedSidebarOverlayVisible)
    XCTAssertEqual(f.clock.activeCount, 0)
    try f.mouse(at: .init(x: 2, y: 160))
    XCTAssertTrue(f.controller.debugCollapsedSidebarOverlayVisible)
  }

  func testExplicitDismissalDoesNotReopenOnTheDepartingCard() throws {
    let f = try Fixture(collapsed: true)
    defer { f.close() }
    try f.mouse(at: .init(x: 2, y: 160))
    f.settle()
    XCTAssertNotNil(try f.mouse(.leftMouseDown, at: .init(x: 600, y: 160)))
    f.advance(f.duration / 4)
    try f.mouse(at: .init(x: f.controller.debugSidebarFrameInRoot.maxX / 2, y: 160))
    XCTAssertFalse(f.controller.debugCollapsedSidebarOverlayVisible)
    f.settle()
    XCTAssertEqual(f.controller.debugSidebarOpacity, 0)
  }

  func testButtonHideAndShowSurviveStationaryPointerAndMetadataRefresh() throws {
    let f = try Fixture()
    defer { f.close() }
    let toggle = try XCTUnwrap(try f.view("radius.toolbar.toggle-sidebar") as? NSButton)
    let root = try f.view("radius.native-shell.root")
    let toggleFrame = toggle.convert(toggle.bounds, to: root)
    let point = CGPoint(x: toggleFrame.midX, y: toggleFrame.midY)
    try f.mouse(at: point)
    toggle.performClick(nil)
    XCTAssertTrue(f.controller.debugSidebarCollapsed)
    XCTAssertFalse(f.controller.debugCollapsedSidebarOverlayVisible)
    XCTAssertNil(f.geometries.last?.sidebarFrame)
    f.advance(f.duration / 4)
    let moving = f.controller.debugSidebarFrameInRoot
    XCTAssertLessThan(moving.minX, 0)
    XCTAssertGreaterThan(moving.maxX, 0)
    try f.mouse(at: point)
    f.refresh()
    XCTAssertEqual(f.controller.debugSidebarFrameInRoot, moving)
    XCTAssertFalse(f.controller.debugCollapsedSidebarOverlayVisible)
    f.settle()
    XCTAssertEqual(f.controller.debugSidebarFrameInRoot.minX, -296)
    XCTAssertEqual(f.controller.debugSidebarOpacity, 0)
    XCTAssertEqual(f.clock.activeCount, 0)
    try f.mouse(at: point)
    XCTAssertFalse(f.controller.debugCollapsedSidebarOverlayVisible)

    // A deliberate return to the edge can still reveal and pin the sidebar.
    try f.mouse(at: .init(x: 2, y: 160))
    f.settle()
    XCTAssertTrue(f.controller.debugCollapsedSidebarOverlayVisible)
    toggle.performClick(nil)
    XCTAssertFalse(f.controller.debugSidebarCollapsed)
    f.advance(f.duration / 4)
    let pinning = f.controller.debugSidebarFrameInRoot
    f.refresh()
    XCTAssertEqual(f.controller.debugSidebarFrameInRoot, pinning)
    f.settle()
    XCTAssertEqual(f.controller.debugSidebarFrameInRoot.minX, 0)
    XCTAssertEqual(f.controller.debugSidebarOpacity, 1)
    XCTAssertEqual(f.intents.filter { $0["action"] as? String == "set-sidebar-collapsed" }
      .compactMap { $0["collapsed"] as? Bool }, [true, false])
  }

  func testReversalStartsAtCurrentFrameAndOnlyLatestTargetCompletes() throws {
    let f = try Fixture()
    defer { f.close() }
    XCTAssertTrue(f.controller.requestSidebarToggleFromShortcut())
    f.advance(f.duration / 4)
    let moving = f.controller.debugSidebarFrameInRoot
    let opacity = f.controller.debugSidebarOpacity
    XCTAssertLessThan(moving.minX, 0)
    XCTAssertTrue(f.controller.requestSidebarToggleFromShortcut())
    XCTAssertEqual(f.controller.debugSidebarFrameInRoot, moving)
    XCTAssertEqual(f.controller.debugSidebarOpacity, opacity)
    f.refresh()
    XCTAssertEqual(f.controller.debugSidebarFrameInRoot, moving)
    f.advance(f.duration / 4)
    XCTAssertGreaterThan(f.controller.debugSidebarFrameInRoot.minX, moving.minX)
    f.settle()
    XCTAssertEqual(f.controller.debugSidebarFrameInRoot, CGRect(x: 0, y: 0, width: 290, height: 720))
    XCTAssertEqual(f.controller.debugSidebarOpacity, 1)
    XCTAssertEqual(f.clock.activeCount, 0)
    f.advance(1)
    XCTAssertEqual(f.controller.debugSidebarFrameInRoot.minX, 0)
  }

  func testRepeatedRefreshesDoNotExtendTheDrawerDeadline() throws {
    let f = try Fixture()
    defer { f.close() }
    for collapsed in [true, false, true, false] {
      XCTAssertTrue(f.controller.requestSidebarToggleFromShortcut())
      let duration = collapsed ? f.dismissDuration : f.revealDuration
      for _ in 0..<3 {
        f.advance(duration / 4)
        let frame = f.controller.debugSidebarFrameInRoot
        XCTAssertGreaterThan(f.clock.activeCount, 0)
        f.refresh()
        XCTAssertEqual(f.controller.debugSidebarFrameInRoot, frame)
      }
      f.advance(duration / 4 + 0.000001)
      XCTAssertEqual(f.controller.debugSidebarFrameInRoot.minX, collapsed ? -296 : 0)
      XCTAssertEqual(f.controller.debugSidebarOpacity, collapsed ? 0 : 1)
      XCTAssertEqual(f.clock.activeCount, 0, "Refreshes must not restart the animation deadline")
    }
  }

  func testReducedMotionAndResizeSettleImmediatelyWithoutOldCallbacks() throws {
    let f = try Fixture()
    defer { f.close() }
    XCTAssertTrue(f.controller.requestSidebarToggleFromShortcut())
    f.advance(f.duration / 4)
    f.controller.debugSetReducedMotion(true)
    f.refresh()
    XCTAssertEqual(f.controller.debugSidebarFrameInRoot.minX, -296)
    XCTAssertEqual(f.controller.debugSidebarOpacity, 0)
    XCTAssertEqual(f.clock.activeCount, 0)
    XCTAssertTrue(f.controller.requestSidebarToggleFromShortcut())
    XCTAssertEqual(f.controller.debugSidebarFrameInRoot.minX, 0)
    XCTAssertEqual(f.controller.debugSidebarOpacity, 1)
    f.controller.debugSetReducedMotion(false)
    XCTAssertTrue(f.controller.requestSidebarToggleFromShortcut())
    f.advance(f.duration / 4)
    f.window.setContentSize(.init(width: 1100, height: 800))
    f.window.contentView?.layoutSubtreeIfNeeded()
    XCTAssertEqual(f.controller.debugSidebarFrameInRoot.height, 788)
    f.settle()
    XCTAssertEqual(f.controller.debugSidebarFrameInRoot.height, 788)
    XCTAssertEqual(f.controller.debugSidebarFrameInRoot.minX, -296)
  }

  func testDetachCancelsPendingTransition() throws {
    let f = try Fixture()
    XCTAssertTrue(f.controller.requestSidebarToggleFromShortcut())
    f.advance(f.duration / 4)
    f.close()
    f.advance(1)
    XCTAssertEqual(f.clock.activeCount, 0)
  }

  func testRealDisplayClockAnimatesToggleInAnIsolatedVisibleWindow() throws {
    let env = ProcessInfo.processInfo.environment
    guard let rawID = env["CODEX_VIRTUAL_DISPLAY_ID"], let displayID = UInt32(rawID) else {
      throw XCTSkip("Requires the leased virtual-display lab; never show a test on a physical display")
    }
    let screen = try XCTUnwrap(NSScreen.screens.first {
      ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == displayID
    })
    let bounds = CGRect(
      x: try XCTUnwrap(Double(env["CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_X"] ?? "")),
      y: try XCTUnwrap(Double(env["CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_Y"] ?? "")),
      width: try XCTUnwrap(Double(env["CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_WIDTH"] ?? "")),
      height: try XCTUnwrap(Double(env["CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_HEIGHT"] ?? "")))
    guard screen.frame == bounds else { return XCTFail("Live screen does not match the independent display lease") }
    let frontmost = NSWorkspace.shared.frontmostApplication?.processIdentifier
    let f = try Fixture(automaticallyDriven: true, windowControls: true)
    defer { f.window.orderOut(nil); f.close() }
    let frame = CGRect(x: bounds.minX + 40, y: bounds.minY + 40, width: 1000, height: 720)
    guard bounds.contains(frame) else { return XCTFail("Owned window must fit entirely on the virtual display") }
    f.window.setFrame(frame, display: false)
    XCTAssertFalse(f.window.isVisible)
    XCTAssertTrue(bounds.contains(f.window.frame))
    f.window.orderFrontRegardless()
    NSApplication.shared.unhideWithoutActivation()
    RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.04))
    XCTAssertTrue(f.window.isVisible)
    XCTAssertEqual(f.window.screen, screen)
    // Optional window-only ScreenCaptureKit helper for visual verification. It
    // receives the exact owned window; no desktop capture or global input.
    let capture = Process()
    let capturePath = env["RADIUS_SIDEBAR_CAPTURE_OUTPUT"]
    if let tool = env["RADIUS_SIDEBAR_CAPTURE_TOOL"], let capturePath {
      capture.executableURL = URL(fileURLWithPath: tool)
      capture.arguments = [String(f.window.windowNumber), capturePath]
      try capture.run()
      let ready = Date(timeIntervalSinceNow: 5)
      while !FileManager.default.fileExists(atPath: capturePath + ".ready") && Date() < ready && capture.isRunning {
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.01))
      }
      XCTAssertTrue(FileManager.default.fileExists(atPath: capturePath + ".ready"))
    }
    defer {
      if capture.isRunning, let capturePath {
        try? Data().write(to: URL(fileURLWithPath: capturePath + ".stop"))
        let deadline = Date(timeIntervalSinceNow: 5)
        while capture.isRunning && Date() < deadline { RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.01)) }
        if capture.isRunning { capture.terminate() }
      }
    }
    func capturePause() {
      if capture.isRunning { RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.3)) }
    }
    var testBecameFrontmost = false
    var samples: [[String: Any]] = []
    for collapsed in [true, false, true, false] {
      capturePause()
      let start = f.controller.debugSidebarFrameInRoot
      XCTAssertTrue(f.controller.requestSidebarToggleFromShortcut())
      var intermediate = false
      let began = ProcessInfo.processInfo.systemUptime
      let deadline = Date(timeIntervalSinceNow: 0.25)
      repeat {
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.002))
        testBecameFrontmost = testBecameFrontmost || NSWorkspace.shared.frontmostApplication?.processIdentifier == getpid()
        let current = f.controller.debugSidebarFrameInRoot
        let opacity = f.controller.debugSidebarOpacity
        if current.minX > -296 && current.minX < 0 { intermediate = true }
        samples.append(["collapsed": collapsed, "seconds": ProcessInfo.processInfo.systemUptime - began,
          "x": current.minX, "y": current.minY, "opacity": opacity])
        f.refresh()
      } while Date() < deadline && f.clock.activeCount > 0
      XCTAssertTrue(intermediate, "A real display callback must present an intermediate sidebar frame")
      XCTAssertNotEqual(f.controller.debugSidebarFrameInRoot, start)
      XCTAssertEqual(f.controller.debugSidebarFrameInRoot.minX, collapsed ? -296 : 0)
      XCTAssertEqual(f.controller.debugSidebarOpacity, collapsed ? 0 : 1)
      XCTAssertEqual(f.clock.activeCount, 0)
      XCTAssertTrue(bounds.contains(f.window.frame))
    }
    func settleMotion() {
      let deadline = Date(timeIntervalSinceNow: 0.25)
      while f.clock.activeCount > 0 && Date() < deadline {
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.002))
      }
      XCTAssertEqual(f.clock.activeCount, 0)
    }
    XCTAssertTrue(f.controller.requestSidebarToggleFromShortcut())
    settleMotion()
    let geometry = f.geometries.last
    for y: CGFloat in [10, 160, 710] {
      try f.mouse(at: .init(x: 2, y: y))
      settleMotion()
      XCTAssertTrue(f.controller.debugCollapsedSidebarOverlayVisible)
      let revealed = f.controller.debugSidebarFrameInRoot
      capturePause()
      try f.mouse(at: .init(x: 600, y: y))
      let deadline = Date(timeIntervalSinceNow: 0.5)
      repeat {
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.002))
      } while Date() < deadline && (f.controller.debugCollapsedSidebarOverlayVisible
        || f.controller.debugSidebarFrameInRoot == revealed)
      let moving = f.controller.debugSidebarFrameInRoot
      let opacity = f.controller.debugSidebarOpacity
      XCTAssertFalse(f.controller.debugCollapsedSidebarOverlayVisible)
      XCTAssertGreaterThan(moving.maxX, 8, "Reentry must land on a still-visible part of the card")
      XCTAssertLessThan(moving.minX, revealed.minX)
      try f.mouse(at: .init(x: moving.maxX / 2, y: y))
      XCTAssertTrue(f.controller.debugCollapsedSidebarOverlayVisible)
      XCTAssertEqual(f.controller.debugSidebarFrameInRoot, moving)
      XCTAssertEqual(f.controller.debugSidebarOpacity, opacity)
      settleMotion()
      XCTAssertEqual(f.controller.debugSidebarFrameInRoot, revealed)
      XCTAssertEqual(f.controller.debugSidebarOpacity, 1)
      // Native row motion can publish a new tear-out target/sequence while
      // Chromium's committed viewport reservation stays unchanged.
      XCTAssertEqual(f.geometries.last?.viewportRect, geometry?.viewportRect)
      XCTAssertEqual(f.geometries.last?.browserCardFrame, geometry?.browserCardFrame)
      XCTAssertEqual(f.geometries.last?.splitViewports, geometry?.splitViewports)
      XCTAssertNil(f.geometries.last?.sidebarFrame)
      samples.append(["hoverY": y, "reentryX": moving.maxX / 2,
        "closingX": moving.minX, "closingOpacity": opacity,
        "finalX": f.controller.debugSidebarFrameInRoot.minX])
      XCTAssertTrue(f.controller.hideCollapsedSidebarOverlay())
      settleMotion()
    }
    testBecameFrontmost = testBecameFrontmost || NSWorkspace.shared.frontmostApplication?.processIdentifier == getpid()
    XCTAssertFalse(testBecameFrontmost, "The isolated check must not activate itself; the user may switch their own apps")
    if let path = env["RADIUS_SIDEBAR_MOTION_TRACE"] {
      let trace: [String: Any] = ["displayID": displayID, "samples": samples,
        "frontmostUnchanged": NSWorkspace.shared.frontmostApplication?.processIdentifier == frontmost,
        "testBecameFrontmost": testBecameFrontmost,
        "windowContained": bounds.contains(f.window.frame), "physicalPointerUsed": false]
      try JSONSerialization.data(withJSONObject: trace, options: [.prettyPrinted, .sortedKeys])
        .write(to: URL(fileURLWithPath: path))
    }
  }
}
