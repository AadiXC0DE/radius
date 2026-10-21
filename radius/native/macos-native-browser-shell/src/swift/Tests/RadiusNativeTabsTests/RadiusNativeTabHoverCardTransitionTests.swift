import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeTabHoverCardTransitionTests: XCTestCase {
  private func request(y: Double, title: String = "Page", count: Int = 1) throws -> RadiusNativeTabHoverCardRequest {
    try JSONDecoder().decode(RadiusNativeTabHoverCardRequest.self, from: JSONSerialization.data(withJSONObject: [
      "anchorRect": ["x": 20, "y": y, "width": 220, "height": 32],
      "coordinateSpace": "view", "placement": "right",
      "title": title, "url": "https://fixture.test/\(y)", "host": "fixture.test",
      "items": Array(repeating: ["title": title, "url": "https://fixture.test", "host": "fixture.test"], count: count),
    ]))
  }

  private func window() -> NSWindow {
    let window = NSWindow(contentRect: .init(x: -12000, y: -12000, width: 900, height: 700),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    return window
  }

  func testRetargetImmediatelyRepositionsTheSamePanelAndGlassSurface() throws {
    let host = window()
    defer { host.close() }
    let source = try XCTUnwrap(host.contentView)
    var oldActions = 0, latestActions = 0
    let session = RadiusNativeTabHoverCardSession(promptId: "instant", request: try request(y: 40),
      sourceView: source, onEvent: { _ in oldActions += 1 })
    defer { session.dismiss() }
    XCTAssertTrue(session.present())
    let panel = try XCTUnwrap(host.childWindows?.first)
    let scroll = try XCTUnwrap(panel.contentView as? NSScrollView)
    let card = try XCTUnwrap(scroll.documentView as? RadiusNativeTabHoverCardContentView)
    let glass = try XCTUnwrap(card.subviews.first { $0 is RadiusNativeGlassEffectView })
    let initial = panel.frame
    XCTAssertTrue(session.replace(with: try request(y: 240), eventHandler: { _ in latestActions += 1 }))
    XCTAssertEqual(panel.frame.minY, initial.minY - 200, accuracy: 0.001)
    XCTAssertTrue(host.childWindows?.first === panel)
    XCTAssertTrue(scroll.documentView === card)
    XCTAssertTrue(card.subviews.contains { $0 === glass })

    // A metadata refresh keeps the panel at the new anchor.
    let destination = panel.frame
    XCTAssertTrue(session.replace(with: try request(y: 240, title: "Updated page")))
    XCTAssertEqual(panel.frame, destination)
    let button = try XCTUnwrap(card.subviews.first { $0.accessibilityIdentifier() == "radius.tab-hover-card.action.pin" })
    XCTAssertTrue(button.accessibilityPerformPress())
    XCTAssertEqual(oldActions, 0)
    XCTAssertEqual(latestActions, 1)
  }

  func testRapidReversalImmediatelyRepositionsAndDismissRemovesThePanel() throws {
    let host = window()
    defer { host.close() }
    let session = RadiusNativeTabHoverCardSession(promptId: "reverse", request: try request(y: 40),
      sourceView: try XCTUnwrap(host.contentView), onEvent: { _ in })
    defer { session.dismiss() }
    XCTAssertTrue(session.present())
    let initial = try XCTUnwrap(session.debugPanelFrame)
    XCTAssertTrue(session.replace(with: try request(y: 300)))
    XCTAssertEqual(try XCTUnwrap(session.debugPanelFrame).minY, initial.minY - 260, accuracy: 0.001)
    XCTAssertTrue(session.replace(with: try request(y: 40)))
    XCTAssertEqual(session.debugPanelFrame, initial)
    XCTAssertTrue(session.replace(with: try request(y: 200)))
    XCTAssertEqual(try XCTUnwrap(session.debugPanelFrame).minY, initial.minY - 160, accuracy: 0.001)
    XCTAssertTrue(session.dismiss())
    XCTAssertNil(session.debugPanelFrame)
    XCTAssertTrue(host.childWindows?.isEmpty ?? true)
  }

  func testSizeChangesImmediatelyFitGlassAndActionsToTheNewViewport() throws {
    let host = window()
    defer { host.close() }
    let session = RadiusNativeTabHoverCardSession(promptId: "size", request: try request(y: 40, count: 3),
      sourceView: try XCTUnwrap(host.contentView), onEvent: { _ in })
    defer { session.dismiss() }
    XCTAssertTrue(session.present())
    let panel = try XCTUnwrap(host.childWindows?.first)
    let scroll = try XCTUnwrap(panel.contentView as? NSScrollView)
    let card = try XCTUnwrap(scroll.documentView as? RadiusNativeTabHoverCardContentView)
    let initial = panel.frame
    XCTAssertTrue(session.replace(with: try request(y: 80)))
    XCTAssertLessThan(card.preferredSize.height, initial.height)
    XCTAssertEqual(panel.frame.width, initial.width)
    XCTAssertEqual(card.bounds.height, panel.frame.height, accuracy: 0.001)
    let glass = try XCTUnwrap(card.subviews.first { $0 is RadiusNativeGlassEffectView })
    XCTAssertEqual(glass.frame, card.bounds)
    for button in card.subviews where button.accessibilityRole() == .button {
      XCTAssertEqual(button.frame.maxY, card.bounds.maxY - 2, accuracy: 0.001)
    }
    XCTAssertEqual(panel.frame.height, card.preferredSize.height)
  }

  func testOneAndTwoLineTitlesHaveStableCardSizeAndActionBaselines() throws {
    let card = RadiusNativeTabHoverCardContentView(request: try request(y: 40))
    card.layoutSubtreeIfNeeded()
    let initial = card.frame.size
    let initialActions = card.subviews.filter { $0.accessibilityRole() == .button }.map(\.frame)
    card.apply(try request(y: 80, title: "A much longer page title that takes up two lines in the preview"))
    card.layoutSubtreeIfNeeded()
    XCTAssertEqual(card.frame.size, initial)
    XCTAssertEqual(card.subviews.filter { $0.accessibilityRole() == .button }.map(\.frame), initialActions)
  }

  func testLivePanelSwitchesImmediatelyWithoutActivation() throws {
    let environment = ProcessInfo.processInfo.environment
    guard let idText = environment["CODEX_VIRTUAL_DISPLAY_ID"], let displayID = UInt32(idText),
      let output = environment["RADIUS_HOVER_TRANSITION_ARTIFACTS"] else {
      throw XCTSkip("Requires an owned virtual display and output directory")
    }
    let screen = try XCTUnwrap(NSScreen.screens.first {
      ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == displayID
    })
    let frontmost = NSWorkspace.shared.frontmostApplication?.processIdentifier
    let host = window()
    defer { host.orderOut(nil); host.close() }
    host.setFrameOrigin(.init(x: screen.frame.minX + 80, y: screen.frame.minY + 80))
    XCTAssertTrue(screen.frame.contains(host.frame))
    let source = try XCTUnwrap(host.contentView)
    source.wantsLayer = true
    host.orderFront(nil)
    let session = RadiusNativeTabHoverCardSession(promptId: "live-instant", request: try request(y: 40),
      sourceView: source, onEvent: { _ in })
    defer { session.dismiss() }
    XCTAssertTrue(session.present())
    let panel = try XCTUnwrap(host.childWindows?.first)
    var samples: [[String: Any]] = []
    for dark in [false, true] {
      host.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
      source.appearance = host.appearance
      source.layer?.backgroundColor = (dark ? NSColor.darkGray : NSColor.lightGray).cgColor
      for y in [280.0, 80.0, 420.0] {
        let previous = panel.frame
        let started = CACurrentMediaTime()
        XCTAssertTrue(session.replace(with: try request(y: y, title: "Page \(Int(y))")))
        let destination = panel.frame
        XCTAssertNotEqual(destination, previous)
        var frames = [destination]
        // Observe beyond the former animation duration to catch delayed movement.
        while CACurrentMediaTime() - started < 0.15 {
          RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.01))
          frames.append(panel.frame)
          XCTAssertEqual(panel.frame, destination)
          XCTAssertTrue(screen.frame.contains(panel.frame))
        }
        XCTAssertTrue(host.childWindows?.first === panel)
        let card = try XCTUnwrap((panel.contentView as? NSScrollView)?.documentView)
        XCTAssertEqual(card.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]), dark ? .darkAqua : .aqua)
        samples.append(["dark": dark, "targetY": y, "elapsedMs": (CACurrentMediaTime() - started) * 1000,
          "frames": frames.map { ["x": $0.minX, "y": $0.minY, "width": $0.width, "height": $0.height] }])
      }
      let content = try XCTUnwrap(panel.contentView)
      let bitmap = try XCTUnwrap(content.bitmapImageRepForCachingDisplay(in: content.bounds))
      content.cacheDisplay(in: content.bounds, to: bitmap)
      try FileManager.default.createDirectory(atPath: output, withIntermediateDirectories: true)
      try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to:
        URL(fileURLWithPath: output).appendingPathComponent("instant-\(dark ? "dark" : "light").png"))
    }
    XCTAssertEqual(NSWorkspace.shared.frontmostApplication?.processIdentifier, frontmost)
    try JSONSerialization.data(withJSONObject: samples, options: [.prettyPrinted, .sortedKeys]).write(to:
      URL(fileURLWithPath: output).appendingPathComponent("live-frames.json"))
  }
}
