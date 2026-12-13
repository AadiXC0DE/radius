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

  func testAddressChangesInPlaceWhenSwipeCommits() throws {
    try exerciseSwipe(differentControls: false)
  }

  func testWholeAddressBarTravelsWhenTheControlsDiffer() throws {
    try exerciseSwipe(differentControls: true)
  }

  private func exerciseSwipe(differentControls: Bool) throws {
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
        singlePaneLayout: .init(enabled: index == 0 || !differentControls, targetWebContentsId: index + 1),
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
    func visibleAddresses(in view: NSView) -> [NSTextField] {
      guard !view.isHidden else { return [] }
      if view is RadiusNativeOmniboxActivationView {
        return view.subviews.compactMap { $0 as? NSTextField }.filter { !$0.isHidden }
      }
      return view.subviews.flatMap { visibleAddresses(in: $0) }
    }
    func movingBar() -> NSView? {
      canvas.subviews.first { $0.identifier?.rawValue == "radius.space.address-transition" }
    }
    let initialField = try XCTUnwrap(visibleAddresses(in: canvas).first)
    let addressOrigin = initialField.convert(CGPoint.zero, to: canvas)
    func assertAddress(_ domain: String, line: UInt = #line) {
      let fields = visibleAddresses(in: canvas)
      XCTAssertEqual(fields.count, 1, line: line)
      guard let field = fields.first else { return }
      XCTAssertTrue(field.stringValue.contains(domain), field.stringValue, line: line)
      XCTAssertEqual(field.convert(CGPoint.zero, to: canvas), addressOrigin, line: line)
    }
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
    assertAddress("alpha.example")
    try capture("resting")
    swipe(-52, phase: .began)
    if differentControls {
      let bar = try XCTUnwrap(movingBar())
      let track = try XCTUnwrap(bar.layer?.sublayers?.first)
      XCTAssertEqual(track.sublayerTransform.m41, -26, accuracy: 0.01)
      XCTAssertTrue(bar.isAccessibilityHidden())
      let pictures = try XCTUnwrap(track.sublayers)
      // Hidden peer shells must supply painted controls as well as geometry.
      func hasPaint(_ picture: CALayer) -> Bool {
        guard let contents = picture.contents else { return false }
        let bitmap = NSBitmapImageRep(cgImage: contents as! CGImage)
        for y in stride(from: 0, to: bitmap.pixelsHigh, by: 2) {
          for x in stride(from: 0, to: bitmap.pixelsWide, by: 2) {
            if (bitmap.colorAt(x: x, y: y)?.alphaComponent ?? 0) > 0.1 { return true }
          }
        }
        return false
      }
      XCTAssertTrue(pictures.contains { $0.frame.midX < 260 && hasPaint($0) })
      XCTAssertTrue(pictures.contains { $0.frame.midX > 260 && hasPaint($0) })
    } else { XCTAssertNil(movingBar()) }
    assertAddress("alpha.example")
    try capture("swipe-left")
    swipe(-104)
    try capture("incoming")
    swipe(104)
    assertAddress("alpha.example")
    try capture("reversed")
    swipe(0, phase: .cancelled); host.settle()
    XCTAssertNil(movingBar())
    assertAddress("alpha.example")
    try capture("restored")
    swipe(-468, phase: .began)
    assertAddress("alpha.example")
    swipe(0, phase: .ended)
    if differentControls {
      XCTAssertNotNil(movingBar()?.layer?.sublayers?.first?.animation(forKey: "radius.space.swipe-landing"))
    }
    XCTAssertTrue(shells[1].presentSpace(from: shells[0], direction: 1))
    activeIndex = 1
    assertAddress("bravo.example")
    try capture("released")
    let deadline = Date().addingTimeInterval(1)
    while host.isAnimating && Date() < deadline {
      RunLoop.current.run(until: Date().addingTimeInterval(0.01))
    }
    assertAddress("bravo.example")
    XCTAssertNil(movingBar())
    try capture("committed")
    shells[1].debugSetReducedMotion(true)
    swipe(100, phase: .began)
    XCTAssertNil(movingBar())
    assertAddress("bravo.example")
    swipe(0, phase: .cancelled)
    XCTAssertTrue(shells[0].presentSpace(from: shells[1], direction: -1))
    assertAddress("alpha.example")
    XCTAssertEqual(NSWorkspace.shared.frontmostApplication?.processIdentifier, foreground)
  }
}
