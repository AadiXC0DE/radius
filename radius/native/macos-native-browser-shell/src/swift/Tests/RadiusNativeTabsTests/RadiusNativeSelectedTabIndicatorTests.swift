import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeSelectedTabIndicatorTests: XCTestCase {
  private func descendants(_ view: NSView) -> [NSView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }

  private func state(_ id: String, active: Int = 1, pinned: Bool = false,
    split: Bool = false, dark: Bool = false) -> RadiusNativeBrowserShellState {
    .init(shellId: id, dark: dark, activeTabId: active, sidebarWidth: 300,
      tabs: (1...60).map {
        .init(tabId: $0, title: "Example tab \($0)", url: "https://example.test/\($0)",
          active: $0 == active, pinned: pinned && $0 == 1)
      }, splitLayout: split ? .init(slots: [
        .init(id: "split", root: .split(id: "split-root", axis: .horizontal,
          children: [.leaf(id: "left", tabId: 1), .leaf(id: "right", tabId: 2)], sizes: nil))
      ] + (3...60).map { .init(id: "slot-\($0)", root: .leaf(id: "cell-\($0)", tabId: $0)) },
        activeSlotId: "split", focusedCellId: "right") : .init())
  }

  private func withShell(active: Int = 1, pinned: Bool = false, split: Bool = false,
    revealAnimationClock: RadiusRowAnimationClock? = nil,
    _ body: (RadiusNativeBrowserShellController, NSWindow, NSScrollView,
      RadiusNativeSelectedTabIndicator, String, () -> [[String: Any]]) throws -> Void) throws {
    _ = NSApplication.shared
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 640),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let canvas = try XCTUnwrap(window.contentView)
    let id = "SelectedTabIndicator.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: id))
    var intents: [[String: Any]] = []
    let shell = RadiusNativeBrowserShellController(sourceView: canvas,
      state: state(id, active: active, pinned: pinned, split: split),
      intentDelivery: .legacyJSON { intents.append($0) }, sidebarPreferenceStore: .init(defaults: defaults),
      revealAnimationClock: revealAnimationClock)
    shell.debugSetReducedMotion(true)
    XCTAssertTrue(shell.attach())
    canvas.layoutSubtreeIfNeeded()
    defer { shell.detach(); window.close(); defaults.removePersistentDomain(forName: id) }
    let scroll = try XCTUnwrap(descendants(canvas).compactMap { $0 as? RadiusNativeShellScrollView }.first)
    let indicator = try XCTUnwrap(descendants(canvas).compactMap { $0 as? RadiusNativeSelectedTabIndicator }.first)
    try body(shell, window, scroll, indicator, id, { intents })
    XCTAssertFalse(window.isVisible)
  }

  private func scroll(_ view: NSScrollView, to y: CGFloat) {
    view.contentView.scroll(to: view.contentView.constrainBoundsRect(
      CGRect(origin: .init(x: 0, y: y), size: view.contentView.bounds.size)).origin)
    view.reflectScrolledClipView(view.contentView)
  }

  private func capture(_ view: NSView, name: String) throws {
    guard let path = ProcessInfo.processInfo.environment["RADIUS_SELECTED_TAB_ARTIFACTS"] else { return }
    view.layoutSubtreeIfNeeded()
    let bitmap = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
    view.cacheDisplay(in: view.bounds, to: bitmap)
    let directory = URL(fileURLWithPath: path, isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
      .write(to: directory.appendingPathComponent(name + ".png"))
  }

  func testAboveAndBelowRevealSelectedTabWithoutActivatingAnything() throws {
    for active in [1, 60] {
      try withShell(active: active) { _, _, scrollView, indicator, _, intents in
        XCTAssertTrue(indicator.isHidden)
        scroll(scrollView, to: active == 1 ? 900 : 0)
        XCTAssertEqual(indicator.direction, active == 1 ? .up : .down)
        XCTAssertFalse(indicator.isHidden)
        XCTAssertEqual(indicator.button.accessibilityLabel(), "Show selected tab: Example tab \(active)")
        let page = try XCTUnwrap(indicator.superview)
        let viewport = scrollView.convert(scrollView.bounds, to: page)
        XCTAssertLessThan(indicator.frame.maxY, viewport.maxY)
        XCTAssertGreaterThan(indicator.frame.minY, viewport.minY)
        if active == 1 {
          XCTAssertEqual(indicator.frame.minY, viewport.minY + 8, accuracy: 0.001)
        } else {
          XCTAssertEqual(indicator.frame.maxY, viewport.maxY - 8, accuracy: 0.001)
        }
        XCTAssertTrue(page.hitTest(indicator.convert(.init(x: indicator.bounds.midX, y: indicator.bounds.midY),
          to: page.superview)) === indicator.button)
        try capture(page, name: active == 1 ? "selected-above" : "selected-below")
        let before = intents().count
        let indicatorFrame = indicator.frame
        indicator.button.performClick(nil)
        let row = try XCTUnwrap(descendants(try XCTUnwrap(scrollView.documentView))
          .compactMap { $0 as? RadiusNativeTabRowView }.first { $0.item.tabIds.contains(active) })
        XCTAssertTrue(try XCTUnwrap(scrollView.documentView).visibleRect.contains(row.frame))
        XCTAssertNil(indicator.direction)
        XCTAssertTrue(indicator.isHidden)
        XCTAssertEqual(indicator.frame, indicatorFrame, "Hide at the same edge without jumping")
        XCTAssertEqual(intents().count, before, "Revealing a tab is local scrolling, not a tab command")
      }
    }
  }

  func testPinnedSelectionNeverShowsScrollIndicator() throws {
    try withShell(pinned: true) { _, _, scrollView, indicator, _, _ in
      scroll(scrollView, to: 900)
      XCTAssertNil(indicator.direction)
      XCTAssertTrue(indicator.isHidden)
    }
  }

  func testClickAnimatesBothDirectionsAndRepeatedClicksKeepTheOriginalDeadline() throws {
    for active in [1, 60] {
      var now: Double = 0
      let clock = RadiusRowAnimationClock(now: { now }, automaticallyDriven: false)
      try withShell(active: active, revealAnimationClock: clock) { shell, _, scrollView, indicator, _, intents in
        shell.debugSetReducedMotion(false)
        scroll(scrollView, to: active == 1 ? 900 : 0)
        let origin = scrollView.contentView.bounds.origin
        let intentCount = intents().count
        indicator.button.performClick(nil)
        XCTAssertEqual(clock.activeCount, 1)
        XCTAssertEqual(scrollView.contentView.bounds.origin, origin, "No instant jump")
        now = 0.04; clock.advance()
        let halfway = scrollView.contentView.bounds.minY
        if active == 1 { XCTAssertLessThan(halfway, origin.y) }
        else { XCTAssertGreaterThan(halfway, origin.y) }
        indicator.button.performClick(nil)
        now = 0.08; clock.advance()
        let row = try XCTUnwrap(descendants(try XCTUnwrap(scrollView.documentView))
          .compactMap { $0 as? RadiusNativeTabRowView }.first { $0.item.tabIds.contains(active) })
        XCTAssertTrue(try XCTUnwrap(scrollView.documentView).visibleRect.contains(row.frame))
        XCTAssertNotEqual(scrollView.contentView.bounds.minY, halfway)
        XCTAssertEqual(clock.activeCount, 0)
        XCTAssertEqual(scrollView.contentView.bounds.minX, origin.x)
        XCTAssertNil(indicator.direction)
        XCTAssertEqual(intents().count, intentCount)
      }
    }
  }

  func testManualScrollingCancelsRevealWithoutSnappingBack() throws {
    for wheel in [false, true] {
      var now: Double = 0
      let clock = RadiusRowAnimationClock(now: { now }, automaticallyDriven: false)
      try withShell(revealAnimationClock: clock) { shell, _, scrollView, indicator, _, _ in
        shell.debugSetReducedMotion(false)
        scroll(scrollView, to: 900)
        indicator.button.performClick(nil)
        now = 0.02; clock.advance()
        if wheel {
          let cg = try XCTUnwrap(CGEvent(scrollWheelEvent2Source: nil, units: .pixel,
            wheelCount: 1, wheel1: 20, wheel2: 0, wheel3: 0))
          scrollView.scrollWheel(with: try XCTUnwrap(NSEvent(cgEvent: cg)))
        } else {
          scroll(scrollView, to: scrollView.contentView.bounds.minY + 40)
        }
        let manualOrigin = scrollView.contentView.bounds.origin
        XCTAssertEqual(clock.activeCount, 0)
        now = 1; clock.advance()
        XCTAssertEqual(scrollView.contentView.bounds.origin, manualOrigin)
      }
    }
  }

  func testSelectionChangeAndDetachCancelRevealWhileReducedMotionFinishesIt() throws {
    for interruption in ["selection", "detach", "reduced-motion"] {
      var now: Double = 0
      let clock = RadiusRowAnimationClock(now: { now }, automaticallyDriven: false)
      try withShell(revealAnimationClock: clock) { shell, _, scrollView, indicator, id, _ in
        shell.debugSetReducedMotion(false)
        scroll(scrollView, to: 900)
        indicator.button.performClick(nil)
        now = 0.02; clock.advance()
        switch interruption {
        case "selection": shell.update(state: state(id, active: 60), animated: false)
        case "detach": shell.detach()
        default:
          shell.debugSetReducedMotion(true)
          let row = try XCTUnwrap(descendants(try XCTUnwrap(scrollView.documentView))
            .compactMap { $0 as? RadiusNativeTabRowView }.first { $0.item.tabIds.contains(1) })
          XCTAssertTrue(try XCTUnwrap(scrollView.documentView).visibleRect.contains(row.frame))
        }
        XCTAssertEqual(clock.activeCount, 0)
        let settled = scrollView.contentView.bounds.origin
        now = 1; clock.advance()
        XCTAssertEqual(scrollView.contentView.bounds.origin, settled)
      }
    }
  }

  func testSplitSelectionRevealsTheContainingRow() throws {
    try withShell(active: 2, split: true) { _, _, scrollView, indicator, _, _ in
      scroll(scrollView, to: 900)
      XCTAssertEqual(indicator.direction, .up)
      XCTAssertEqual(indicator.button.accessibilityLabel(), "Show selected tab: Example tab 2")
      indicator.button.performClick(nil)
      XCTAssertNil(indicator.direction)
    }
  }

  func testTabChangesRefreshIdentityAndResizeHidesIndicator() throws {
    try withShell { shell, window, scrollView, indicator, id, _ in
      scroll(scrollView, to: 900)
      XCTAssertEqual(indicator.direction, .up)
      shell.update(state: state(id, active: 60, dark: true), animated: false)
      XCTAssertTrue(indicator.isHidden, "The existing selection-change reveal remains intact")
      scroll(scrollView, to: 0)
      XCTAssertEqual(indicator.direction, .down)
      XCTAssertEqual(indicator.button.accessibilityLabel(), "Show selected tab: Example tab 60")
      XCTAssertEqual(indicator.appearance?.name, .darkAqua)
      try capture(try XCTUnwrap(indicator.superview), name: "selected-below-dark")
      window.setContentSize(.init(width: 1000, height: 3200))
      window.contentView?.layoutSubtreeIfNeeded()
      XCTAssertNil(indicator.direction)
      XCTAssertTrue(indicator.isHidden)
    }
  }

  func testPartialRowsAndEmptyViewportsDoNotShowIndicator() {
    let viewport = CGRect(x: 0, y: 100, width: 300, height: 400)
    func direction(_ y: CGFloat) -> RadiusNativeSelectedTabDirection? {
      .resolve(row: .init(x: 8, y: y, width: 284, height: 34), viewport: viewport)
    }
    XCTAssertEqual(direction(66), .up)
    XCTAssertNil(direction(67))
    XCTAssertNil(direction(499))
    XCTAssertEqual(direction(500), .down)
    XCTAssertNil(RadiusNativeSelectedTabDirection.resolve(row: viewport, viewport: .zero))
  }

  func testFaviconUpdatesAndMissingFaviconFallsBack() throws {
    let indicator = RadiusNativeSelectedTabIndicator()
    let icon = NSImage(size: .init(width: 16, height: 16), flipped: false) { rect in
      NSColor.systemRed.setFill()
      rect.fill()
      return true
    }
    let bitmap = try XCTUnwrap(NSBitmapImageRep(data: XCTUnwrap(icon.tiffRepresentation)))
    let data = try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
    indicator.updateContent(title: "Favicon tab", favicon: "data:image/png;base64," + data.base64EncodedString(),
      dark: false, appearance: .radiusDefaults, reducedMotion: true)
    let favicon = try XCTUnwrap(indicator.button.subviews.compactMap { $0 as? NSImageView }.first)
    let loaded = try XCTUnwrap(favicon.image)
    XCTAssertEqual(loaded.size, icon.size)
    let decoded = try XCTUnwrap(NSBitmapImageRep(data: XCTUnwrap(loaded.tiffRepresentation)))
    XCTAssertGreaterThan(try XCTUnwrap(decoded.colorAt(x: 8, y: 8)).redComponent, 0.8)
    indicator.updateContent(title: "No favicon", favicon: nil,
      dark: false, appearance: .radiusDefaults, reducedMotion: true)
    XCTAssertNotNil(favicon.image)
    XCTAssertFalse(favicon.image === loaded)
  }

  func testAnimationRetargetsAndReducedMotionSettlesWithoutDelayedCleanup() throws {
    var now: Double = 0
    let clock = RadiusRowAnimationClock(now: { now }, automaticallyDriven: false)
    let indicator = RadiusNativeSelectedTabIndicator(clock: clock)
    indicator.frame = CGRect(origin: .zero, size: RadiusNativeSelectedTabIndicator.size)
    indicator.layoutSubtreeIfNeeded()
    indicator.present(.down, reducedMotion: false)
    XCTAssertEqual(clock.activeCount, 1)
    now = 0.04; clock.advance()
    let entering = indicator.progress
    XCTAssertGreaterThan(entering, 0)
    XCTAssertLessThan(entering, 1)
    XCTAssertFalse(try XCTUnwrap(indicator.layer?.filters).isEmpty)
    XCTAssertLessThan(try XCTUnwrap(indicator.layer).sublayerTransform.m11, 1)
    XCTAssertGreaterThan(try XCTUnwrap(indicator.layer).sublayerTransform.m42, 0)
    indicator.present(nil, reducedMotion: false)
    XCTAssertEqual(indicator.progress, entering, "Reverse from the current frame")
    XCTAssertNil(indicator.hitTest(.init(x: 20, y: 14)), "Exiting paint never intercepts input")
    now += 0.02; clock.advance()
    XCTAssertLessThan(indicator.progress, entering)
    indicator.present(.up, reducedMotion: false)
    now += 0.08; clock.advance()
    XCTAssertEqual(indicator.progress, 1)
    XCTAssertEqual(clock.activeCount, 0)
    XCTAssertNil(indicator.layer?.filters)
    XCTAssertTrue(CATransform3DIsIdentity(try XCTUnwrap(indicator.layer).sublayerTransform))
    indicator.present(nil, reducedMotion: false)
    indicator.present(nil, reducedMotion: true)
    XCTAssertEqual(clock.activeCount, 0)
    XCTAssertTrue(indicator.isHidden)
    indicator.present(.down, reducedMotion: true)
    XCTAssertEqual(indicator.progress, 1)
    XCTAssertNil(indicator.layer?.filters)
    XCTAssertEqual(clock.activeCount, 0)
    indicator.reset()
    XCTAssertTrue(indicator.isHidden)
  }
}
