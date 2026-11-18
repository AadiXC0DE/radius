import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeBlankPageTests: XCTestCase {
  private func geometry(_ state: RadiusNativeBrowserShellState) -> RadiusNativeBrowserGeometryLayout {
    RadiusNativeBrowserGeometryEngine.layout(windowContentBounds: .init(x: 0, y: 0, width: 1000, height: 720),
      sidebarWidth: 280, sidebarMinimumWidth: 200, sidebarMaximumWidth: 500,
      sidebarCollapsed: false, contentFullscreen: state.contentFullscreen,
      sidebarNavigation: true, input: state.singlePaneLayout)
  }

  func testOnlyCommittedBlankTargetsAndEmptyWindowsReceiveThePlaceholder() {
    let empty = RadiusNativeBrowserShellState(shellId: "blank")
    XCTAssertEqual(RadiusNativeBlankPagePlan.make(state: empty, geometry: geometry(empty), splitViewports: []).count, 1)
    for url in ["about:blank", "https://example.test", "radius://newtab", ""] {
      for loading in [false, true] {
        let state = RadiusNativeBrowserShellState(shellId: "blank", activeTabId: 1,
          singlePaneLayout: .init(enabled: true, targetWebContentsId: 1),
          tabs: [.init(tabId: 1, title: "New Tab", url: url, active: true, loading: loading)])
        let plans = RadiusNativeBlankPagePlan.make(state: state, geometry: geometry(state), splitViewports: [])
        XCTAssertEqual(plans.count, url == "about:blank" && !loading ? 1 : 0)
        if let plan = plans.first { XCTAssertEqual(plan.frame, geometry(state).viewportRect) }
      }
    }
  }

  func testSplitPlaceholderIsBoundToTheBlankGuestAndNeverCoversItsNeighbor() {
    let state = RadiusNativeBrowserShellState(shellId: "split", activeTabId: 2,
      tabs: [.init(tabId: 1, title: "Page", url: "https://example.test"),
        .init(tabId: 2, title: "New Tab", url: "about:blank", active: true)])
    let left = CGRect(x: 286, y: 40, width: 350, height: 674)
    let right = CGRect(x: 644, y: 40, width: 350, height: 674)
    let plans = RadiusNativeBlankPagePlan.make(state: state, geometry: geometry(state), splitViewports: [
      .init(cellId: "left", tabId: 1, targetWebContentsId: 1, viewportRect: left),
      .init(cellId: "right", tabId: 2, targetWebContentsId: 2, viewportRect: right)])
    XCTAssertEqual(plans, [.init(id: "right", frame: right, emptyWindow: false, tabID: 2)])
    XCTAssertFalse(plans[0].frame.intersects(left))
    XCTAssertTrue(RadiusNativeBlankPagePlan.make(state: state, geometry: geometry(state), splitViewports: [
      .init(cellId: "right", tabId: 2, targetWebContentsId: 1, viewportRect: right)]).isEmpty)
  }

  func testEmptyWindowPaintsWithoutGeometryReceiptAndDisappearsOnNavigation() throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 720),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let source = NSView(frame: window.contentView!.bounds)
    window.contentView!.addSubview(source)
    var latest: RadiusNativeBrowserGeometry?
    let controller = RadiusNativeBrowserShellController(sourceView: source,
      state: .init(shellId: "blank"), intentDelivery: .native({ _, _ in }), geometryHandler: { latest = $0 })
    controller.debugSetReducedMotion(true)
    XCTAssertTrue(controller.attach())
    defer { controller.detach() }
    let shell = try XCTUnwrap(window.contentView!.subviews.first { $0.accessibilityIdentifier() == "radius.native-shell.root" })
    let placeholder = try XCTUnwrap(shell.subviews.compactMap { $0 as? RadiusNativeBlankPageView }.first)
    let chrome = try XCTUnwrap(shell.subviews.compactMap { $0 as? RadiusNativeBrowserCardChromeView }.first)
    XCTAssertFalse(placeholder.isHidden, "An empty window has no guest receipt to wait for")
    XCTAssertFalse(chrome.isHidden)
    controller.acknowledgeBrowserCardGeometry(try XCTUnwrap(latest), succeeded: true)
    XCTAssertFalse(placeholder.isHidden)
    XCTAssertFalse(chrome.isHidden, "The empty pane shadow must be presented with its canvas")
    var pickerResolved = false
    XCTAssertTrue(controller.showOmnibox(request: .init(promptId: "empty-picker", sourceNativeLayoutRevision: 0, anchorRect: .init(x: 0, y: 0, width: 600, height: 40), initialValue: ""),
      inputHandler: { _ in }, resolveHandler: { _ in pickerResolved = true }))
    controller.update(state: .init(revision: 1, shellId: "blank"), animated: false)
    XCTAssertFalse(pickerResolved, "Empty-window updates must not dismiss its window-owned picker")
    XCTAssertNotNil(placeholder.superview)
    XCTAssertFalse(placeholder.isHidden, "The placeholder stays visible behind the picker")
    XCTAssertTrue(controller.hideOmnibox(promptId: "empty-picker"))
    XCTAssertNotNil(placeholder.superview, "Cancel leaves the original empty canvas in place")
    XCTAssertFalse(placeholder.isHidden)
    if let directory = ProcessInfo.processInfo.environment["RADIUS_BLANK_PAGE_IMAGES"] {
      shell.layoutSubtreeIfNeeded()
      let rep = try XCTUnwrap(shell.bitmapImageRepForCachingDisplay(in: shell.bounds))
      shell.cacheDisplay(in: shell.bounds, to: rep)
      try XCTUnwrap(rep.representation(using: .png, properties: [:])).write(to:
        URL(fileURLWithPath: directory).appendingPathComponent("empty-window-shell.png"))
    }
    controller.update(state: .init(revision: 2, shellId: "blank", activeTabId: 1,
      singlePaneLayout: .init(enabled: true, targetWebContentsId: 1),
      tabs: [.init(tabId: 1, title: "Page", url: "https://example.test", active: true)]), animated: false)
    XCTAssertNil(placeholder.superview, "Remove immediately, not after the new page paints")
    XCTAssertFalse(window.isVisible)
  }

  func testClosingTheLastPageShowsTheEmptyWindowCardUntilAnExplicitNewTab() throws {
    for url in ["radius://terminal/", "radius://chat", "https://example.test"] {
      for collapsed in [false, true] {
        let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 720),
          styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        defer { window.close() }
        let source = NSView(frame: window.contentView!.bounds)
        window.contentView!.addSubview(source)
        var latest: RadiusNativeBrowserGeometry?
        var newTabRequestCount = 0
        let page = RadiusNativeBrowserShellState(revision: 31, shellId: "last-close",
          sidebarCollapsed: collapsed, activeTabId: 7,
          singlePaneLayout: .init(enabled: true, targetWebContentsId: 7),
          tabs: [.init(tabId: 7, title: "Page", url: url, active: true)])
        let controller = RadiusNativeBrowserShellController(sourceView: source, state: page,
          intentDelivery: .native({ intent, _ in
            if case .newTab = intent { newTabRequestCount += 1 }
          }), geometryHandler: { latest = $0 })
        controller.debugSetReducedMotion(true)
        XCTAssertTrue(controller.attach())
        defer { controller.detach() }
        let shell = try XCTUnwrap(window.contentView!.subviews.first { $0.accessibilityIdentifier() == "radius.native-shell.root" })
        controller.acknowledgeBrowserCardGeometry(try XCTUnwrap(latest), succeeded: true)
        XCTAssertTrue(shell.subviews.compactMap { $0 as? RadiusNativeBlankPageView }.isEmpty)

        let empty = RadiusNativeBrowserShellState(revision: 32, shellId: "last-close", sidebarCollapsed: collapsed)
        controller.update(state: empty, animated: false)
        let placeholder = try XCTUnwrap(shell.subviews.compactMap { $0 as? RadiusNativeBlankPageView }.first)
        XCTAssertFalse(placeholder.isHidden, "Closing \(url) must paint the replacement before the geometry round trip")
        let chrome = try XCTUnwrap(shell.subviews.compactMap { $0 as? RadiusNativeBrowserCardChromeView }.first)
        XCTAssertFalse(chrome.isHidden, "The empty card shadow must appear in the same transaction")
        XCTAssertTrue(placeholder.subviews.allSatisfy { !$0.frame.isEmpty }, "Lay out the artwork and copy before first presentation")
        controller.acknowledgeBrowserCardGeometry(try XCTUnwrap(latest), succeeded: false)
        XCTAssertFalse(placeholder.isHidden, "A delayed or failed release receipt must not flash the empty canvas off")
        controller.acknowledgeBrowserCardGeometry(try XCTUnwrap(latest), succeeded: true)
        XCTAssertFalse(placeholder.isHidden)
        XCTAssertEqual(placeholder.layer?.backgroundColor?.alpha, 1)
        XCTAssertEqual(placeholder.layer?.cornerRadius, 10)
        XCTAssertTrue(placeholder.subviews.compactMap { $0 as? RadiusNativeBlankPageHintView }
          .contains { $0.accessibilityLabel()?.contains("⌘T") == true })
        controller.update(state: empty, animated: false)
        XCTAssertNotNil(placeholder.superview)
        XCTAssertEqual(newTabRequestCount, 0, "Showing or updating an empty window must not request a tab")

        controller.update(state: .init(revision: 33, shellId: "last-close", activeTabId: 8,
          singlePaneLayout: .init(enabled: true, targetWebContentsId: 8),
          tabs: [.init(tabId: 8, title: "Terminal", url: "radius://terminal/", active: true)]), animated: false)
        XCTAssertNil(placeholder.superview)
        XCTAssertFalse(window.isVisible)
      }
    }
  }

  func testBlankTabStillWaitsForItsGuestGeometryReceipt() throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 720),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let source = NSView(frame: window.contentView!.bounds)
    window.contentView!.addSubview(source)
    var latest: RadiusNativeBrowserGeometry?
    let controller = RadiusNativeBrowserShellController(sourceView: source,
      state: .init(shellId: "blank-guest", activeTabId: 1,
        singlePaneLayout: .init(enabled: true, targetWebContentsId: 1),
        tabs: [.init(tabId: 1, title: "New Tab", url: "about:blank", active: true)]),
      intentDelivery: .native({ _, _ in }), geometryHandler: { latest = $0 })
    XCTAssertTrue(controller.attach())
    defer { controller.detach() }
    let shell = try XCTUnwrap(window.contentView!.subviews.first { $0.accessibilityIdentifier() == "radius.native-shell.root" })
    let placeholder = try XCTUnwrap(shell.subviews.compactMap { $0 as? RadiusNativeBlankPageView }.first)
    XCTAssertTrue(placeholder.isHidden)
    controller.acknowledgeBrowserCardGeometry(try XCTUnwrap(latest), succeeded: true)
    XCTAssertFalse(placeholder.isHidden)
  }

  func testStackArtworkCollapsesBeforeItCrowdsShortPanes() {
    for height: CGFloat in [120, 180, 299, 300, 440] {
      for width: CGFloat in [180, 280, 720] {
        let view = RadiusNativeBlankPageView(frame: .init(x: 0, y: 0, width: width, height: height))
        view.update(dark: false, emptyWindow: true)
        view.layoutSubtreeIfNeeded()
        for child in view.subviews where !child.isHidden {
          XCTAssertTrue(view.bounds.contains(child.frame), "Visible empty-state content must fit \(width) × \(height)")
        }
        XCTAssertNil(view.hitTest(.init(x: width / 2, y: height / 2)))
      }
    }
  }

  func testVectorArtworkRendersAtOneAndTwoTimesResolution() throws {
    for scale in [1, 2] {
      for dark in [false, true] {
        let rep = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil,
          pixelsWide: 400 * scale, pixelsHigh: 300 * scale, bitsPerSample: 8,
          samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
          colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
        let graphics = try XCTUnwrap(NSGraphicsContext(bitmapImageRep: rep))
        let c = graphics.cgContext
        c.setFillColor(NSColor(calibratedWhite: dark ? 0.105 : 0.98, alpha: 1).cgColor)
        c.fill(.init(x: 0, y: 0, width: 400 * scale, height: 300 * scale))
        c.translateBy(x: 0, y: CGFloat(300 * scale))
        c.scaleBy(x: CGFloat(scale), y: -CGFloat(scale))
        let artwork = RadiusNativeBlankPageArtworkView(frame: .init(x: 0, y: 0, width: 400, height: 300))
        artwork.layoutSubtreeIfNeeded()
        try XCTUnwrap(artwork.layer).render(in: c)
        // Sample the folder face away from its highlight/border. Its original
        // material must retain the light-to-dark gradient at both resolutions.
        let upper = try XCTUnwrap(rep.colorAt(x: 170 * scale, y: 172 * scale)?.usingColorSpace(.sRGB))
        let lower = try XCTUnwrap(rep.colorAt(x: 170 * scale, y: 213 * scale)?.usingColorSpace(.sRGB))
        XCTAssertGreaterThan(upper.greenComponent, lower.greenComponent + 0.05)
        if let directory = ProcessInfo.processInfo.environment["RADIUS_BLANK_PAGE_IMAGES"] {
          try XCTUnwrap(rep.representation(using: .png, properties: [:])).write(to:
            URL(fileURLWithPath: directory).appendingPathComponent("artwork-\(dark ? "dark" : "light")-\(scale)x.png"))
        }
      }
    }
  }

  func testHoverSeparatesVectorObjectsAndReducedMotionRestoresRestPose() throws {
    let artwork = RadiusNativeBlankPageArtworkView(frame: .init(x: 0, y: 0, width: 400, height: 300))
    artwork.layoutSubtreeIfNeeded()
    artwork.setReducedMotion(false)
    let scene = try XCTUnwrap(artwork.layer?.sublayers?.first)
    let objects = try XCTUnwrap(scene.sublayers)
    let terminal = objects[2], folder = objects[4]
    let restTerminal = terminal.position, restFolder = folder.position
    XCTAssertTrue(terminal.sublayers?.contains { $0 is CAShapeLayer } == true)
    XCTAssertNil(terminal.contents)
    artwork.setHover(true)
    XCTAssertGreaterThan(terminal.position.x, restTerminal.x)
    XCTAssertLessThan(folder.position.x, restFolder.x)
    XCTAssertLessThan(terminal.position.y, restTerminal.y)
    XCTAssertLessThan(folder.position.y, restFolder.y)
    let animation = try XCTUnwrap(folder.animation(forKey: "radius.empty-state.position") as? CABasicAnimation)
    XCTAssertEqual(animation.duration, RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000)
    artwork.setHover(false)
    XCTAssertEqual(terminal.position, restTerminal)
    XCTAssertEqual(folder.position, restFolder)
    artwork.setHover(true)
    artwork.setReducedMotion(true)
    XCTAssertEqual(terminal.position, restTerminal)
    XCTAssertEqual(folder.position, restFolder)
    XCTAssertNil(folder.animationKeys())
    XCTAssertNil(artwork.hitTest(.init(x: 200, y: 150)))
  }

  func testCompositedStackOnLeasedDisplay() throws {
    let env = ProcessInfo.processInfo.environment
    guard let display = env["CODEX_VIRTUAL_DISPLAY_ID"],
      let directory = env["RADIUS_BLANK_PAGE_IMAGES"] else { throw XCTSkip("Requires the virtual-display lab lease") }
    let screen = try XCTUnwrap(NSScreen.screens.first {
      ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.stringValue == display
    })
    let rect = CGRect(x: screen.frame.minX + 60, y: screen.frame.minY + 60, width: 720, height: 480)
    XCTAssertTrue(screen.frame.contains(rect))
    let panel = NSPanel(contentRect: rect, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.isReleasedWhenClosed = false
    defer { panel.close() }
    panel.hasShadow = false
    let view = RadiusNativeBlankPageView(frame: .init(origin: .zero, size: rect.size))
    panel.contentView = view
    view.update(dark: false, emptyWindow: true)
    view.layoutSubtreeIfNeeded()
    let artwork = try XCTUnwrap(view.subviews.compactMap { $0 as? RadiusNativeBlankPageArtworkView }.first)
    artwork.setReducedMotion(false)
    panel.orderFrontRegardless()
    XCTAssertTrue(screen.frame.contains(panel.frame))
    XCTAssertEqual(panel.screen, screen)
    for (name, dark, hover) in [("rest", false, false), ("hover", false, true), ("tilt", false, true), ("dark-hover", true, true), ("leave", false, false)] {
      view.update(dark: dark, emptyWindow: true)
      view.layoutSubtreeIfNeeded()
      let event = try XCTUnwrap(NSEvent.enterExitEvent(with: hover ? .mouseEntered : .mouseExited,
        location: .zero, modifierFlags: [], timestamp: 0, windowNumber: panel.windowNumber,
        context: nil, eventNumber: 0, trackingNumber: 0, userData: nil))
      if hover { artwork.mouseEntered(with: event) } else { artwork.mouseExited(with: event) }
      if name == "tilt" {
        let location = artwork.convert(CGPoint(x: artwork.bounds.width * 0.8, y: artwork.bounds.height * 0.25), to: nil)
        let moved = try XCTUnwrap(NSEvent.mouseEvent(with: .mouseMoved, location: location, modifierFlags: [],
          timestamp: 0, windowNumber: panel.windowNumber, context: nil, eventNumber: 1, clickCount: 0, pressure: 0))
        artwork.mouseMoved(with: moved)
      }
      RunLoop.current.run(until: Date().addingTimeInterval(0.25))
      let capture = Process()
      capture.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
      capture.arguments = ["-x", "-o", "-l", String(panel.windowNumber), directory + "/composited-" + name + ".png"]
      try capture.run(); capture.waitUntilExit()
      XCTAssertEqual(capture.terminationStatus, 0)
    }
    XCTAssertFalse(artwork.hovered)
  }

  func testLightDarkAndCompactPlaceholdersAreOpaquePassiveAndReadable() throws {
    for dark in [false, true] {
      for width: CGFloat in [280, 720] {
        let window = NSWindow(contentRect: .init(x: 0, y: 0, width: width, height: 440),
          styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        defer { window.close() }
        let view = RadiusNativeBlankPageView(frame: .init(x: 0, y: 0, width: width, height: 440))
        window.contentView = view
        view.update(dark: dark, emptyWindow: false)
        view.layoutSubtreeIfNeeded()
        let artwork = try XCTUnwrap(view.subviews.compactMap { $0 as? RadiusNativeBlankPageArtworkView }.first)
        XCTAssertEqual(artwork.layer?.contentsScale, window.backingScaleFactor)
        XCTAssertEqual(artwork.layer?.shouldRasterize, false)
        let pixelFrame = view.convertToBacking(artwork.frame)
        for edge in [pixelFrame.minX, pixelFrame.minY, pixelFrame.maxX, pixelFrame.maxY] {
          XCTAssertEqual(edge, edge.rounded(), accuracy: 0.001,
            "Fractional backing positions must not resample the icon edges")
        }
        XCTAssertEqual(view.layer?.backgroundColor?.alpha, 1)
        XCTAssertEqual(view.layer?.cornerRadius, 10)
        XCTAssertNil(view.hitTest(.init(x: 30, y: 30)))
        let labels = view.subviews.compactMap { $0 as? NSTextField }
        XCTAssertTrue(labels.allSatisfy { $0.frame.midX == view.bounds.midX })
        XCTAssertTrue(labels.allSatisfy { view.bounds.contains($0.frame) })
        XCTAssertTrue(view.subviews.compactMap { $0 as? RadiusNativeBlankPageHintView }.contains { $0.accessibilityLabel()?.contains("⌘L") == true })
        if let directory = ProcessInfo.processInfo.environment["RADIUS_BLANK_PAGE_IMAGES"] {
          let rep = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
          view.cacheDisplay(in: view.bounds, to: rep)
          try XCTUnwrap(rep.representation(using: .png, properties: [:])).write(to:
            URL(fileURLWithPath: directory).appendingPathComponent("blank-\(dark ? "dark" : "light")-\(Int(width)).png"))
        }
        XCTAssertFalse(window.isVisible)
      }
    }
  }
}
