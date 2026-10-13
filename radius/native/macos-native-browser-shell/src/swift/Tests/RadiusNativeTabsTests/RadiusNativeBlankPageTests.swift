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
    XCTAssertEqual(plans, [.init(id: "right", frame: right, emptyWindow: false)])
    XCTAssertFalse(plans[0].frame.intersects(left))
    XCTAssertTrue(RadiusNativeBlankPagePlan.make(state: state, geometry: geometry(state), splitViewports: [
      .init(cellId: "right", tabId: 2, targetWebContentsId: 1, viewportRect: right)]).isEmpty)
  }

  func testNativePlaceholderWaitsForGeometryReceiptAndDisappearsOnNavigation() throws {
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
    XCTAssertTrue(placeholder.isHidden)
    controller.acknowledgeBrowserCardGeometry(try XCTUnwrap(latest), succeeded: true)
    XCTAssertFalse(placeholder.isHidden)
    controller.update(state: .init(revision: 2, shellId: "blank", activeTabId: 1,
      singlePaneLayout: .init(enabled: true, targetWebContentsId: 1),
      tabs: [.init(tabId: 1, title: "Page", url: "https://example.test", active: true)]), animated: false)
    XCTAssertNil(placeholder.superview, "Remove immediately, not after the new page paints")
    XCTAssertFalse(window.isVisible)
  }

  func testClosingTheLastPageShowsTheEmptyWindowCardUntilAnExplicitNewTab() throws {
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
        tabs: [.init(tabId: 7, title: "Page", url: "https://example.test", active: true)])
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
      XCTAssertTrue(placeholder.isHidden, "Wait for the closed guest's viewport to be released")
      controller.acknowledgeBrowserCardGeometry(try XCTUnwrap(latest), succeeded: true)
      XCTAssertFalse(placeholder.isHidden)
      XCTAssertEqual(placeholder.layer?.backgroundColor?.alpha, 1)
      XCTAssertEqual(placeholder.layer?.cornerRadius, 10)
      XCTAssertTrue(placeholder.subviews.compactMap { $0 as? NSTextField }
        .contains { $0.stringValue.contains("⌘T") })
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
        XCTAssertEqual(view.layer?.backgroundColor?.alpha, 1)
        XCTAssertEqual(view.layer?.cornerRadius, 10)
        XCTAssertNil(view.hitTest(.init(x: 30, y: 30)))
        let labels = view.subviews.compactMap { $0 as? NSTextField }
        XCTAssertTrue(labels.allSatisfy { $0.frame.midX == view.bounds.midX })
        XCTAssertTrue(labels.allSatisfy { view.bounds.contains($0.frame) })
        XCTAssertTrue(labels.contains { $0.stringValue.contains("⌘L") })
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
