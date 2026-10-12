import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativePaneBackingTests: XCTestCase {
  private func state(ids: [Int], active: Int, dark: Bool = false) -> RadiusNativeBrowserShellState {
    .init(shellId: "pane-backing", dark: dark, activeTabId: active,
      splitPaneToolbars: ids.map { .init(cellId: "cell-\($0)", tabId: $0,
        addressBarPresentation: .init(tabId: $0)) },
      tabs: ids.map { .init(tabId: $0, title: "Home", url: "radius://terminal/", active: $0 == active) },
      splitLayout: .init(slots: [.init(id: "slot", root: .split(id: "split", axis: .vertical,
        children: ids.map { .leaf(id: "cell-\($0)", tabId: $0) }, sizes: ids.map { _ in 1 }))],
        activeSlotId: "slot", focusedCellId: "cell-\(active)"))
  }

  func testBackingSurvivesCloseHandoffWithoutPaintingAboveGuestsOrClaimingInput() throws {
    for dark in [false, true] {
      let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 720),
        styleMask: [.borderless], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      defer { window.close() }
      let material = NSVisualEffectView(frame: window.contentView!.bounds)
      window.contentView!.addSubview(material)
      let source = NSView(frame: window.contentView!.bounds)
      window.contentView!.addSubview(source)
      var latest: RadiusNativeBrowserGeometry?
      let controller = RadiusNativeBrowserShellController(sourceView: source,
        state: state(ids: [1, 2, 3], active: 3, dark: dark), intentDelivery: .native({ _, _ in }),
        geometryHandler: { latest = $0 })
      XCTAssertTrue(controller.attach())
      let backing = try XCTUnwrap(material.subviews.compactMap { $0 as? RadiusNativePaneBackingView }.first)
      XCTAssertNil(backing.hitTest(.init(x: 500, y: 500)))
      XCTAssertFalse(backing.isHidden, "Backing must not wait for the async guest receipt")
      XCTAssertEqual(backing.layer?.zPosition, 0)
      XCTAssertTrue(backing.superview === material, "Backing must be below the remote compositor, not just the guest NSView proxy")
      XCTAssertFalse(backing.allowsVibrancy)
      XCTAssertEqual(backing.layer?.sublayers?.count, 3)
      let color = try XCTUnwrap(backing.layer?.sublayers?.first as? CAShapeLayer).fillColor
      let rgb = try XCTUnwrap(color.flatMap { NSColor(cgColor: $0)?.usingColorSpace(.sRGB) })
      XCTAssertEqual(rgb.redComponent, dark ? 10.0/255 : 1, accuracy: 0.0001)
      let before = try XCTUnwrap(latest)
      controller.acknowledgeBrowserCardGeometry(before, succeeded: true)
      controller.update(state: state(ids: [1, 2], active: 2, dark: dark))
      XCTAssertFalse(backing.isHidden)
      XCTAssertEqual(backing.layer?.sublayers?.count, 2)
      XCTAssertTrue(backing.layer?.sublayers?.compactMap { ($0 as? CAShapeLayer)?.path }
        .contains { $0.contains(.init(x: 800, y: 650)) } == true,
        "Successor's expanded canvas must cover the vacated closing pane immediately")
      XCTAssertTrue(controller.setSpacePresented(false))
      XCTAssertTrue(backing.isHidden)
      XCTAssertTrue(controller.setSpacePresented(true))
      XCTAssertFalse(backing.isHidden)
      controller.detach()
      XCTAssertNil(backing.superview)
      XCTAssertTrue(backing.isHidden)
      XCTAssertFalse(window.isVisible)
    }
  }
}
