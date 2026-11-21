import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeTabHoverScrollbarTests: XCTestCase {
  private func request(count: Int = 2) throws -> RadiusNativeTabHoverCardRequest {
    try JSONDecoder().decode(RadiusNativeTabHoverCardRequest.self, from: JSONSerialization.data(withJSONObject: [
      "anchorRect": ["x": 20, "y": 40, "width": 220, "height": 32],
      "coordinateSpace": "view", "placement": "right",
      "title": "New Chat", "url": "radius://chat", "host": "",
      "items": (0..<count).map { ["title": "Chat \($0 + 1)", "url": "radius://chat", "host": ""] },
    ]))
  }

  private func previewUpdate() throws -> RadiusNativeTabHoverCardUpdate {
    let image = NSImage(size: .init(width: 132, height: 168), flipped: false) { rect in
      NSColor.white.setFill(); NSBezierPath(rect: rect).fill()
      NSColor.systemBlue.setFill()
      NSBezierPath(ovalIn: .init(x: 55, y: 85, width: 22, height: 16)).fill()
      return true
    }
    let bitmap = try XCTUnwrap(NSBitmapImageRep(data: try XCTUnwrap(image.tiffRepresentation)))
    let uri = "data:image/png;base64," + (try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))).base64EncodedString()
    return try JSONDecoder().decode(RadiusNativeTabHoverCardUpdate.self, from: JSONSerialization.data(withJSONObject: [
      "title": "New Chat", "url": "radius://chat", "host": "",
      "previewPanes": [
        ["tabId": 1, "title": "Chat 1", "rect": ["x": 0, "y": 0, "width": 0.5, "height": 1], "previewDataUri": uri],
        ["tabId": 2, "title": "Chat 2", "rect": ["x": 0.5, "y": 0, "width": 0.5, "height": 1], "previewDataUri": uri],
      ],
    ]))
  }

  private func assertNoScrollbars(_ scroll: NSScrollView, file: StaticString = #filePath, line: UInt = #line) {
    scroll.tile()
    scroll.layoutSubtreeIfNeeded()
    scroll.reflectScrolledClipView(scroll.contentView)
    scroll.flashScrollers()
    XCTAssertFalse(scroll.hasVerticalScroller, file: file, line: line)
    XCTAssertFalse(scroll.hasHorizontalScroller, file: file, line: line)
    func visibleScrollers(_ view: NSView) -> [NSView] {
      (view is NSScroller && !view.isHidden ? [view] : []) + view.subviews.flatMap(visibleScrollers)
    }
    XCTAssertTrue(visibleScrollers(scroll).isEmpty, "No scroller can flash or reserve an edge gutter", file: file, line: line)
    XCTAssertEqual(scroll.contentView.frame.width, scroll.bounds.width, accuracy: 0.001, file: file, line: line)
  }

  func testPreviewArrivalRetargetAndReversalNeverCreateScrollbars() throws {
    for style in [NSScroller.Style.legacy, .overlay] {
      for dark in [false, true] {
        let host = NSWindow(contentRect: .init(x: -12000, y: -12000, width: 900, height: 700),
          styleMask: [.borderless], backing: .buffered, defer: false)
        host.isReleasedWhenClosed = false
        defer { host.close() }
        XCTAssertFalse(NSScreen.screens.contains { $0.frame.intersects(host.frame) })
        host.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        let source = try XCTUnwrap(host.contentView)
        let session = RadiusNativeTabHoverCardSession(promptId: "no-scrollbar", request: try request(),
          sourceView: source, onEvent: { _ in })
        defer { session.dismiss() }
        XCTAssertTrue(session.present())
        let panel = try XCTUnwrap(host.childWindows?.first)
        XCTAssertFalse(NSScreen.screens.contains { $0.frame.intersects(panel.frame) })
        let scroll = try XCTUnwrap(panel.contentView as? NSScrollView)
        scroll.scrollerStyle = style
        assertNoScrollbars(scroll)
        let initialHeight = panel.frame.height
        XCTAssertTrue(session.update(try previewUpdate()))
        let card = try XCTUnwrap(scroll.documentView as? RadiusNativeTabHoverCardContentView)
        XCTAssertGreaterThan(card.preferredSize.height, initialHeight)
        // The offscreen window rounds fractional image heights up to whole points.
        XCTAssertEqual(panel.frame.height, ceil(card.preferredSize.height))
        XCTAssertEqual(card.bounds.height, scroll.contentSize.height)
        assertNoScrollbars(scroll)
        XCTAssertTrue(session.replace(with: try request(count: 1)))
        XCTAssertEqual(panel.frame.height, ceil(card.preferredSize.height))
        assertNoScrollbars(scroll)
        XCTAssertTrue(session.update(try previewUpdate()))
        XCTAssertEqual(panel.frame.height, ceil(card.preferredSize.height))
        assertNoScrollbars(scroll)
        XCTAssertEqual(card.debugActionButtonIDs, ["pin", "bookmark", "split"])
        XCTAssertTrue(session.replace(with: try request()))
        assertNoScrollbars(scroll)
        XCTAssertFalse(NSScreen.screens.contains { $0.frame.intersects(host.frame) || $0.frame.intersects(panel.frame) })
      }
    }
  }

  func testTrackpadAndWheelCannotMoveHoverCards() throws {
    try assertTrackpadAndWheelCannotMoveHoverCards()
  }

  func testLiveTrackpadAndWheelCannotMoveHoverCards() throws {
    guard let id = ProcessInfo.processInfo.environment["CODEX_VIRTUAL_DISPLAY_ID"].flatMap(UInt32.init),
      let screen = NSScreen.screens.first(where: {
        ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == id
      }) else { throw XCTSkip("Requires an owned virtual display") }
    try assertTrackpadAndWheelCannotMoveHoverCards(screen: screen)
  }

  private func assertTrackpadAndWheelCannotMoveHoverCards(screen: NSScreen? = nil) throws {
    let frontmost = NSWorkspace.shared.frontmostApplication?.processIdentifier
    for height: CGFloat in [700, 240] {
      let origin = screen.map { CGPoint(x: $0.frame.minX + 40, y: $0.frame.minY + 40) }
        ?? CGPoint(x: -12000, y: -12000)
      let host = NSPanel(contentRect: .init(origin: origin, size: .init(width: 900, height: height)),
        styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
      host.isReleasedWhenClosed = false
      defer { host.close() }
      if let screen {
        XCTAssertTrue(screen.frame.contains(host.frame))
        host.orderFront(nil)
      }
      let session = RadiusNativeTabHoverCardSession(promptId: "no-scroll", request: try request(),
        sourceView: try XCTUnwrap(host.contentView), onEvent: { _ in })
      defer { session.dismiss() }
      XCTAssertTrue(session.present())
      let panel = try XCTUnwrap(host.childWindows?.first)
      let scroll = try XCTUnwrap(panel.contentView as? NSScrollView)
      let card = try XCTUnwrap(scroll.documentView as? RadiusNativeTabHoverCardContentView)

      func assertStationary() throws {
        XCTAssertEqual(scroll.verticalScrollElasticity, .none)
        XCTAssertEqual(scroll.horizontalScrollElasticity, .none)
        let origin = scroll.contentView.bounds.origin
        let frame = panel.frame
        let phases: [(NSEvent.Phase, NSEvent.Phase)] = [
          (.began, []), (.changed, []), (.ended, []),
          ([], .began), ([], .changed), ([], .ended), ([], []),
        ]
        for (x, y): (Int32, Int32) in [(0, -80), (0, 80), (-80, 0), (80, 0), (-40, -80)] {
          for (phase, momentum) in phases {
            let event = try sidebarTrackpadEvent(x: x, y: y, phase: phase, momentum: momentum, window: panel)
            // Exercise the responder chain from the card and its image, labels,
            // and action buttons, not just a direct call on the scroll view.
            for target in [scroll, card] + card.subviews {
              target.scrollWheel(with: event)
              RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.001))
              XCTAssertEqual(scroll.contentView.bounds.origin, origin)
              XCTAssertEqual(panel.frame, frame)
            }
          }
        }
        let wheel = try XCTUnwrap(CGEvent(scrollWheelEvent2Source: nil, units: .line,
          wheelCount: 1, wheel1: -3, wheel2: 0, wheel3: 0))
        card.scrollWheel(with: try XCTUnwrap(NSEvent(cgEvent: wheel)))
        XCTAssertEqual(scroll.contentView.bounds.origin, origin)
        assertNoScrollbars(scroll)
      }

      try assertStationary()
      XCTAssertTrue(session.update(try previewUpdate()))
      if height == 240 { XCTAssertGreaterThan(card.bounds.height, scroll.contentSize.height) }
      try assertStationary()
      XCTAssertTrue(session.replace(with: try request(count: 1)))
      try assertStationary()
      if let screen {
        XCTAssertTrue(screen.frame.contains(panel.frame))
      } else {
        XCTAssertFalse(NSScreen.screens.contains { $0.frame.intersects(host.frame) || $0.frame.intersects(panel.frame) })
      }
    }
    XCTAssertEqual(NSWorkspace.shared.frontmostApplication?.processIdentifier, frontmost)
  }

  func testOversizedCardStillProgrammaticallyRevealsFooterWithoutScrollbarChrome() throws {
    let host = NSWindow(contentRect: .init(x: -12000, y: -12000, width: 900, height: 240),
      styleMask: [.borderless], backing: .buffered, defer: false)
    host.isReleasedWhenClosed = false
    defer { host.close() }
    XCTAssertFalse(NSScreen.screens.contains { $0.frame.intersects(host.frame) })
    let session = RadiusNativeTabHoverCardSession(promptId: "overflow", request: try request(count: 32),
      sourceView: try XCTUnwrap(host.contentView), onEvent: { _ in })
    defer { session.dismiss() }
    XCTAssertTrue(session.present())
    let panel = try XCTUnwrap(host.childWindows?.first)
    XCTAssertFalse(NSScreen.screens.contains { $0.frame.intersects(panel.frame) })
    let scroll = try XCTUnwrap(panel.contentView as? NSScrollView)
    let card = try XCTUnwrap(scroll.documentView as? RadiusNativeTabHoverCardContentView)
    XCTAssertGreaterThan(card.bounds.height, scroll.contentSize.height)
    let before = scroll.contentView.bounds.origin.y
    card.scroll(.init(x: 0, y: 80))
    XCTAssertGreaterThan(scroll.contentView.bounds.origin.y, before)
    assertNoScrollbars(scroll)
    let button = try XCTUnwrap(card.subviews.first { $0.accessibilityIdentifier() == "radius.tab-hover-card.action.pin" })
    XCTAssertTrue(card.scrollToVisible(button.frame))
    XCTAssertTrue(scroll.documentVisibleRect.contains(button.frame))
    XCTAssertTrue(button.accessibilityPerformPress())
    assertNoScrollbars(scroll)
    XCTAssertTrue(session.replace(with: try request()))
    XCTAssertEqual(scroll.contentView.bounds.origin.y, 0)
    assertNoScrollbars(scroll)
  }
}
