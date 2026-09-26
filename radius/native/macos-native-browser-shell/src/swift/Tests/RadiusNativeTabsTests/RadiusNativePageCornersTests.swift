import XCTest
import RadiusBrowserBridge
@testable import RadiusNativeTabs

final class RadiusNativePageCornersTests: XCTestCase {
  func testFullHeightPageRoundsAllFourCorners() {
    XCTAssertEqual(RadiusNativePageCorners.viewport(fullscreen: false, split: false, hasToolbar: false), .init(radius: 10))
  }
  func testSplitGuestJoinsToolbarFlushAndRoundsTheBottomInsideItsBorder() {
    for hasToolbar in [false, true] {
      XCTAssertEqual(RadiusNativePageCorners.viewport(fullscreen: false, split: true, hasToolbar: hasToolbar),
        .init(topLeft: 0, topRight: 0, bottomRight: 9, bottomLeft: 9))
    }
  }
  func testLegacyTopToolbarHasNoCurvedSeamAgainstThePage() {
    XCTAssertEqual(RadiusNativePageCorners.viewport(fullscreen: false, split: false, hasToolbar: true),
      .init(topLeft: 0, topRight: 0, bottomRight: 10, bottomLeft: 10))
  }
  func testFullscreenAlwaysClearsCornerClipping() {
    for split in [false, true] {
      for toolbar in [false, true] {
        XCTAssertEqual(RadiusNativePageCorners.viewport(fullscreen: true, split: split, hasToolbar: toolbar), .square)
      }
    }
  }
  func testRealFavoritesStillReserveTheirTileHeight() {
    let state = RadiusNativeBrowserShellState(shellId: "corners-test", tabs: [
      .init(tabId: 1, title: "Pinned", pinned: true), .init(tabId: 2, title: "Page")])
    let scene = RadiusSidebarSceneBuilder.build(state: state, style: .sidebarBrowser)
    XCTAssertEqual(scene.pinnedRows.count, 1)
    XCTAssertGreaterThan(scene.projectsHeaderTop, 92)
    XCTAssertLessThanOrEqual(scene.pinnedRows[0].frame.maxY, scene.projectsHeaderTop)
  }
}
