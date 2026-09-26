import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativePageTopWindowDragTests: XCTestCase {
  private final class DragWindow: NSWindow {
    var reportsVisible = false
    var dragEvents: [NSEvent] = []
    override var isVisible: Bool { reportsVisible }
    var actuallyVisible: Bool { super.isVisible }
    override func performDrag(with event: NSEvent) { dragEvents.append(event) }
  }

  private final class Page: NSView {
    override var isFlipped: Bool { true }
    var events: [NSEvent] = []
    override func mouseDown(with event: NSEvent) { events.append(event) }
    override func mouseDragged(with event: NSEvent) { events.append(event) }
    override func mouseUp(with event: NSEvent) { events.append(event) }
    override func scrollWheel(with event: NSEvent) { events.append(event) }
  }

  private func withShell(split: Bool = false, collapsed: Bool = false,
    _ body: (RadiusNativeBrowserShellController, DragWindow, NSView,
      RadiusNativePageTopWindowDragView, () -> RadiusNativeBrowserGeometry?) throws -> Void
  ) throws {
    _ = NSApplication.shared
    let window = DragWindow(contentRect: .init(x: 0, y: 0, width: 1100, height: 720),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let canvas = try XCTUnwrap(window.contentView)
    let source = NSView(frame: canvas.bounds); canvas.addSubview(source)
    let suite = "PageTopWindowDrag.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    let state = RadiusNativeBrowserShellState(shellId: suite, sidebarCollapsed: collapsed,
      activeTabId: 11, singlePaneLayout: .init(enabled: !split, targetWebContentsId: split ? nil : 11),
      nativeSplitControlEnabled: true,
      tabs: [.init(tabId: 11, title: "Page", url: "https://page.test", active: true),
        .init(tabId: 12, title: "Other", url: "https://other.test")],
      splitLayout: split ? .init(slots: [.init(id: "slot", root:
        .split(id: "split", axis: .horizontal, children: [
          .leaf(id: "cell-11", tabId: 11), .leaf(id: "cell-12", tabId: 12)
        ], sizes: [0.5, 0.5]))], activeSlotId: "slot", focusedCellId: "cell-11") : .init())
    var geometry: RadiusNativeBrowserGeometry?
    let controller = RadiusNativeBrowserShellController(sourceView: source, state: state,
      intentHandler: { _ in }, geometryHandler: { geometry = $0 },
      sidebarPreferenceStore: .init(defaults: defaults), chatPanelPreferenceStore: .init(defaults: defaults))
    controller.debugSetReducedMotion(true)
    XCTAssertTrue(controller.attach())
    canvas.layoutSubtreeIfNeeded()
    let region = try XCTUnwrap(descendants(canvas).compactMap { $0 as? RadiusNativePageTopWindowDragView }.first)
    window.reportsVisible = true
    defer {
      window.reportsVisible = false
      controller.detach(); window.close(); defaults.removePersistentDomain(forName: suite)
    }
    try body(controller, window, canvas, region, { geometry })
    XCTAssertFalse(window.actuallyVisible, "Never show a window or start a real WindowServer drag in unit tests")
  }

  private func descendants(_ view: NSView) -> [NSView] { view.subviews.flatMap { [$0] + descendants($0) } }

  private func event(in view: NSView, at point: CGPoint? = nil,
    type: NSEvent.EventType = .leftMouseDown, flags: NSEvent.ModifierFlags = [],
    windowNumber: Int? = nil) throws -> NSEvent {
    try XCTUnwrap(NSEvent.mouseEvent(with: type,
      location: view.convert(point ?? .init(x: view.bounds.midX, y: view.bounds.midY), to: nil),
      modifierFlags: flags, timestamp: 1, windowNumber: windowNumber ?? view.window!.windowNumber,
      context: nil, eventNumber: 1, clickCount: 1, pressure: 1))
  }

  private func hit(_ canvas: NSView, event: NSEvent) -> NSView? {
    canvas.hitTest(canvas.superview.map { $0.convert(event.locationInWindow, from: nil) }
      ?? canvas.convert(event.locationInWindow, from: nil))
  }

  func testGeometryOnlyUsesExistingGlassAndRejectsFullscreenMissingOrInvalidCards() {
    let bounds = CGRect(x: 0, y: 0, width: 1000, height: 700)
    for left: CGFloat in [6, 226, 366] {
      let card = CGRect(x: left, y: 6, width: 994 - left, height: 688)
      let frame = RadiusNativePageTopWindowDragGeometry.frame(in: bounds, browserCard: card, hidden: false)
      XCTAssertEqual(frame, CGRect(x: left, y: 0, width: card.width, height: 6))
      XCTAssertTrue(bounds.contains(frame))
      XCTAssertFalse(frame.intersects(card), "Not a single webpage pixel may become draggable chrome")
    }
    for card: CGRect? in [nil, .zero, bounds, CGRect(x: CGFloat.nan, y: 6, width: 10, height: 10)] {
      XCTAssertEqual(RadiusNativePageTopWindowDragGeometry.frame(in: bounds, browserCard: card, hidden: false), .zero)
    }
    XCTAssertEqual(RadiusNativePageTopWindowDragGeometry.frame(in: bounds,
      browserCard: .init(x: 6, y: 30, width: 988, height: 660), hidden: false).height, 6,
      "A larger toolbar/content gap must not grow the drag region over other chrome")
    XCTAssertEqual(RadiusNativePageTopWindowDragGeometry.frame(in: bounds,
      browserCard: bounds.insetBy(dx: 6, dy: 6), hidden: true), .zero)
  }

  func testTopGlassHandsOriginalMouseDownToAppKitAcrossSidebarAndPaneLayouts() throws {
    for split in [false, true] {
      for collapsed in [false, true] {
        try withShell(split: split, collapsed: collapsed) { controller, window, canvas, region, geometry in
          for size in [CGSize(width: 1100, height: 720), CGSize(width: 900, height: 600)] {
            window.setContentSize(size); canvas.layoutSubtreeIfNeeded()
            let card = try XCTUnwrap(geometry()?.browserCardFrame)
            XCTAssertEqual(region.frame.minX, card.x)
            XCTAssertEqual(region.frame.width, card.width)
            XCTAssertEqual(region.frame.maxY, card.y)
            XCTAssertEqual(region.frame.height, 6)
            for x in [region.bounds.minX + 1, region.bounds.midX, region.bounds.maxX - 1] {
              let down = try event(in: region, at: .init(x: x, y: 3))
              let receiver = hit(canvas, event: down)
              XCTAssertTrue(receiver === region)
              let count = window.dragEvents.count
              receiver?.mouseDown(with: down)
              XCTAssertEqual(window.dragEvents.count, count + 1)
              XCTAssertTrue(window.dragEvents.last === down)
            }
          }
          if collapsed {
            XCTAssertTrue(controller.revealCollapsedSidebarOverlay())
            let down = try event(in: region)
            XCTAssertTrue(hit(canvas, event: down) === region)
            region.mouseDown(with: down)
            XCTAssertTrue(window.dragEvents.last === down)
          }
        }
      }
    }
  }

  func testPageTopControlsSelectionAndDragsKeepTheirNativeHitTargets() throws {
    try withShell { _, window, canvas, region, geometry in
      let card = try XCTUnwrap(geometry()?.browserCardFrame)
      let root = try XCTUnwrap(region.superview)
      let pageFrame = CGRect(x: card.x, y: card.y, width: card.width, height: card.height)
      let page = Page(frame: canvas.convert(pageFrame, from: root))
      page.wantsLayer = true; page.layer?.zPosition = 1000
      canvas.addSubview(page, positioned: .above, relativeTo: nil)
      let button = NSButton(frame: .init(x: 20, y: 0, width: 90, height: 20))
      let field = NSTextField(frame: .init(x: 120, y: 0, width: 140, height: 20))
      page.addSubview(button); page.addSubview(field)
      for control in [button as NSView, field] {
        let down = try event(in: control, at: .init(x: 5, y: 1))
        let receiver = hit(canvas, event: down)
        XCTAssertTrue(receiver === control || receiver?.isDescendant(of: control) == true)
        region.mouseDown(with: down) // A forwarded page event must still fail closed.
      }
      for y: CGFloat in [0, 1, 4, 12, 24, 100] {
        for type: NSEvent.EventType in [.leftMouseDown, .leftMouseDragged, .leftMouseUp] {
          let input = try event(in: page, at: .init(x: 300, y: y), type: type)
          XCTAssertTrue(hit(canvas, event: input) === page)
          switch type {
          case .leftMouseDown: page.mouseDown(with: input)
          case .leftMouseDragged: page.mouseDragged(with: input)
          default: page.mouseUp(with: input)
          }
          XCTAssertTrue(page.events.last === input)
          region.mouseDown(with: input)
        }
      }
      XCTAssertEqual(page.events.count, 18)
      XCTAssertTrue(window.dragEvents.isEmpty)
      let glassDown = try event(in: region)
      XCTAssertTrue(hit(canvas, event: glassDown) === region,
        "Guest promotion in the NSView tree must not cover the glass outside its viewport")
      region.mouseDown(with: glassDown)
      XCTAssertTrue(window.dragEvents.last === glassDown)
    }
  }

  func testOverlaysForeignEventsAndUnavailableWindowsCannotStartDrag() throws {
    try withShell { controller, window, canvas, region, _ in
      let down = try event(in: region)
      let overlay = NSView(frame: region.convert(region.bounds, to: canvas))
      canvas.addSubview(overlay, positioned: .above, relativeTo: nil)
      XCTAssertTrue(hit(canvas, event: down) === overlay)
      region.mouseDown(with: down)
      overlay.removeFromSuperview()
      for type: NSEvent.EventType in [.rightMouseDown, .leftMouseDragged, .leftMouseUp] {
        region.mouseDown(with: try event(in: region, type: type))
      }
      region.mouseDown(with: try event(in: region, flags: [.control]))
      region.mouseDown(with: try event(in: region, windowNumber: 0))
      window.isMovable = false; region.mouseDown(with: down); window.isMovable = true
      region.isHidden = true; region.mouseDown(with: down); region.isHidden = false
      window.reportsVisible = false; region.mouseDown(with: down); window.reportsVisible = true
      XCTAssertTrue(window.dragEvents.isEmpty)
      region.mouseDown(with: down)
      XCTAssertEqual(window.dragEvents.count, 1)
      controller.detach()
      region.mouseDown(with: down)
      XCTAssertEqual(window.dragEvents.count, 1)
    }
  }

  func testContentFullscreenRemovesTheDragTargetAndRestoresItOnExit() throws {
    try withShell { controller, window, _, region, _ in
      let regular = controller.state
      let fullscreen = RadiusNativeBrowserShellState(shellId: regular.shellId, activeTabId: 11,
        contentFullscreen: true, tabs: regular.tabs)
      controller.update(state: fullscreen, animated: false)
      XCTAssertTrue(region.isHidden)
      XCTAssertEqual(region.frame, .zero)
      XCTAssertTrue(window.dragEvents.isEmpty)
      controller.update(state: regular, animated: false)
      XCTAssertFalse(region.isHidden)
      XCTAssertEqual(region.frame.height, 6)
    }
  }
}
