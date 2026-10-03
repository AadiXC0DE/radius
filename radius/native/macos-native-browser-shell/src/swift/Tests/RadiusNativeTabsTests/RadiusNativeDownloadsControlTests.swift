import AppKit
import XCTest

@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeDownloadsControlTests: XCTestCase {
  func testDownloadsControlReflectsVisibilityProgressAndAccessibility() {
    let control = RadiusNativeDownloadsControlView(
      frame: CGRect(x: 0, y: 0, width: 42, height: 32)
    )
    control.update(
      presentation: RadiusNativeDownloadsPresentation(
        visible: true,
        showProgress: true,
        progress: 0.42,
        progressCompletionMs: 0,
        shimmering: false
      ),
      dark: false
    )

    XCTAssertFalse(control.isHidden)
    XCTAssertEqual(control.debugAccessibilityIdentifier, "radius.native-shell.downloads")
    XCTAssertEqual(control.debugAccessibilityValue, "42 percent")

    control.update(presentation: .init(), dark: true)
    XCTAssertTrue(control.isHidden)
  }

  func testDownloadsControlEmitsOpenOnlyWhileVisible() {
    let control = RadiusNativeDownloadsControlView(
      frame: CGRect(x: 0, y: 0, width: 42, height: 32)
    )
    var openCount = 0
    control.onOpen = { openCount += 1 }

    control.update(
      presentation: .init(visible: true),
      dark: false
    )
    control.debugPerformOpen()
    XCTAssertEqual(openCount, 1)

    control.update(presentation: .init(), dark: false)
    control.debugPerformOpen()
    XCTAssertEqual(openCount, 1)
  }

  func testDownloadsPresentationClampsUntrustedProgressValues() {
    XCTAssertEqual(RadiusNativeDownloadsPresentation(progress: -2).progress, 0)
    XCTAssertEqual(RadiusNativeDownloadsPresentation(progress: 4).progress, 1)
    XCTAssertEqual(
      RadiusNativeDownloadsPresentation(progressCompletionMs: 90_000).progressCompletionMs,
      60_000
    )
  }
}
