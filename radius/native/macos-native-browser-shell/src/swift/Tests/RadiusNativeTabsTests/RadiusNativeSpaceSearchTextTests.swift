import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeSpaceSearchTextTests: XCTestCase {
  private final class Scroll: NSEvent {
    var dx: CGFloat = 0
    var scrollPhase: NSEvent.Phase = .began
    weak var target: NSWindow?
    var point = CGPoint.zero
    override var type: NSEvent.EventType { .scrollWheel }
    override var scrollingDeltaX: CGFloat { dx }
    override var scrollingDeltaY: CGFloat { 0 }
    override var phase: NSEvent.Phase { scrollPhase }
    override var momentumPhase: NSEvent.Phase { [] }
    override var hasPreciseScrollingDeltas: Bool { true }
    override var modifierFlags: NSEvent.ModifierFlags { [] }
    override var window: NSWindow? { target }
    override var locationInWindow: CGPoint { point }
  }

  func testRealShellSearchLabelsSlideInsideFixedBarOnIsolatedDisplay() throws {
    guard let id = ProcessInfo.processInfo.environment["CODEX_VIRTUAL_DISPLAY_ID"].flatMap(UInt32.init) else {
      throw XCTSkip("Run under macos-virtual-display-lab for rendered search text")
    }
    let screen = try XCTUnwrap(NSScreen.screens.first {
      ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == id
    })
    let foreground = NSWorkspace.shared.frontmostApplication?.processIdentifier
    let window = NSPanel(contentRect: .init(x: screen.frame.minX + 40, y: screen.frame.minY + 40,
      width: 900, height: 700), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let canvas = try XCTUnwrap(window.contentView)
    let suite = "SpaceSearchText.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    var shells: [RadiusNativeBrowserShellController] = []
    defer { shells.reversed().forEach { $0.detach() }; window.close(); defaults.removePersistentDomain(forName: suite) }
    for index in 0..<2 {
      let url = index == 0 ? "https://alpha.example/projects" : "https://bravo.example/research"
      let state = RadiusNativeBrowserShellState(shellId: "search-\(index)",
        spaces: (0..<2).map { .init(id: "s\($0)", name: "Space \($0)", color: "#7788aa", active: $0 == index) },
        activeTabId: index + 1, sidebarWidth: 260,
        singlePaneLayout: .init(enabled: true, targetWebContentsId: index + 1),
        addressBarPresentation: .init(tabId: index + 1, url: url),
        tabs: [.init(tabId: index + 1, title: "Space \(index)", url: url, active: true)])
      let controller = RadiusNativeBrowserShellController(sourceView: canvas, state: state,
        intentDelivery: .legacyJSON { _ in }, sidebarPreferenceStore: .init(defaults: defaults))
      XCTAssertTrue(controller.attach()); shells.append(controller)
      XCTAssertTrue(controller.setSpacePresented(index == 0))
      controller.debugSetReducedMotion(false)
    }
    window.orderFront(nil); canvas.layoutSubtreeIfNeeded()
    XCTAssertTrue(screen.frame.contains(window.frame)); XCTAssertFalse(window.isKeyWindow)
    func capture(_ name: String) throws {
      guard let path = ProcessInfo.processInfo.environment["RADIUS_SPACE_SEARCH_CAPTURE"] else { return }
      let directory = URL(fileURLWithPath: path, isDirectory: true)
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      canvas.layoutSubtreeIfNeeded(); canvas.displayIfNeeded()
      let rect = CGRect(x: 0, y: canvas.bounds.height - 180, width: 280, height: 180)
      let bitmap = try XCTUnwrap(canvas.bitmapImageRepForCachingDisplay(in: rect))
      canvas.cacheDisplay(in: rect, to: bitmap)
      try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
        .write(to: directory.appendingPathComponent(name + ".png"))
    }
    let host = RadiusNativeSpacePageHost.forWindow(window)
    var activeIndex = 0
    func swipe(_ x: CGFloat, phase: NSEvent.Phase = .changed) {
      let event = Scroll(); event.dx = x; event.scrollPhase = phase; event.target = window
      event.point = .init(x: 120, y: 300)
      XCTAssertNil(shells[activeIndex].handleSpaceSwipeEvent(event))
    }
    try capture("resting")
    swipe(-52, phase: .began)
    XCTAssertFalse(canvas.subviews.contains { $0 is RadiusNativeSpaceSearchText })
    try capture("swipe-left")
    swipe(-104)
    try capture("incoming")
    swipe(104)
    try capture("reversed")
    swipe(0, phase: .cancelled); host.settle()
    XCTAssertFalse(canvas.subviews.contains { $0 is RadiusNativeSpaceSearchText })
    try capture("restored")
    swipe(-468, phase: .began)
    swipe(0, phase: .ended)
    XCTAssertTrue(shells[1].presentSpace(from: shells[0], direction: 1))
    activeIndex = 1
    let text = canvas.subviews.compactMap { $0 as? RadiusNativeSpaceSearchText }
    XCTAssertEqual(text.count, 2)
    XCTAssertTrue(text.allSatisfy { !$0.frame.isEmpty && !$0.isHidden })
    try capture("released")
    let deadline = Date().addingTimeInterval(1)
    while host.isAnimating && Date() < deadline {
      RunLoop.current.run(until: Date().addingTimeInterval(0.01))
    }
    XCTAssertFalse(canvas.subviews.contains { $0 is RadiusNativeSpaceSearchText })
    try capture("committed")
    shells[1].debugSetReducedMotion(true)
    swipe(100, phase: .began)
    XCTAssertFalse(canvas.subviews.contains { $0 is RadiusNativeSpaceSearchText })
    swipe(0, phase: .cancelled)
    XCTAssertEqual(NSWorkspace.shared.frontmostApplication?.processIdentifier, foreground)
  }

  func testSearchTextWaitsForCommittedReleaseAndOnlyAnimatesDifferentText() throws {
    _ = NSApplication.shared
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 260, height: 700),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let home = try XCTUnwrap(window.contentView)
    var now = 0.0
    let clock = RadiusRowAnimationClock(now: { now }, automaticallyDriven: false)
    let host = RadiusNativeSpacePageHost(clock: clock)
    let pages = (0..<3).map { _ in RadiusNativeSpacePageView(frame: home.bounds) }
    let bars = (0..<3).map { index in
      let bar = RadiusNativeOmniboxActivationView(frame: .init(x: 10, y: 40, width: 240, height: 32))
      bar.update(presentation: .init(tabId: index + 1, url: "https://space\(index).example"),
        activeTab: .init(tabId: index + 1, title: "Space \(index)", url: "https://space\(index).example"), dark: false)
      home.addSubview(bar); bar.layoutSubtreeIfNeeded()
      return bar
    }
    let fields = bars.map(\.spaceTransitionTextField)
    for index in pages.indices {
      home.addSubview(pages[index])
      host.register(pages[index], in: home, presented: index == 1, searchText: { fields[index] })
      host.update(pages[index], eligible: true, spaceId: "s\(index)")
    }
    defer { pages.forEach { host.unregister($0) }; window.close() }
    let barFrames = bars.map(\.frame), fieldFrames = fields.map(\.frame)
    let spaces = (0..<3).map { RadiusNativeSpace(id: "s\($0)", name: "Space \($0)", color: "#7788aa", active: $0 == 1) }
    func overlays() -> [RadiusNativeSpaceSearchText] { home.subviews.compactMap { $0 as? RadiusNativeSpaceSearchText } }
    func offsets() -> [CGFloat] {
      overlays().compactMap { $0.subviews.first?.layer?.sublayerTransform.m41 }.sorted()
    }
    host.trackSwipe(from: pages[1], spaces: spaces, translation: -65)
    XCTAssertTrue(overlays().isEmpty, "The title stays still until release")
    XCTAssertTrue(fields.allSatisfy { !$0.isHidden })
    XCTAssertEqual(bars.map(\.frame), barFrames)
    XCTAssertEqual(fields.map(\.frame), fieldFrames)
    host.trackSwipe(from: pages[1], spaces: spaces, translation: 52)
    XCTAssertTrue(overlays().isEmpty, "Reversing the gesture does not animate the title")
    host.cancelSwipe(from: pages[1], animated: true)
    now += 0.04; clock.advance()
    XCTAssertTrue(overlays().isEmpty, "Cancelling does not animate the title")
    host.trackSwipe(from: pages[1], spaces: spaces, translation: 0)
    XCTAssertTrue(overlays().isEmpty)
    host.cancelSwipe(from: pages[1], animated: false)
    XCTAssertTrue(overlays().isEmpty)
    XCTAssertTrue(fields.allSatisfy { !$0.isHidden })

    // A nearly complete swipe still starts a full text transition on release.
    host.trackSwipe(from: pages[1], spaces: spaces, translation: -234)
    XCTAssertTrue(host.select(pages[2], direction: 1, animated: true))
    XCTAssertEqual(host.position, 0.9, accuracy: 0.001)
    XCTAssertEqual(offsets(), [0, 260])
    XCTAssertEqual(overlays().map(\.alphaValue).sorted(), [0, 1])
    XCTAssertTrue(overlays().allSatisfy { $0.hitTest(.zero) == nil && $0.isAccessibilityHidden() })
    now += 0.04; clock.advance()
    XCTAssertEqual(offsets()[0], -227.5, accuracy: 0.001)
    XCTAssertEqual(offsets()[1], 32.5, accuracy: 0.001)
    XCTAssertEqual(overlays().map(\.alphaValue).sorted(), [0.125, 0.875])
    now += 0.05; clock.advance()
    XCTAssertTrue(overlays().isEmpty)
    XCTAssertTrue(fields.allSatisfy { !$0.isHidden })

    fields[1].stringValue = fields[2].stringValue
    XCTAssertTrue(host.select(pages[1], direction: -1, animated: true))
    XCTAssertTrue(overlays().isEmpty, "Equal visible text never slides or fades")
    now += 0.1; clock.advance()
    fields[2].stringValue = "Different title"
    XCTAssertTrue(host.select(pages[2], direction: 1, animated: false))
    XCTAssertTrue(overlays().isEmpty, "Reduced Motion changes text immediately")
    XCTAssertTrue(host.select(pages[1], direction: -1, animated: true))
    XCTAssertEqual(offsets(), [-260, 0], "Selection in the other direction also starts at release")
    host.settle()
    XCTAssertTrue(overlays().isEmpty)
    XCTAssertFalse(window.isVisible)
  }

  func testTextPresentationTracksContentAndRestoresOriginalVisibility() throws {
    _ = NSApplication.shared
    let home = NSView(frame: .init(x: 0, y: 0, width: 300, height: 200))
    let field = NSTextField(labelWithString: "First address")
    field.frame = .init(x: 20, y: 30, width: 180, height: 17)
    home.addSubview(field)
    let presentation = RadiusNativeSpaceSearchText()
    presentation.present(field, in: home, translation: -20)
    let label = try XCTUnwrap(presentation.subviews.first?.subviews.first as? NSTextField)
    XCTAssertEqual(label.stringValue, "First address")
    XCTAssertEqual(presentation.frame, field.frame)
    XCTAssertTrue(field.isHidden)
    field.stringValue = "Updated address"
    presentation.present(field, in: home, translation: -40)
    XCTAssertEqual(label.stringValue, "Updated address")
    presentation.restore()
    XCTAssertFalse(field.isHidden)
    XCTAssertNil(presentation.superview)
    field.isHidden = true
    presentation.present(field, in: home, translation: 0)
    presentation.restore()
    XCTAssertTrue(field.isHidden, "An originally hidden label must stay hidden")
  }
}
