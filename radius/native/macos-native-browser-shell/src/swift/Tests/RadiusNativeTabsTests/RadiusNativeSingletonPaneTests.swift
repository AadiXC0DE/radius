import AppKit
import XCTest
import RadiusPaneKit
@testable import RadiusNativeTabs

@MainActor final class RadiusNativeSingletonPaneTests: XCTestCase {
  func testSingletonSidebarPlacementKeepsAnchorAndDoesNotTargetItself() throws {
    func row(_ id: Int, _ y: CGFloat) -> RadiusTabPresentationItem {
      .init(id: "row-\(id)", kind: .tab, tabIds: [id], groupId: nil,
        title: "Tab \(id)", active: id == 2, pinned: false, collapsed: false,
        frame: .init(x: 8, y: y, width: 240, height: 34))
    }
    let items = [row(1, 10), row(2, 44), row(3, 78)]
    let bounds = CGRect(x: 0, y: 0, width: 256, height: 150)
    let drop = try XCTUnwrap(RadiusNativePaneSidebarDrop.resolve(point: .init(x: 50, y: 100),
      bounds: bounds, items: items, sourceTabID: 2))
    XCTAssertEqual(drop.targetTabID, 3); XCTAssertTrue(drop.after)
    XCTAssertNil(RadiusNativePaneSidebarDrop.resolve(point: .init(x: 50, y: 50),
      bounds: bounds, items: items, sourceTabID: 2))
  }

  func testCollapseRemovesHeaderAndResplitCreatesSeparateHeadersWithPickerOpen() throws {
    _ = NSApplication.shared
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1200, height: 800),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let canvas = try XCTUnwrap(window.contentView)
    let source = NSView(frame: canvas.bounds); canvas.addSubview(source)
    var intents: [[String: Any]] = []
    func state(_ split: Bool, _ revision: Int) -> RadiusNativeBrowserShellState {
      .init(nativeLayoutRevision: revision, shellId: "singleton", activeTabId: 1,
        singlePaneLayout: .init(enabled: !split, targetWebContentsId: split ? nil : 1),
        splitPaneToolbars: split ? [1, 2].map { .init(cellId: "c\($0)", tabId: $0,
          addressBarPresentation: .init(tabId: $0, url: "https://example.test")) } : [],
        addressBarPresentation: .init(tabId: 1, url: "https://example.test"),
        nativeSplitControlEnabled: true,
        tabs: [.init(tabId: 1, title: "One"), .init(tabId: 2, title: "Two")],
        splitLayout: .init(slots: [.init(id: "s", root: split
          ? .split(id: "r", axis: .horizontal, children: [.leaf(id: "c1", tabId: 1), .leaf(id: "c2", tabId: 2)], sizes: [1, 1])
          : .leaf(id: "c1", tabId: 1))], activeSlotId: "s", focusedCellId: "c1"))
    }
    let controller = RadiusNativeBrowserShellController(sourceView: source, state: state(true, 1),
      intentHandler: { intents.append($0) })
    XCTAssertTrue(controller.attach())
    defer { controller.detach(); window.close() }
    for revision in 2...8 {
      let split = revision % 2 == 1
      if split {
        XCTAssertTrue(controller.showOmnibox(request: .init(promptId: "picker-\(revision)",
          targetTabId: 1, sourceNativeLayoutRevision: revision - 1,
          anchorRect: .init(x: 0, y: 0, width: 600, height: 40), initialValue: ""),
          inputHandler: { _ in }, resolveHandler: { _ in }))
      }
      controller.update(state: state(split, revision))
      canvas.layoutSubtreeIfNeeded()
      XCTAssertEqual(controller.debugSplitTitleHeaderCount, split ? 2 : 0)
      if split {
        let title = try XCTUnwrap(controller.debugSplitTitleHeader(tabId: 1))
        let other = try XCTUnwrap(controller.debugSplitTitleHeader(tabId: 2))
        XCTAssertFalse(title.isHidden); XCTAssertFalse(other.isHidden)
        XCTAssertEqual(title.titleLabel.stringValue, "One")
        XCTAssertLessThan(title.frame.maxX, other.frame.minX, "Header gutter must stay open")
        XCTAssertLessThan(title.frame.width, canvas.bounds.width / 2)
      }
      if !split {
        XCTAssertNil(controller.debugSplitTitleHeader(tabId: 1))
        let geometry = RadiusNativeBrowserGeometryEngine.layout(windowContentBounds: canvas.bounds,
          sidebarWidth: 256, sidebarMinimumWidth: 180, sidebarMaximumWidth: 600,
          sidebarCollapsed: false, contentFullscreen: false,
          sidebarNavigation: true, input: state(false, revision).singlePaneLayout)
        XCTAssertNil(geometry.toolbarFrame)
        XCTAssertEqual(geometry.viewportRect, geometry.browserCardFrame)
      }
    }
  }
}
