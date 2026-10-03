import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeClearTabsTests: XCTestCase {
  func testClearArrowHasOnePointOpticalNudgeWithoutMovingTitleOrButton() throws {
    for dark in [false, true] {
      let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 700, height: 500),
        styleMask: [.borderless], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      defer { window.close() }
      let canvas = try XCTUnwrap(window.contentView)
      let source = NSView(frame: canvas.bounds); canvas.addSubview(source)
      let suite = "RadiusClearPaddingTests.\(UUID().uuidString)"
      let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
      defer { defaults.removePersistentDomain(forName: suite) }
      let state = RadiusNativeBrowserShellState(shellId: "clear-padding", dark: dark,
        activeTabId: 1, tabs: [.init(tabId: 1, title: "Owned fixture", active: true)])
      let controller = RadiusNativeBrowserShellController(sourceView: source, state: state, intentHandler: { _ in },
        sidebarPreferenceStore: .init(defaults: defaults))
      controller.debugSetReducedMotion(true)
      XCTAssertTrue(controller.attach()); defer { controller.detach() }
      canvas.layoutSubtreeIfNeeded()
      func descendants(_ v: NSView) -> [NSView] { v.subviews.flatMap { [$0] + descendants($0) } }
      let button = try XCTUnwrap(descendants(canvas).compactMap { $0 as? RadiusNativeSidebarActionButton }.first {
        $0.accessibilityIdentifier() == "radius.native-shell.clear-tabs"
      })
      func render() throws -> NSBitmapImageRep {
        let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil,
          pixelsWide: Int(button.bounds.width * 2), pixelsHigh: Int(button.bounds.height * 2),
          bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
          colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
        bitmap.size = button.bounds.size
        button.cacheDisplay(in: button.bounds, to: bitmap)
        return bitmap
      }
      let cell = try XCTUnwrap(button.cell as? RadiusNativeClearButtonCell)
      XCTAssertEqual(cell.imageHorizontalOffset, 1)
      let bitmap = try render()
      let paddedFrame = button.frame
      button.trailingContentInset = 0
      button.frame.size.width -= 1
      button.needsDisplay = true
      let beforeTrailingPadding = try render()
      button.trailingContentInset = 1
      button.frame = paddedFrame
      button.needsDisplay = true
      for y in 0..<bitmap.pixelsHigh {
        for x in 0..<beforeTrailingPadding.pixelsWide {
          XCTAssertEqual(bitmap.colorAt(x: x, y: y), beforeTrailingPadding.colorAt(x: x, y: y),
            "Adding trailing padding must not move any arrow or title pixels")
        }
      }
      cell.imageHorizontalOffset = 0
      button.needsDisplay = true
      let original = try render()
      cell.imageHorizontalOffset = 1
      button.needsDisplay = true
      for y in 0..<bitmap.pixelsHigh {
        for x in 4..<36 {
          XCTAssertEqual(bitmap.colorAt(x: x, y: y), original.colorAt(x: x - 2, y: y),
            "Only the arrow ink shifts one point (two backing pixels) right")
        }
        for x in 40..<bitmap.pixelsWide {
          XCTAssertEqual(bitmap.colorAt(x: x, y: y), original.colorAt(x: x, y: y),
            "Clear title pixels must remain fixed")
        }
      }
      var inkColumns: [Int] = []
      for x in 0..<bitmap.pixelsWide {
        if (0..<bitmap.pixelsHigh).contains(where: { (bitmap.colorAt(x: x, y: $0)?.alphaComponent ?? 0) > 0.2 }) {
          inkColumns.append(x)
        }
      }
      let left = CGFloat(try XCTUnwrap(inkColumns.first)) / 2
      let right = CGFloat(bitmap.pixelsWide - 1 - (try XCTUnwrap(inkColumns.last))) / 2
      XCTAssertEqual(left, right, accuracy: 0.5, "Visible padding: left=\(left), right=\(right), dark=\(dark)")
      XCTAssertGreaterThanOrEqual(left, 4)
      let frame = button.frame
      XCTAssertEqual(frame.size, CGSize(width: 60.5, height: 22))
      XCTAssertEqual(try XCTUnwrap(button.superview).bounds.maxX - frame.maxX, 10)
      XCTAssertEqual(frame.minX, try XCTUnwrap(button.superview).bounds.maxX - 70.5,
        "Extend only the trailing background; do not move the arrow or label")
      XCTAssertTrue(button.hitTest(CGPoint(x: frame.maxX - 0.5, y: frame.midY)) === button,
        "The extra trailing padding remains clickable")
      XCTAssertTrue(button.hitTest(CGPoint(x: frame.minX + 0.5, y: frame.midY)) === button,
        "The new leading padding remains part of the existing Clear button hit target")
      let event = try XCTUnwrap(NSEvent.enterExitEvent(with: .mouseEntered, location: .zero,
        modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil,
        eventNumber: 1, trackingNumber: 1, userData: nil))
      button.mouseEntered(with: event)
      if let directory = ProcessInfo.processInfo.environment["RADIUS_CLEAR_PADDING_IMAGES"] {
        button.cacheDisplay(in: button.bounds, to: bitmap)
        try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
          .write(to: URL(fileURLWithPath: directory).appendingPathComponent(dark ? "clear-dark.png" : "clear-light.png"))
      }
      button.highlight(true); button.highlight(false); button.mouseExited(with: event)
      XCTAssertEqual(button.frame, frame)
      XCTAssertEqual(button.title, "Clear")
      XCTAssertEqual(button.accessibilityLabel(), "Clear tabs")
      XCTAssertEqual(button.imagePosition, .imageLeading)
      XCTAssertFalse(button.imageHugsTitle, "Keep native layout; only arrow paint is nudged")
      for width in [180.0, 290, 360] {
        controller.update(state: .init(shellId: state.shellId, dark: dark, activeTabId: 1,
          sidebarWidth: width, tabs: state.tabs), animated: false)
        for inset in [false, true] {
          if inset {
            XCTAssertTrue(controller.requestSidebarToggleFromShortcut())
            XCTAssertTrue(controller.revealCollapsedSidebarOverlay())
          }
          canvas.layoutSubtreeIfNeeded()
          XCTAssertEqual(button.frame.size, CGSize(width: 60.5, height: 22))
          let header = try XCTUnwrap(button.superview)
          XCTAssertEqual(button.frame.minX, header.bounds.maxX - 70.5)
          XCTAssertEqual(header.bounds.maxX - button.frame.maxX, 10)
          XCTAssertTrue(button.hitTest(CGPoint(x: button.frame.maxX - 0.5, y: button.frame.midY)) === button)
          if inset { XCTAssertTrue(controller.requestSidebarToggleFromShortcut()) }
        }
      }
      XCTAssertFalse(window.isVisible)
    }
  }

  func testClearDisablesWhilePendingAndRecoversAfterEveryOutcome() throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 700, height: 500),
      styleMask: [.borderless], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let canvas = try XCTUnwrap(window.contentView)
    let source = NSView(frame: canvas.bounds)
    canvas.addSubview(source)
    let suite = "RadiusClearTabsTests.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let state = RadiusNativeBrowserShellState(
      revision: 7, nativeRevision: 5, nativeLayoutRevision: 3, shellId: "clear-test",
      activeTabId: 1, tabs: [.init(tabId: 1, title: "Disposable page", active: true)])
    var intents: [[String: Any]] = []
    let controller = RadiusNativeBrowserShellController(sourceView: source, state: state,
      intentHandler: { intents.append($0) }, sidebarPreferenceStore: .init(defaults: defaults))
    controller.debugSetReducedMotion(true)
    XCTAssertTrue(controller.attach())
    defer { controller.detach() }
    canvas.layoutSubtreeIfNeeded()
    func descendants(_ v: NSView) -> [NSView] { v.subviews.flatMap { [$0] + descendants($0) } }
    let button = try XCTUnwrap(descendants(canvas).compactMap { $0 as? NSButton }.first {
      $0.accessibilityIdentifier() == "radius.native-shell.clear-tabs"
    })
    for status: RadiusNativeCommandStatus in [.accepted, .failed, .rejected, .accepted] {
      XCTAssertTrue(button.isEnabled)
      let before = intents.filter { $0["action"] as? String == "clear-tabs" }.count
      button.performClick(nil)
      let command = try XCTUnwrap(intents.last { $0["action"] as? String == "clear-tabs" })
      let id = try XCTUnwrap(command["commandId"] as? String)
      XCTAssertEqual(command["sourceNativeRevision"] as? Int, 5)
      XCTAssertFalse(button.isEnabled)
      button.performClick(nil)
      XCTAssertEqual(intents.filter { $0["action"] as? String == "clear-tabs" }.count, before + 1)
      XCTAssertTrue(controller.acknowledge(commandResult: .init(
        shellId: state.shellId, commandId: id, sourceRevision: 7,
        sourceNativeRevision: 5, sourceNativeLayoutRevision: 3, status: status,
        acceptedRevision: status == .accepted ? 5 : nil,
        acceptedLayoutRevision: status == .accepted ? 3 : nil,
        message: status == .accepted ? nil : "Test close rejection")))
      XCTAssertTrue(button.isEnabled)
    }
    controller.update(state: .init(revision: 8, nativeRevision: 6, nativeLayoutRevision: 4,
      shellId: state.shellId, activeTabId: 2,
      tabs: [.init(tabId: 2, title: "Pinned survivor", active: true, pinned: true)]), animated: false)
    XCTAssertFalse(button.isEnabled)
    XCTAssertFalse(window.isVisible)
  }
}
