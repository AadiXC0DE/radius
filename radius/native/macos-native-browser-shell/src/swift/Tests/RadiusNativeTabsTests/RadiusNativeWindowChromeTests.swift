import AppKit
import XCTest
@testable import RadiusNativeTabs

final class RadiusNativeWindowChromeTests: XCTestCase {
  @MainActor
  private final class RebuildingWindow: NSWindow {
    var replacementButtons: [NSWindow.ButtonType: NSButton] = [:]
    override func standardWindowButton(_ type: NSWindow.ButtonType) -> NSButton? {
      replacementButtons[type] ?? super.standardWindowButton(type)
    }
  }

  @MainActor
  func testReplacementButtonsFollowDrawerAndRestoreFreshFrames() throws {
    _ = NSApplication.shared
    let window = RebuildingWindow(contentRect: .init(x: 0, y: 0, width: 900, height: 640),
      styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
      backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { XCTAssertFalse(window.isVisible); window.close() }
    let root = try XCTUnwrap(window.contentView)
    let types = RadiusNativeWindowChromePolicy.trafficLightButtonTypes
    let oldButtons = try types.map { try XCTUnwrap(window.standardWindowButton($0)) }
    let parent = try XCTUnwrap(oldButtons.first?.superview)
    let container = try XCTUnwrap(parent.superview)
    let originalParentHeight = parent.frame.height, originalContainerHeight = container.frame.height
    let lights = RadiusNativeTrafficLights.forWindow(window)
    lights.present(in: root, horizontalOffset: 0, visible: true)
    let outgoingFrames = oldButtons.map(\.frame)
    let freshFrames = types.indices.map { CGRect(x: 12 + $0 * 20, y: 8, width: 14, height: 14) }
    for (index, type) in types.enumerated() {
      oldButtons[index].removeFromSuperview()
      let replacement = NSButton(frame: freshFrames[index])
      parent.addSubview(replacement)
      window.replacementButtons[type] = replacement
    }

    lights.present(in: root, horizontalOffset: -80, visible: false)
    for (index, type) in types.enumerated() {
      let button = try XCTUnwrap(window.standardWindowButton(type))
      XCTAssertTrue(button.isHidden)
      XCTAssertTrue(button.superview === parent)
      XCTAssertEqual(button.convert(button.bounds, to: root).minX, -64 + CGFloat(index) * 23, accuracy: 0.001)
      XCTAssertEqual(oldButtons[index].frame, outgoingFrames[index], "Detached buttons must not be repositioned")
      XCTAssertFalse(oldButtons[index].isHidden, "Detached buttons must not receive the new visibility")
    }
    lights.present(in: root, horizontalOffset: 0, visible: true)
    XCTAssertTrue(window.replacementButtons.values.allSatisfy { !$0.isHidden })
    lights.restore(from: root)
    for (index, type) in types.enumerated() {
      XCTAssertEqual(window.standardWindowButton(type)?.frame, freshFrames[index])
    }
    XCTAssertEqual(parent.frame.height, originalParentHeight)
    XCTAssertEqual(container.frame.height, originalContainerHeight)
  }

  @MainActor
  func testRebuiltButtonParentsRefreshGeometryIncludingDuringRestore() throws {
    _ = NSApplication.shared
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 900, height: 640),
      styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
      backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { XCTAssertFalse(window.isVisible); window.close() }
    let root = try XCTUnwrap(window.contentView)
    let buttons = try RadiusNativeWindowChromePolicy.trafficLightButtonTypes.map {
      try XCTUnwrap(window.standardWindowButton($0))
    }
    let oldParent = try XCTUnwrap(buttons.first?.superview)
    let oldContainer = try XCTUnwrap(oldParent.superview)
    let originalParentHeight = oldParent.frame.height, originalContainerHeight = oldContainer.frame.height
    let lights = RadiusNativeTrafficLights.forWindow(window)
    lights.present(in: root, horizontalOffset: 0, visible: true)

    let container = NSView(frame: .init(x: 0, y: 608, width: 900, height: 32))
    let parent = NSView(frame: .init(x: 0, y: 4, width: 900, height: 28))
    try XCTUnwrap(root.superview).addSubview(container)
    container.addSubview(parent)
    let frames = buttons.indices.map { CGRect(x: 10 + $0 * 22, y: 6, width: 14, height: 14) }
    for (index, button) in buttons.enumerated() {
      parent.addSubview(button)
      button.frame = frames[index]
    }
    lights.present(in: root, horizontalOffset: -40, visible: true)
    XCTAssertEqual(oldParent.frame.height, originalParentHeight)
    XCTAssertEqual(oldContainer.frame.height, originalContainerHeight)
    XCTAssertEqual(parent.frame.height, 52)
    XCTAssertEqual(container.frame.height, 52)
    for (index, button) in buttons.enumerated() {
      XCTAssertTrue(button.superview === parent)
      XCTAssertEqual(button.convert(button.bounds, to: root).minX, -24 + CGFloat(index) * 23, accuracy: 0.001)
    }

    // Rebuilding only the container must refresh even if restoration is the
    // next operation, and must retain the unchanged parent's system baseline.
    let replacementContainer = NSView(frame: .init(x: 0, y: 602, width: 900, height: 38))
    try XCTUnwrap(root.superview).addSubview(replacementContainer)
    replacementContainer.addSubview(parent)
    lights.restore(from: root)
    XCTAssertEqual(container.frame.height, 32)
    XCTAssertEqual(replacementContainer.frame.height, 38)
    XCTAssertEqual(parent.frame.height, 28)
    for (index, button) in buttons.enumerated() { XCTAssertEqual(button.frame, frames[index]) }
  }

  @MainActor
  func testSameWindowSpaceTransferKeepsOneNativeButtonOwner() throws {
    _ = NSApplication.shared
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 900, height: 640),
      styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
      backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { XCTAssertFalse(window.isVisible); window.close() }
    let content = try XCTUnwrap(window.contentView)
    let first = NSView(frame: content.bounds), second = NSView(frame: content.bounds)
    content.addSubview(first); content.addSubview(second)
    let close = try XCTUnwrap(window.standardWindowButton(.closeButton))
    let titlebar = close.superview
    let lights = RadiusNativeTrafficLights.forWindow(window)
    XCTAssertTrue(lights === RadiusNativeTrafficLights.forWindow(window))
    lights.present(in: first, horizontalOffset: 0, visible: true)
    XCTAssertTrue(close.superview === titlebar)
    lights.present(in: second, horizontalOffset: 0, visible: true)
    lights.restore(from: first)
    XCTAssertEqual(close.convert(close.bounds, to: second).midY, 26, accuracy: 0.001, "Outgoing space teardown must not reposition the active window buttons")
    XCTAssertTrue(window.standardWindowButton(.closeButton) === close)
    lights.restore(from: second)
    XCTAssertTrue(close.superview === titlebar)
  }

  func testExpandedSidebarShowsTrafficLights() {
    XCTAssertTrue(
      RadiusNativeWindowChromePolicy.trafficLightsVisible(
        sidebarCollapsed: false,
        contentFullscreen: false,
        fullscreen: false
      )
    )
  }

  func testCollapsedSidebarHidesTrafficLightsOutsideFullscreen() {
    XCTAssertFalse(
      RadiusNativeWindowChromePolicy.trafficLightsVisible(
        sidebarCollapsed: true,
        contentFullscreen: false,
        fullscreen: false
      )
    )
  }

  func testFullscreenAlwaysAllowsSystemWindowControls() {
    XCTAssertTrue(
      RadiusNativeWindowChromePolicy.trafficLightsVisible(
        sidebarCollapsed: true,
        contentFullscreen: true,
        fullscreen: true
      )
    )
  }

  func testPageFullscreenHidesNativeWindowChromeOutsideSystemFullscreen() {
    XCTAssertFalse(
      RadiusNativeWindowChromePolicy.trafficLightsVisible(
        sidebarCollapsed: false,
        contentFullscreen: true,
        fullscreen: false
      )
    )
  }
}
