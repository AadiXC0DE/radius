import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeTabSelectionLayoutTests: XCTestCase {
  private func state(active: Int, revision: Int, width: Double = 360) -> RadiusNativeBrowserShellState {
    .init(revision: revision, nativeLayoutRevision: revision, shellId: "selection-layout",
      activeTabId: active, sidebarWidth: width,
      singlePaneLayout: .init(enabled: active == 3, targetWebContentsId: active == 3 ? 3 : nil),
      splitPaneToolbars: [
        .init(cellId: "chat", tabId: 1, addressBarPresentation: .init(tabId: 1)),
        .init(cellId: "home", tabId: 2, addressBarPresentation: .init(tabId: 2))],
      tabs: [
        .init(tabId: 1, title: "New Chat", url: "radius://chat", active: active == 1),
        .init(tabId: 2, title: "Home", url: "https://example.test", active: active == 2),
        .init(tabId: 3, title: "home depot - Google Search", url: "https://www.google.com", active: active == 3)],
      tabGroups: [.init(id: "radius", name: "Radius", tabIds: [1, 2], pinned: true)],
      splitLayout: .init(slots: [
        .init(id: "split", root: .split(id: "pair", axis: .horizontal,
          children: [.leaf(id: "chat", tabId: 1), .leaf(id: "home", tabId: 2)], sizes: [0.5, 0.5])),
        .init(id: "google", root: .leaf(id: "google-cell", tabId: 3))],
        activeSlotId: active == 3 ? "google" : "split",
        focusedCellId: active == 1 ? "chat" : active == 2 ? "home" : "google-cell"))
  }

  private func descendants(_ view: NSView) -> [NSView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }

  func testSelectionDoesNotChangeTheSidebarSceneFrames() {
    for width in [220.0, 290, 360] {
      let baseline = RadiusSidebarSceneBuilder.build(state: state(active: 3, revision: 1, width: width), style: .sidebarBrowser)
      for (index, active) in [1, 2, 3, 2, 3, 1, 3].enumerated() {
        let next = RadiusSidebarSceneBuilder.build(state: state(active: active, revision: index + 2, width: width), style: .sidebarBrowser)
        XCTAssertEqual(next.rows.map(\.frame), baseline.rows.map(\.frame))
        XCTAssertEqual(next.chromeItems.map(\.frame), baseline.chromeItems.map(\.frame))
        XCTAssertEqual(next.scrollContentHeight, baseline.scrollContentHeight)
      }
    }
  }

  func testSwitchingBetweenSplitAndNormalTabsDoesNotMoveExistingSidebarRows() throws {
    for floating in [false, true] {
      let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 1200, height: 760),
        styleMask: [.borderless], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      defer { window.close() }
      let root = try XCTUnwrap(window.contentView)
      let source = NSView(frame: root.bounds)
      root.addSubview(source)
      let suite = "SelectionLayoutTests.\(UUID().uuidString)"
      let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
      defer { defaults.removePersistentDomain(forName: suite) }
      let controller = RadiusNativeBrowserShellController(sourceView: source,
        state: state(active: 3, revision: 1), intentHandler: { _ in }, geometryHandler: { _ in },
        sidebarPreferenceStore: .init(defaults: defaults))
      controller.debugSetReducedMotion(true)
      XCTAssertTrue(controller.attach())
      defer { controller.detach() }
      if floating {
        XCTAssertTrue(controller.requestSidebarToggleFromShortcut())
        XCTAssertTrue(controller.revealCollapsedSidebarOverlay())
      }
      root.layoutSubtreeIfNeeded()
      let google = try XCTUnwrap(descendants(root).compactMap { $0 as? RadiusNativeTabRowView }
        .first { $0.item.tabIds == [3] })
      let scroll = try XCTUnwrap(google.enclosingScrollView)
      let originalFrame = google.convert(google.bounds, to: root)
      let originalOffset = scroll.contentView.bounds.origin
      for (index, active) in [1, 2, 3, 2, 3, 1, 3].enumerated() {
        controller.update(state: state(active: active, revision: index + 2), animated: true)
        root.layoutSubtreeIfNeeded()
        XCTAssertEqual(google.convert(google.bounds, to: root), originalFrame,
          "Selecting \(active) must not shift Google (floating=\(floating))")
        XCTAssertEqual(scroll.contentView.bounds.origin, originalOffset)
      }
      XCTAssertFalse(window.isVisible)
    }
  }
}
