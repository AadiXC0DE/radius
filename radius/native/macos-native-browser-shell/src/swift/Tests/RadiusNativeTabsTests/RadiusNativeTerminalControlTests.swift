import AppKit
import XCTest

@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeTerminalControlTests: XCTestCase {
  func testTerminalControlPublishesStableAccessibilityIdentity() {
    let control = RadiusNativeTerminalControlView(
      frame: CGRect(x: 0, y: 0, width: 28, height: 28)
    )
    control.update(dark: false, enabled: true)

    XCTAssertEqual(control.debugAccessibilityIdentifier, "radius.toolbar.toggle-terminal")
    XCTAssertEqual(control.debugAccessibilityLabel, "Toggle terminal")
    XCTAssertTrue(control.debugButtonEnabled)

    control.update(dark: false, enabled: true, accessibilityScope: "cell-left")
    XCTAssertEqual(
      control.debugAccessibilityIdentifier,
      "radius.toolbar.toggle-terminal.cell-left"
    )
  }

  func testTerminalControlEmitsToggleAndHonorsDisabledState() {
    let control = RadiusNativeTerminalControlView(
      frame: CGRect(x: 0, y: 0, width: 28, height: 28)
    )
    var toggleCount = 0
    control.onToggleTerminal = { toggleCount += 1 }
    control.update(dark: true, enabled: true)

    control.debugPerformToggleTerminal()
    XCTAssertEqual(toggleCount, 1)

    control.update(dark: true, enabled: false)
    control.debugPerformToggleTerminal()
    XCTAssertEqual(toggleCount, 1)
    XCTAssertFalse(control.debugButtonEnabled)
  }
}
