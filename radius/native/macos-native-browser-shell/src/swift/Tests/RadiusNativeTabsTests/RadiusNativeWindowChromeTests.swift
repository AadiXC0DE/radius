import AppKit
import XCTest
@testable import RadiusNativeTabs

final class RadiusNativeWindowChromeTests: XCTestCase {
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
    lights.present(in: first, horizontalOffset: 0, visible: true, floating: true)
    let host = try XCTUnwrap(close.superview)
    lights.present(in: second, horizontalOffset: 0, visible: true, floating: true)
    lights.restore(from: first)
    XCTAssertTrue(host.superview === second, "Outgoing space teardown must not steal the active window buttons")
    XCTAssertTrue(window.standardWindowButton(.closeButton) === close)
    lights.restore(from: second)
    XCTAssertTrue(close.superview === titlebar)
    XCTAssertNil(host.superview)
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
