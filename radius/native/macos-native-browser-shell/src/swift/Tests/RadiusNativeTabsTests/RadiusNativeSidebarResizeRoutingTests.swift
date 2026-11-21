import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeSidebarResizeRoutingTests: XCTestCase {
  private final class DragWindow: NSWindow {
    var reportsVisible = false
    var dragEvents: [NSEvent] = []
    override var isVisible: Bool { reportsVisible }
    override func performDrag(with event: NSEvent) { dragEvents.append(event) }
  }

  private func descendants(_ view: NSView) -> [NSView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }

  func testRetainedSpacePagesCannotStealResizePressesForWindowDragging() throws {
    _ = NSApplication.shared
    let window = DragWindow(contentRect: CGRect(x: 0, y: 0, width: 1100, height: 720),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let canvas = try XCTUnwrap(window.contentView)
    let source = NSView(frame: canvas.bounds)
    canvas.addSubview(source)
    let suite = "SidebarResizeRouting.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    let state = RadiusNativeBrowserShellState(shellId: suite, activeTabId: 11,
      sidebarWidth: 248, singlePaneLayout: .init(enabled: true, targetWebContentsId: 11),
      tabs: [.init(tabId: 11, title: "Page", url: "about:blank", active: true)])
    let controller = RadiusNativeBrowserShellController(sourceView: source, state: state,
      intentHandler: { _ in }, sidebarPreferenceStore: .init(defaults: defaults))
    controller.debugSetReducedMotion(true)
    XCTAssertTrue(controller.attach())
    defer {
      window.reportsVisible = false
      controller.detach()
      window.close()
      defaults.removePersistentDomain(forName: suite)
    }
    let handle = try XCTUnwrap(descendants(canvas).compactMap { $0 as? RadiusNativeSidebarResizeHandle }.first)
    let sidebar = try XCTUnwrap(descendants(canvas).compactMap { $0 as? RadiusNativeShellMaterialView }.first)
    window.reportsVisible = true
    // The retained host is mounted in real Space windows, above each shell root.
    XCTAssertTrue(controller.setSpacePresented(true))
    canvas.layoutSubtreeIfNeeded()
    XCTAssertFalse(RadiusNativeSpacePageHost.forWindow(window).surface.isHidden)
    var resizeRequests: [CGFloat] = []
    handle.onResize = { resizeRequests.append($0) }
    for y: CGFloat in [20, 150, 350, 600, 690] {
      for x: CGFloat in [0.5, 4, 6, 9.5] {
        let location = handle.convert(CGPoint(x: x, y: y), to: nil)
        let down = try XCTUnwrap(NSEvent.mouseEvent(with: .leftMouseDown, location: location,
          modifierFlags: [], timestamp: 1, windowNumber: window.windowNumber,
          context: nil, eventNumber: 1, clickCount: 1, pressure: 1))
        let point = canvas.superview.map { $0.convert(location, from: nil) }
          ?? canvas.convert(location, from: nil)
        let receiver = canvas.hitTest(point)
        XCTAssertTrue(receiver === handle,
          "Resize x=\(x), y=\(y) intercepted by \(String(describing: receiver))")
        // Even a forwarded press must fail the window-drag background gate.
        sidebar.mouseDown(with: down)
        XCTAssertTrue(window.dragEvents.isEmpty)
        receiver?.mouseDown(with: down)
        XCTAssertTrue(window.dragEvents.isEmpty, "The actual hit receiver must not start window dragging")
        guard receiver === handle else { continue }
        let drag = try XCTUnwrap(NSEvent.mouseEvent(with: .leftMouseDragged,
          location: CGPoint(x: location.x + 12, y: location.y), modifierFlags: [], timestamp: 2,
          windowNumber: window.windowNumber, context: nil, eventNumber: 2, clickCount: 1, pressure: 1))
        receiver?.mouseDragged(with: drag)
        XCTAssertEqual(resizeRequests.last, 260)
        handle.mouseUp(with: down)
      }
    }
    XCTAssertEqual(resizeRequests.count, 20)

    func centerHit() -> NSView? {
      let location = handle.convert(CGPoint(x: handle.bounds.midX, y: handle.bounds.midY), to: nil)
      let point = canvas.superview.map { $0.convert(location, from: nil) }
        ?? canvas.convert(location, from: nil)
      return canvas.hitTest(point)
    }
    let originalFrame = handle.convert(handle.bounds, to: canvas)
    XCTAssertTrue(controller.setSpacePresented(false))
    XCTAssertFalse(centerHit() === handle, "An inactive Space must not retain resize input")
    XCTAssertTrue(controller.setSpacePresented(true))
    XCTAssertTrue(centerHit() === handle)
    XCTAssertEqual(handle.convert(handle.bounds, to: canvas), originalFrame)

    XCTAssertTrue(controller.requestSidebarToggleFromShortcut())
    XCTAssertFalse(centerHit() === handle, "A collapsed sidebar must not retain resize input")
    XCTAssertTrue(controller.requestSidebarToggleFromShortcut())
    XCTAssertTrue(centerHit() === handle)

    let palette = NSView(frame: handle.convert(handle.bounds, to: canvas))
    canvas.addSubview(palette, positioned: .above, relativeTo: nil)
    XCTAssertTrue(centerHit() === palette, "Higher native overlays must still own their input")
    palette.removeFromSuperview()
    XCTAssertTrue(centerHit() === handle)

    controller.detach()
    XCTAssertTrue(controller.attach())
    XCTAssertTrue(controller.setSpacePresented(true))
    canvas.layoutSubtreeIfNeeded()
    XCTAssertTrue(centerHit() === handle, "Reattachment must restore the interaction-layer placement")
  }
}
