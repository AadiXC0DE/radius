import XCTest

@testable import RadiusNativeTabs

final class RadiusNativeTabKeyboardInteractionTests: XCTestCase {
  func testReturnAndSpaceActivateFocusedTabRows() {
    XCTAssertTrue(
      RadiusNativeTabKeyboardInteraction.activates(
        keyCode: 36,
        charactersIgnoringModifiers: "\r"
      )
    )
    XCTAssertTrue(
      RadiusNativeTabKeyboardInteraction.activates(
        keyCode: 49,
        charactersIgnoringModifiers: " "
      )
    )
    XCTAssertTrue(
      RadiusNativeTabKeyboardInteraction.activates(
        keyCode: 76,
        charactersIgnoringModifiers: "\r"
      )
    )
  }

  func testUnrelatedKeysRemainAvailableToTheResponderChain() {
    XCTAssertFalse(
      RadiusNativeTabKeyboardInteraction.activates(
        keyCode: 53,
        charactersIgnoringModifiers: "\u{1b}"
      )
    )
  }
}
