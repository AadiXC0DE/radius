import XCTest
@testable import RadiusNativeTabs

final class RadiusNativeWindowChromeTests: XCTestCase {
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
