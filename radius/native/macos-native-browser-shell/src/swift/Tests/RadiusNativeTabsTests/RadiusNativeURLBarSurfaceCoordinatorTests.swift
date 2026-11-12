import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeURLBarSurfaceCoordinatorTests: XCTestCase {
  func testSwitchingTabsKeepsTheGlassMountedAndInvalidatesOldActions() throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 420, height: 120),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let root = try XCTUnwrap(window.contentView)
    let reference = NSView(frame: root.bounds)
    root.addSubview(reference)
    let coordinator = RadiusNativeURLBarSurfaceCoordinator()
    let activation = RadiusNativeOmniboxActivationView(frame: .zero)
    let split = RadiusNativeSplitControlView(frame: .zero)
    let frame = CGRect(x: 8, y: 46, width: 280, height: 36)
    func update(_ tabID: Int, loading: Bool) {
      activation.update(presentation: .init(tabId: tabID, url: "https://example.test/\(tabID)",
        loading: loading, loadProgress: loading ? 0.06 : 1),
        activeTab: .init(tabId: tabID, title: "Background page", url: "https://example.test/\(tabID)", active: true, loading: loading), dark: false)
      coordinator.update(root: root, above: reference, snapshots: [
        .init(target: .init(tabID: tabID, cellID: "cell-\(tabID)"), frameInRoot: frame,
          theme: .init(), flags: .init(sidebar: true), shortcutsEnabled: true, activation: activation,
          actions: [.init(kind: .split, view: split, frameInRoot: .init(x: 254, y: 50, width: 28, height: 28))],
          textTrailingReserve: 40)
      ])
      root.layoutSubtreeIfNeeded()
    }
    update(1, loading: false)
    let surface = try XCTUnwrap(activation.superview as? RadiusNativeURLBarSurfaceView)
    let glass = try XCTUnwrap(surface.subviews.first as? RadiusNativeGlassEffectView)
    let oldIdentity = try XCTUnwrap(surface.identity(for: .split))
    let button = try XCTUnwrap(split.subviews.compactMap { $0 as? RadiusNativeURLBarActionButton }.first)
    for tabID in [2, 3, 1, 2] {
      for loading in [true, false] {
        update(tabID, loading: loading)
        XCTAssertTrue(activation.superview === surface, "Tab activation must not remount the glass owner")
        XCTAssertTrue(glass.superview === surface)
        XCTAssertTrue(surface.superview === root)
        XCTAssertEqual(surface.frame, frame)
        XCTAssertEqual(glass.frame, surface.bounds)
        XCTAssertFalse(surface.allowsAction(.split, identity: oldIdentity), "Returning to an old tab cannot revive a held action")
        XCTAssertTrue(surface.allowsAction(.split, identity: try XCTUnwrap(surface.identity(for: .split))))
        coordinator.setSplitMenuTarget(.init(tabID: tabID, cellID: "cell-\(tabID)"))
        XCTAssertEqual(button.accessibilityValue() as? String, "Menu open")
        coordinator.setSplitMenuTarget(.init(tabID: 99, cellID: nil))
        XCTAssertEqual(button.accessibilityValue() as? String, "Menu closed")
      }
    }
    coordinator.hide(.init(tabID: 1, cellID: "cell-1"))
    XCTAssertFalse(surface.isHidden, "An old target cannot hide the rebound surface")
    coordinator.hide(.init(tabID: 2, cellID: "cell-2"))
    XCTAssertTrue(surface.isHidden)
    coordinator.removeAll()
    XCTAssertNil(surface.superview)
  }
}
