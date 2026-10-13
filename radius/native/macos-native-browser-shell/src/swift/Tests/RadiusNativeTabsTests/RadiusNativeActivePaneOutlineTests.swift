import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeActivePaneOutlineTests: XCTestCase {
  private let bounds = CGRect(x: 0, y: 0, width: 1000, height: 700)
  private func layout(focused: String? = "left", axis: RadiusNativeSplitAxis = .horizontal) -> RadiusNativeTabLayout {
    .init(slots: [.init(id: "slot", root: .split(id: "split", axis: axis,
      children: [.leaf(id: "left", tabId: 11), .leaf(id: "right", tabId: 12)], sizes: [0.5, 0.5]))],
      activeSlotId: "slot", focusedCellId: focused)
  }

  func testActiveTabWinsOverStaleLayoutFocusInBothDirectionsAndDuringResize() {
    for axis in [RadiusNativeSplitAxis.horizontal, .vertical] {
      for active in [11, 12] {
        for focused in ["left", "right", "removed-cell", nil] as [String?] {
          for sizes in [[0.5, 0.5], [0.3, 0.7]] {
            let panes = RadiusNativeSplitPaneGeometryEngine.layout(browserCardFrame: bounds,
              splitLayout: layout(focused: focused, axis: axis), activeTabId: active,
              sizeOverrides: ["split": sizes])
            XCTAssertEqual(panes.filter(\.focused).map(\.tabId), [active])
          }
        }
      }
    }
  }

  func testNoActiveTabMeansNoFocusRingEvenWhenTheLayoutRemembersAPane() {
    let panes = RadiusNativeSplitPaneGeometryEngine.layout(browserCardFrame: bounds,
      splitLayout: layout(), activeTabId: nil)
    XCTAssertTrue(panes.allSatisfy { !$0.focused })
  }

  func testActiveTabSelectsItsOwnSlotInsteadOfAnOldRememberedSlot() {
    let stale = layout()
    let other = RadiusNativeTabSlot(id: "other", root: .split(id: "nested", axis: .vertical,
      children: [.leaf(id: "top", tabId: 21), .leaf(id: "bottom", tabId: 22)], sizes: [0.4, 0.6]))
    let slots = RadiusNativeTabLayout(slots: stale.slots + [other], activeSlotId: "slot", focusedCellId: "left")
    let panes = RadiusNativeSplitPaneGeometryEngine.layout(browserCardFrame: bounds,
      splitLayout: slots, activeTabId: 22)
    XCTAssertEqual(panes.map(\.tabId), [21, 22])
    XCTAssertEqual(panes.filter(\.focused).map(\.tabId), [22])
    XCTAssertTrue(RadiusNativeSplitPaneGeometryEngine.layout(browserCardFrame: bounds,
      splitLayout: slots, activeTabId: 99).isEmpty)
  }

  func testControllerMovesTheActualRingOnSelectionOnlyUpdatesAndClearsItAfterClose() throws {
    for axis in [RadiusNativeSplitAxis.horizontal, .vertical] {
      for dark in [false, true] {
        let window = NSWindow(contentRect: bounds, styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        defer { window.close() }
        let source = NSView(frame: bounds)
        window.contentView!.addSubview(source)
        var receipt: RadiusNativeBrowserGeometry?
        func state(_ active: Int, revision: Int) -> RadiusNativeBrowserShellState {
          let tabs: [RadiusNativeTab] = [
            .init(tabId: 11, title: "Page", url: "https://example.test", active: active == 11),
            .init(tabId: 12, title: "Terminal", url: "radius://terminal", active: active == 12),
          ]
          return .init(revision: revision, nativeRevision: revision, nativeLayoutRevision: 1,
            shellId: "outline", dark: dark, activeTabId: active,
            splitPaneToolbars: tabs.map { .init(cellId: $0.tabId == 11 ? "left" : "right", tabId: $0.tabId,
              addressBarPresentation: .init(tabId: $0.tabId, url: $0.url)) },
            tabs: tabs, splitLayout: layout(focused: "left", axis: axis))
        }
        let controller = RadiusNativeBrowserShellController(sourceView: source, state: state(11, revision: 1),
          intentDelivery: .native({ _, _ in }), geometryHandler: { receipt = $0 })
        controller.debugSetReducedMotion(true)
        XCTAssertTrue(controller.attach())
        defer { controller.detach() }
        let root = try XCTUnwrap(window.contentView!.subviews.first { $0.accessibilityIdentifier() == "radius.native-shell.root" })
        let chrome = try XCTUnwrap(root.subviews.compactMap { $0 as? RadiusNativeBrowserCardChromeView }.first)
        for revision in 2...17 {
          let active = revision.isMultiple(of: 2) ? 12 : 11
          controller.update(state: state(active, revision: revision), animated: false)
          controller.acknowledgeBrowserCardGeometry(try XCTUnwrap(receipt), succeeded: true)
          XCTAssertFalse(chrome.isHidden, "A stale focusedCellId must not suppress the new card plan")
          // Use the controller's actual header frame to locate the selected pane,
          // so this assertion does not depend on remembered layout focus.
          let header = try XCTUnwrap(controller.debugSplitTitleHeader(tabId: active))
          let ring = try XCTUnwrap(chrome.layer?.sublayers?.max(by: { $0.zPosition < $1.zPosition }))
          XCTAssertFalse(ring.isHidden)
          let outline = try XCTUnwrap(ring.sublayers?.first as? CAShapeLayer)
          let ringBounds = try XCTUnwrap(outline.path).boundingBoxOfPath
          XCTAssertTrue(ringBounds.contains(header.frame))
          let inactive = try XCTUnwrap(controller.debugSplitTitleHeader(tabId: active == 11 ? 12 : 11))
          XCTAssertFalse(ringBounds.contains(CGPoint(x: inactive.frame.midX, y: inactive.frame.midY)))
        }
        controller.update(state: .init(revision: 18, nativeRevision: 18, nativeLayoutRevision: 2,
          shellId: "outline", dark: dark, activeTabId: 11,
          singlePaneLayout: .init(enabled: true, targetWebContentsId: 11),
          tabs: [.init(tabId: 11, title: "Page", url: "https://example.test", active: true)]), animated: false)
        controller.acknowledgeBrowserCardGeometry(try XCTUnwrap(receipt), succeeded: true)
        let ring = try XCTUnwrap(chrome.layer?.sublayers?.max(by: { $0.zPosition < $1.zPosition }))
        XCTAssertTrue(ring.isHidden, "Closing a split must remove its previous focus outline")
        XCTAssertFalse(window.isVisible)
      }
    }
  }
}
