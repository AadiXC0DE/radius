import AppKit
import XCTest

@testable import RadiusNativeTabs

@MainActor
final class RadiusNativePwaInstallControlTests: XCTestCase {
  func testPwaControlPublishesStableDynamicAccessibilityIdentity() {
    let control = RadiusNativePwaInstallControlView(
      frame: CGRect(x: 0, y: 0, width: 24, height: 24)
    )
    control.update(
      dark: false,
      appName: "Radius Test App",
      enabled: true,
      accessibilityScope: "cell-1"
    )

    XCTAssertEqual(control.debugAccessibilityIdentifier, "radius.toolbar.install-pwa.cell-1")
    XCTAssertEqual(control.debugAccessibilityLabel, "Install Radius Test App")
    XCTAssertTrue(control.debugButtonEnabled)
  }

  func testPwaControlEmitsInstallAndHonorsDisabledState() {
    let control = RadiusNativePwaInstallControlView(
      frame: CGRect(x: 0, y: 0, width: 24, height: 24)
    )
    var installCount = 0
    control.onInstall = { installCount += 1 }
    control.update(dark: true, appName: nil, enabled: true)

    control.debugPerformInstall()
    XCTAssertEqual(installCount, 1)
    XCTAssertEqual(control.debugAccessibilityLabel, "Install app")

    control.update(dark: true, appName: "App", enabled: false)
    control.debugPerformInstall()
    XCTAssertEqual(installCount, 1)
    XCTAssertFalse(control.debugButtonEnabled)
    XCTAssertEqual(control.debugAccessibilityIdentifier, "radius.toolbar.install-pwa")
  }
}
