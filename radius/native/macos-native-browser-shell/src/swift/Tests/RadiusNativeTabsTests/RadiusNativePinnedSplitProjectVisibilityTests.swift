import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativePinnedSplitProjectVisibilityTests: XCTestCase {
  private func descendants(_ view: NSView) -> [NSView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }

  private func state(revision: Int, pins: [Int], split: Bool, active: Int) -> RadiusNativeBrowserShellState {
    let ids = pins + [10, 11, 12, 20]
    let pinSlots: [RadiusNativeTabSlot] = split ? [.init(id: "pin-\(pins[0])",
      root: .split(id: "pair", axis: .horizontal,
        children: pins.map { .leaf(id: "cell-\($0)", tabId: $0) }, sizes: nil))]
      : pins.map { .init(id: "pin-\($0)", root: .leaf(id: "cell-\($0)", tabId: $0)) }
    let slots = pinSlots + [10, 11, 12, 20].map {
      RadiusNativeTabSlot(id: "tab-\($0)", root: .leaf(id: "cell-\($0)", tabId: $0))
    }
    return .init(revision: revision, nativeRevision: revision, nativeLayoutRevision: revision,
      shellId: "pinned-split-visibility", activeTabId: active, sidebarWidth: 320,
      singlePaneLayout: .init(layoutRevision: revision, enabled: !split, targetWebContentsId: split ? nil : active),
      splitPaneToolbars: split ? pins.map { .init(cellId: "cell-\($0)", tabId: $0,
        addressBarPresentation: .init(tabId: $0, url: "about:blank")) } : [],
      tabs: ids.map { .init(tabId: $0, title: "Tab \($0)", url: "about:blank",
        active: $0 == active, pinned: pins.contains($0)) },
      tabGroups: [.init(id: "project", name: "Project", tabIds: [10, 11, 12], pinned: true, kind: "project")],
      splitLayout: .init(slots: slots,
        activeSlotId: slots.first { $0.root.tabIds.contains(active) }?.id, focusedCellId: "cell-\(active)"))
  }

  func testProjectRowsRemainVisibleAcrossPinnedCloseAndSplitReplacement() throws {
    _ = NSApplication.shared
    for retained in [false, true] {
      for reducedMotion in [false, true] {
        let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 780),
          styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        let root = try XCTUnwrap(window.contentView)
        let suite = "PinnedSplitVisibility.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        var now = 0.0
        let clock = RadiusRowAnimationClock(now: { now }, automaticallyDriven: false)
        let controller = RadiusNativeBrowserShellController(sourceView: root,
          state: state(revision: 1, pins: [1, 2], split: false, active: 1), intentDelivery: .legacyJSON { _ in },
          sidebarPreferenceStore: .init(defaults: defaults),
          motionCoordinator: RadiusTabMotionCoordinator(rowClock: clock))
        controller.debugSetReducedMotion(reducedMotion)
        XCTAssertTrue(controller.attach())
        if retained { XCTAssertTrue(controller.setSpacePresented(true)) }
        defer { controller.detach(); window.close(); defaults.removePersistentDomain(forName: suite) }
        var revision = 1
        for _ in 0..<3 {
          for (pins, split, active) in [([2], false, 10), ([2, 3], false, 3), ([2, 3], true, 3),
            ([2], false, 2), ([], false, 10), ([1, 2], true, 2), ([1, 2], false, 1)] {
            revision += 1
            controller.update(state: state(revision: revision, pins: pins, split: split, active: active), animated: true)
            now += 0.02; clock.advance()
            root.layoutSubtreeIfNeeded()
            let rows = descendants(root).compactMap { $0 as? RadiusNativeTabRowView }
            for id in [10, 11, 12] {
              let row = try XCTUnwrap(rows.first { $0.item.kind == .tab && $0.item.tabIds == [id] })
              XCTAssertFalse(row.isHiddenOrHasHiddenAncestor, "Project tab \(id), revision \(revision)")
              XCTAssertEqual(row.alphaValue, 1, accuracy: 0.001)
              XCTAssertEqual(row.bounds.intersection(row.visibleRect).height, row.bounds.height, accuracy: 0.001,
                "Project tab \(id) clipped after pins=\(pins), split=\(split), retained=\(retained)")
            }
          }
        }
        now += 1; clock.advance()
        XCTAssertFalse(window.isVisible)
      }
    }
  }
}
