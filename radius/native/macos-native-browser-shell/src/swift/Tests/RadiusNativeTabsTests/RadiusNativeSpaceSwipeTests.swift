import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeSpaceSwipeTests: XCTestCase {
  private final class Scroll: NSEvent {
    var dx: CGFloat = 0, dy: CGFloat = 0
    var scrollPhase: NSEvent.Phase = .began
    var momentum: NSEvent.Phase = []
    var precise = true
    var flags: NSEvent.ModifierFlags = []
    var location = CGPoint.zero
    weak var targetWindow: NSWindow?
    override var type: NSEvent.EventType { .scrollWheel }
    override var scrollingDeltaX: CGFloat { dx }
    override var scrollingDeltaY: CGFloat { dy }
    override var phase: NSEvent.Phase { scrollPhase }
    override var momentumPhase: NSEvent.Phase { momentum }
    override var hasPreciseScrollingDeltas: Bool { precise }
    override var modifierFlags: NSEvent.ModifierFlags { flags }
    override var locationInWindow: NSPoint { location }
    override var window: NSWindow? { targetWindow }
  }

  // Report key eligibility to the production router without activating any
  // application or moving the user's pointer. The real window stays non-key.
  private final class Panel: NSPanel {
    var eligible = true
    override var isKeyWindow: Bool { eligible }
    var actuallyKey: Bool { super.isKeyWindow }
  }

  private func event(_ x: CGFloat = 0, y: CGFloat = 0, phase: NSEvent.Phase = .began,
    momentum: NSEvent.Phase = [], precise: Bool = true, flags: NSEvent.ModifierFlags = []) -> Scroll {
    let event = Scroll()
    event.dx = x; event.dy = y; event.scrollPhase = phase
    event.momentum = momentum; event.precise = precise; event.flags = flags
    return event
  }

  private func spaces(active: Int = 1, count: Int = 3) -> [RadiusNativeSpace] {
    (0..<count).map { .init(id: "s\($0)", name: "Space \($0)", color: "#7788aa", active: $0 == active) }
  }

  func testOneAdjacentSpacePerGestureAndNoMomentumSwitches() {
    for sign: CGFloat in [-1, 1] {
      var swipe = RadiusNativeSpaceSwipe()
      let initial = swipe.handle(event(sign * 6), canStart: true, spaces: spaces())
      XCTAssertFalse(initial.consumed); XCTAssertNil(initial.spaceId)
      let lock = swipe.handle(event(sign * 12, phase: .changed), canStart: true, spaces: spaces())
      XCTAssertTrue(lock.consumed); XCTAssertNil(lock.spaceId)
      let committed = swipe.handle(event(sign * 30, phase: .changed), canStart: true, spaces: spaces())
      let target = sign < 0 ? 2 : 0
      XCTAssertEqual(committed.spaceId, "s\(target)")
      for tail in [event(sign * 200, phase: .changed), event(phase: .ended),
        event(sign * 300, phase: [], momentum: .began), event(sign * 100, phase: [], momentum: .changed),
        event(phase: [], momentum: .ended)] {
        let result = swipe.handle(tail, canStart: true, spaces: spaces(active: target))
        XCTAssertTrue(result.consumed); XCTAssertNil(result.spaceId)
      }
      XCTAssertEqual(swipe.handle(event(-sign * 60), canStart: true, spaces: spaces(active: target)).spaceId, "s1")
    }
  }

  func testVerticalAxisStaysLockedAndUnphasedWheelsModifiersAndOutsideStartsPassThrough() {
    var swipe = RadiusNativeSpaceSwipe()
    for sample in [event(2, y: 12), event(-100, y: 1, phase: .changed), event(phase: .ended)] {
      let result = swipe.handle(sample, canStart: true, spaces: spaces())
      XCTAssertFalse(result.consumed); XCTAssertNil(result.spaceId)
    }
    for sample in [event(-100, precise: false), event(-100, phase: []),
      event(-100, flags: .shift), event(-100, flags: .command),
      event(-100, flags: .option), event(-100, flags: .control),
      event(-100, phase: [], momentum: .began)] {
      swipe.reset()
      let result = swipe.handle(sample, canStart: true, spaces: spaces())
      XCTAssertFalse(result.consumed); XCTAssertNil(result.spaceId)
    }
    swipe.reset()
    XCTAssertFalse(swipe.handle(event(-60), canStart: false, spaces: spaces()).consumed)
    XCTAssertNil(swipe.handle(event(-60, phase: .changed), canStart: true, spaces: spaces()).spaceId,
      "Entering the sidebar midway through a page scroll must not capture it")
  }

  func testSmallCancelledAndReversedGesturesNeverSelect() {
    for samples in [[event(-12), event(phase: .ended)],
      [event(-30), event(-30, phase: .cancelled)],
      [event(-30), event(30, phase: .changed), event(phase: .ended)]] {
      var swipe = RadiusNativeSpaceSwipe()
      for sample in samples { XCTAssertNil(swipe.handle(sample, canStart: true, spaces: spaces()).spaceId) }
    }
  }

  func testEdgesDoNotWrapAndChangesDuringRecognitionInvalidateTheDestination() {
    for (active, delta) in [(0, CGFloat(100)), (2, CGFloat(-100))] {
      var swipe = RadiusNativeSpaceSwipe()
      XCTAssertNil(swipe.handle(event(delta), canStart: true, spaces: spaces(active: active)).spaceId)
      XCTAssertNil(swipe.handle(event(-delta * 3, phase: .changed), canStart: true, spaces: spaces(active: active)).spaceId)
    }
    for changed in [spaces(active: 2), spaces(count: 2), Array(spaces().reversed())] {
      var swipe = RadiusNativeSpaceSwipe()
      _ = swipe.handle(event(-12), canStart: true, spaces: spaces())
      XCTAssertNil(swipe.handle(event(-100, phase: .changed), canStart: true, spaces: changed).spaceId)
    }
    for unavailable in [spaces(active: 0, count: 1), spaces(count: 0), spaces(active: -1)] {
      var swipe = RadiusNativeSpaceSwipe()
      XCTAssertFalse(swipe.handle(event(-100), canStart: true, spaces: unavailable).consumed)
    }
  }

  func testRealCoreGraphicsTrackpadEventUsesAppKitPhasesAndPixelDeltas() throws {
    let cg = try XCTUnwrap(CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2,
      wheel1: 0, wheel2: -60, wheel3: 0))
    cg.setIntegerValueField(.scrollWheelEventScrollPhase, value: Int64(NSEvent.Phase.began.rawValue))
    let native = try XCTUnwrap(NSEvent(cgEvent: cg))
    XCTAssertTrue(native.hasPreciseScrollingDeltas)
    XCTAssertEqual(native.phase, .began)
    XCTAssertLessThan(native.scrollingDeltaX, 0)
    var swipe = RadiusNativeSpaceSwipe()
    XCTAssertEqual(swipe.handle(native, canStart: true, spaces: spaces()).spaceId, "s2")
  }

  func testNativeSidebarRoutingDraftSafetyAndGestureHandoffOnIsolatedDisplay() throws {
    guard let id = ProcessInfo.processInfo.environment["CODEX_VIRTUAL_DISPLAY_ID"].flatMap(UInt32.init) else {
      throw XCTSkip("Run under macos-virtual-display-lab for native gesture routing")
    }
    let screen = try XCTUnwrap(NSScreen.screens.first {
      ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == id
    })
    let foreground = NSWorkspace.shared.frontmostApplication?.processIdentifier
    let window = Panel(contentRect: .init(x: screen.frame.minX + 40, y: screen.frame.minY + 40,
      width: 900, height: 700), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    XCTAssertTrue(screen.frame.contains(window.frame))
    let canvas = try XCTUnwrap(window.contentView)
    let source = NSView(frame: canvas.bounds); canvas.addSubview(source)
    let second = NSView(frame: canvas.bounds); canvas.addSubview(second)
    var intents: [[String: Any]] = []
    let suite = "RadiusNativeSpaceSwipeTests.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let store = RadiusNativeSidebarPreferenceStore(defaults: defaults)
    func state(_ active: Int, collapsed: Bool = false, fullscreen: Bool = false) -> RadiusNativeBrowserShellState {
      .init(shellId: "swipe-\(active)", spaces: spaces(active: active),
        spaceCreation: .init(profileId: "same-profile", profiles: [.init(id: "same-profile", name: "Default")]),
        sidebarCollapsed: collapsed, sidebarWidth: 260, contentFullscreen: fullscreen)
    }
    let a = RadiusNativeBrowserShellController(sourceView: source, state: state(1),
      intentHandler: { intents.append($0) }, sidebarPreferenceStore: store)
    let b = RadiusNativeBrowserShellController(sourceView: second, state: state(2),
      intentHandler: { intents.append($0) }, sidebarPreferenceStore: store)
    XCTAssertTrue(a.attach()); XCTAssertTrue(b.attach())
    defer { a.detach(); b.detach() }
    XCTAssertTrue(b.setSpacePresented(false))
    window.orderFront(nil); canvas.layoutSubtreeIfNeeded()
    func sample(_ x: CGFloat = -60, at point: CGPoint = .init(x: 120, y: 300),
      phase: NSEvent.Phase = .began, momentum: NSEvent.Phase = []) -> Scroll {
      let scroll = event(x, phase: phase, momentum: momentum)
      scroll.targetWindow = window; scroll.location = canvas.convert(point, to: nil)
      return scroll
    }
    func descendants(_ view: NSView) -> [NSView] { view.subviews.flatMap { [$0] + descendants($0) } }
    let form = try XCTUnwrap(descendants(canvas).compactMap { $0 as? RadiusNativeSpaceCreationView }.first)
    let plus = try XCTUnwrap(descendants(canvas).compactMap { $0 as? RadiusNativeAddSpaceButton }.first)
    let page = sample(at: .init(x: 700, y: 300))
    XCTAssertTrue(a.handleSpaceSwipeEvent(page) === page)
    XCTAssertNotNil(a.handleSpaceSwipeEvent(sample(phase: .changed)), "Don't steal a gesture that began over a webpage")
    let vertical = sample(); vertical.dx = 2; vertical.dy = 60
    XCTAssertTrue(a.handleSpaceSwipeEvent(vertical) === vertical)
    window.eligible = false
    XCTAssertNotNil(a.handleSpaceSwipeEvent(sample()))
    window.eligible = true
    plus.performClick(nil)
    XCTAssertFalse(form.isHidden)
    form.nameField.stringValue = "Unsaved draft"
    XCTAssertNotNil(a.handleSpaceSwipeEvent(sample()))
    XCTAssertEqual(form.nameField.stringValue, "Unsaved draft")
    XCTAssertFalse(form.isHidden)
    form.cancelButton.performClick(nil)
    XCTAssertTrue(intents.isEmpty)
    XCTAssertNil(a.handleSpaceSwipeEvent(sample(-12)))
    // Exercise the installed local monitor, not just the routing entrypoint.
    NSApplication.shared.sendEvent(sample(-40, phase: .changed))
    XCTAssertEqual(intents.compactMap { $0["spaceId"] as? String }, ["s2"])
    XCTAssertEqual(intents.last?["action"] as? String, "select-space")
    XCTAssertEqual(intents.last?["shellId"] as? String, "swipe-1")
    XCTAssertTrue(b.presentSpace(from: a, direction: 1))
    XCTAssertNil(b.handleSpaceSwipeEvent(sample(-100, phase: .changed)))
    XCTAssertNil(b.handleSpaceSwipeEvent(sample(0, phase: .ended)))
    XCTAssertNil(b.handleSpaceSwipeEvent(sample(-200, phase: [], momentum: .changed)))
    XCTAssertEqual(intents.count, 1, "A new shell must inherit the already-consumed horizontal tail")
    XCTAssertNotNil(a.handleSpaceSwipeEvent(sample()), "Hidden shells must not issue gestures")
    XCTAssertNil(b.handleSpaceSwipeEvent(sample(60)))
    XCTAssertEqual(intents.compactMap { $0["spaceId"] as? String }, ["s2", "s1"])
    a.debugSetReducedMotion(true)
    XCTAssertTrue(a.presentSpace(from: b, direction: -1))
    XCTAssertNil(a.handleSpaceSwipeEvent(sample(200, phase: .changed)))
    XCTAssertNil(a.handleSpaceSwipeEvent(sample(0, phase: .ended)))
    XCTAssertNil(a.handleSpaceSwipeEvent(sample(200, phase: [], momentum: .ended)))
    XCTAssertEqual(intents.count, 2, "Reduced Motion must keep the same one-Space-per-gesture behavior")
    XCTAssertFalse(window.actuallyKey)
    XCTAssertEqual(NSWorkspace.shared.frontmostApplication?.processIdentifier, foreground)
  }

  func testSmallPhasedScrollsPageTheWholeSpaceWithoutPanningItsTabList() throws {
    guard let id = ProcessInfo.processInfo.environment["CODEX_VIRTUAL_DISPLAY_ID"].flatMap(UInt32.init) else {
      throw XCTSkip("Run under macos-virtual-display-lab for native gesture routing")
    }
    let screen = try XCTUnwrap(NSScreen.screens.first {
      ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == id
    })
    let window = Panel(contentRect: .init(x: screen.frame.minX + 40, y: screen.frame.minY + 40,
      width: 900, height: 700), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let foreground = NSWorkspace.shared.frontmostApplication?.processIdentifier
    let canvas = try XCTUnwrap(window.contentView)
    let suite = "WholeSpaceSwipe.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    var intents: [[String: Any]] = []
    let shells = (1...2).map { active in
      let controller = RadiusNativeBrowserShellController(sourceView: canvas,
        state: .init(shellId: "swipe-\(active)", spaces: spaces(active: active), activeTabId: active * 100,
          sidebarWidth: 260, tabs: (0..<40).map { .init(tabId: active * 100 + $0,
            title: "Space \(active) tab \($0)", url: "about:blank", active: $0 == 0) }),
        intentHandler: { intents.append($0) }, sidebarPreferenceStore: .init(defaults: defaults))
      XCTAssertTrue(controller.attach())
      return controller
    }
    defer { shells.reversed().forEach { $0.detach() }; window.close(); defaults.removePersistentDomain(forName: suite) }
    XCTAssertTrue(shells[1].setSpacePresented(false))
    window.orderFront(nil); canvas.layoutSubtreeIfNeeded()
    func descendants(_ view: NSView) -> [NSView] { view.subviews.flatMap { [$0] + descendants($0) } }
    let scrolls = descendants(canvas).compactMap { $0 as? RadiusNativeShellScrollView }
      .filter { $0.documentView is RadiusNativeShellDocumentView }
    XCTAssertEqual(scrolls.count, 2)
    for scroll in scrolls {
      scroll.documentView?.setFrameSize(.init(width: scroll.contentView.bounds.width + 15, height: 2000))
    }
    var origins: [CGFloat] = []
    let observers = scrolls.map { scroll in
      let recordOrigin: @MainActor @Sendable () -> Void = { origins.append(scroll.contentView.bounds.minX) }
      return NotificationCenter.default.addObserver(forName: NSView.boundsDidChangeNotification,
        object: scroll.contentView, queue: nil) { _ in
          MainActor.assumeIsolated { recordOrigin() }
        }
    }
    defer { observers.forEach(NotificationCenter.default.removeObserver) }
    func send(_ x: Int32, phase: NSEvent.Phase, momentum: NSEvent.Phase = []) throws {
      let native = try sidebarTrackpadEvent(x: x, phase: phase, momentum: momentum, window: window)
      // Synthetic CG scroll events don't retain an AppKit window. Route the
      // same phased deltas using the window-local fixture, then let the real
      // NSScrollView process every event that the recognizer passes through.
      let sample = event(native.scrollingDeltaX, phase: native.phase, momentum: native.momentumPhase)
      sample.targetWindow = window; sample.location = canvas.convert(.init(x: 120, y: 300), to: nil)
      let shell = try XCTUnwrap(shells.first(where: \.isSpacePresented))
      if shell.handleSpaceSwipeEvent(sample) != nil {
        let scroll = try XCTUnwrap(scrolls.first { !$0.isHiddenOrHasHiddenAncestor })
        scroll.scrollWheel(with: native)
      }
      RunLoop.current.run(until: Date().addingTimeInterval(0.01))
      XCTAssertTrue(scrolls.allSatisfy { $0.contentView.bounds.minX == 0 })
    }
    for (from, to, delta) in [(0, 1, Int32(-1)), (1, 0, Int32(1))] {
      let count = intents.count
      try send(delta * 4, phase: .began)
      XCTAssertEqual(intents.count, count, "Sub-threshold input neither switches nor pans rows")
      try send(delta * 8, phase: .changed)
      try send(delta * 40, phase: .changed)
      XCTAssertEqual(intents.count, count + 1)
      XCTAssertEqual(intents.last?["spaceId"] as? String, "s\(to + 1)")
      XCTAssertTrue(shells[to].presentSpace(from: shells[from], direction: to > from ? 1 : -1))
      let pager = RadiusNativeSpacePageHost.forWindow(window)
      XCTAssertTrue(pager.isAnimating, "The whole retained space page, not NSClipView, owns the transition")
      try send(delta * 100, phase: .changed)
      try send(0, phase: .ended)
      try send(delta * 100, phase: [], momentum: .began)
      try send(0, phase: [], momentum: .ended)
      RunLoop.current.run(until: Date().addingTimeInterval(0.1))
      XCTAssertFalse(pager.isAnimating)
      XCTAssertTrue(shells[to].isSpacePresented)
      XCTAssertFalse(shells[from].isSpacePresented)
      XCTAssertEqual(intents.count, count + 1, "Momentum cannot scroll rows or select another space")
    }
    XCTAssertTrue(origins.allSatisfy { $0 == 0 }, "No transient sideways tab-list offset: \(origins)")
    XCTAssertFalse(window.actuallyKey)
    XCTAssertEqual(NSWorkspace.shared.frontmostApplication?.processIdentifier, foreground)
  }
}
