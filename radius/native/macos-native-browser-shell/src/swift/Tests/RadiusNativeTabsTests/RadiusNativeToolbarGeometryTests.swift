import CoreGraphics
import XCTest

@testable import RadiusNativeTabs

final class RadiusNativeToolbarGeometryTests: XCTestCase {
  func testAppKitOwnsToolbarPlacementFromSemanticTrailingControls() {
    let layout = RadiusNativeToolbarGeometryEngine.layout(
      addressBarFrame: CGRect(x: 260, y: 9, width: 934, height: 31),
      presentation: makePresentation(
        extensionToolbarVisible: true,
        extensionActionCount: 2,
        terminalActionVisible: true,
        diffActionVisible: true,

        bookmarkActionVisible: true,
        siteMenuVisible: true
      )
    )

    XCTAssertEqual(
      layout.omniboxSurfaceFrame,
      CGRect(x: 396, y: 9, width: 664, height: 31)
    )
    XCTAssertEqual(
      layout.omniboxActivationFrame,
      CGRect(x: 396, y: 9, width: 552, height: 31)
    )
    XCTAssertEqual(
      layout.splitControlFrame,
      CGRect(x: 1004, y: 12.5, width: 24, height: 24)
    )
    XCTAssertEqual(
      layout.bookmarkControlFrame,
      CGRect(x: 978, y: 12.5, width: 24, height: 24)
    )
    XCTAssertEqual(
      layout.siteControlFrame,
      CGRect(x: 1030, y: 12.5, width: 24, height: 24)
    )
    XCTAssertEqual(
      layout.extensionToolbarFrame,
      CGRect(x: 1066, y: 10.5, width: 60, height: 28)
    )
    XCTAssertEqual(
      layout.terminalControlFrame,
      CGRect(x: 1132, y: 10.5, width: 28, height: 28)
    )
    XCTAssertEqual(
      layout.diffControlFrame,
      CGRect(x: 1166, y: 10.5, width: 28, height: 28)
    )

    XCTAssertNil(layout.closeSplitControlFrame)
  }

  func testSemanticToolbarOccupancyCannotEscapeTheAppKitLane() {
    let layout = RadiusNativeToolbarGeometryEngine.layout(
      addressBarFrame: CGRect(x: 12, y: 9, width: 300, height: 31),
      presentation: makePresentation(
        extensionToolbarVisible: true,
        extensionActionCount: 20,
        terminalActionVisible: true,
        diffActionVisible: true,

        siteMenuVisible: true
      )
    )

    XCTAssertEqual(
      layout.omniboxSurfaceFrame,
      CGRect(x: 148, y: 9, width: 0, height: 31)
    )
    XCTAssertNil(layout.splitControlFrame)
    XCTAssertNil(layout.bookmarkControlFrame)
    XCTAssertNil(layout.siteControlFrame)
  }

  func testOneExtensionUsesSpaceFreedByTheRemovedChatControl() {
    let layout = RadiusNativeToolbarGeometryEngine.layout(
      addressBarFrame: CGRect(x: 232, y: 9, width: 1_036, height: 31),
      presentation: makePresentation(
        extensionToolbarVisible: true,
        extensionActionCount: 1,

        siteMenuVisible: true
      )
    )

    XCTAssertEqual(
      layout.omniboxSurfaceFrame,
      CGRect(x: 368, y: 9, width: 866, height: 31)
    )
    XCTAssertEqual(
      layout.omniboxActivationFrame,
      CGRect(x: 368, y: 9, width: 754, height: 31)
    )

    XCTAssertEqual(
      layout.extensionToolbarFrame,
      CGRect(x: 1240, y: 10.5, width: 28, height: 28)
    )
  }

  func testEmptyTrailingToolbarKeepsNativeGeometryDeterministic() {
    let layout = RadiusNativeToolbarGeometryEngine.layout(
      addressBarFrame: CGRect(x: 12, y: 9, width: 600, height: 31),
      presentation: makePresentation(siteMenuVisible: true)
    )

    XCTAssertEqual(
      layout.omniboxSurfaceFrame,
      CGRect(x: 148, y: 9, width: 458, height: 31)
    )
    XCTAssertEqual(
      layout.omniboxActivationFrame,
      CGRect(x: 148, y: 9, width: 346, height: 31)
    )
    XCTAssertEqual(
      layout.splitControlFrame,
      CGRect(x: 550, y: 12.5, width: 24, height: 24)
    )
    XCTAssertEqual(
      layout.siteControlFrame,
      CGRect(x: 576, y: 12.5, width: 24, height: 24)
    )

    XCTAssertNil(layout.extensionToolbarFrame)
    XCTAssertNil(layout.terminalControlFrame)
    XCTAssertNil(layout.diffControlFrame)
    XCTAssertNil(layout.bookmarkControlFrame)
    XCTAssertNil(layout.closeSplitControlFrame)
  }

  func testFocusedSplitCloseControlOwnsTheRightmostToolbarSlot() {
    let layout = RadiusNativeToolbarGeometryEngine.layout(
      addressBarFrame: CGRect(x: 327, y: 13, width: 274, height: 31),
      presentation: makePresentation(),
      includesSidebarToggle: false,
      closeSplitVisible: true
    )

    XCTAssertEqual(
      layout.closeSplitControlFrame,
      CGRect(x: 573, y: 14.5, width: 28, height: 28)
    )

  }

  func testInactivePaneAddressStopsBeforeRendererOwnedTrailingChrome() {
    let layout = RadiusNativeToolbarGeometryEngine.layout(
      addressBarFrame: CGRect(x: 327, y: 13, width: 600, height: 31),
      presentation: makePresentation(),
      includesSidebarToggle: false,
      trailingOccupancy: RadiusNativeToolbarTrailingOccupancy(
        extensionActionCount: 2,
        terminalActionVisible: true,
        diffActionVisible: true,

        closeSplitVisible: true
      )
    )

    XCTAssertEqual(
      layout.omniboxSurfaceFrame,
      CGRect(x: 429, y: 13, width: 330, height: 31)
    )
    XCTAssertEqual(
      layout.omniboxActivationFrame,
      CGRect(x: 429, y: 13, width: 218, height: 31)
    )
    XCTAssertNil(layout.closeSplitControlFrame)

    XCTAssertNil(layout.extensionToolbarFrame)
    XCTAssertNil(layout.terminalControlFrame)
    XCTAssertNil(layout.diffControlFrame)
  }

  func testUnavailableAddressBarProducesNoNativeToolbarFrames() {
    let layout = RadiusNativeToolbarGeometryEngine.layout(
      addressBarFrame: nil,
      presentation: makePresentation()
    )

    XCTAssertNil(layout.omniboxSurfaceFrame)
    XCTAssertNil(layout.omniboxActivationFrame)
    XCTAssertNil(layout.splitControlFrame)
    XCTAssertNil(layout.siteControlFrame)

    XCTAssertNil(layout.extensionToolbarFrame)
    XCTAssertNil(layout.terminalControlFrame)
    XCTAssertNil(layout.diffControlFrame)
  }



  func testBookmarkControlOccupiesTheSlotImmediatelyLeftOfSplitAndSite() {
    let layout = RadiusNativeToolbarGeometryEngine.layout(
      addressBarFrame: CGRect(x: 260, y: 9, width: 934, height: 31),
      presentation: makePresentation(
        bookmarkActionVisible: true,
        siteMenuVisible: true
      )
    )

    XCTAssertEqual(
      layout.bookmarkControlFrame,
      CGRect(x: 1_106, y: 12.5, width: 24, height: 24)
    )
    XCTAssertEqual(
      layout.splitControlFrame,
      CGRect(x: 1_132, y: 12.5, width: 24, height: 24)
    )
    XCTAssertEqual(
      layout.siteControlFrame,
      CGRect(x: 1_158, y: 12.5, width: 24, height: 24)
    )
  }

  func testPwaControlOccupiesTheSlotImmediatelyLeftOfBookmark() {
    let layout = RadiusNativeToolbarGeometryEngine.layout(
      addressBarFrame: CGRect(x: 260, y: 9, width: 934, height: 31),
      presentation: makePresentation(
        pwaInstallActionVisible: true,
        bookmarkActionVisible: true,
        siteMenuVisible: true
      )
    )

    XCTAssertEqual(
      layout.omniboxActivationFrame,
      CGRect(x: 396, y: 9, width: 656, height: 31)
    )
    XCTAssertEqual(
      layout.pwaControlFrame,
      CGRect(x: 1_080, y: 12.5, width: 24, height: 24)
    )
    XCTAssertEqual(
      layout.bookmarkControlFrame,
      CGRect(x: 1_106, y: 12.5, width: 24, height: 24)
    )
  }

  private func makePresentation(
    extensionToolbarVisible: Bool = false,
    extensionActionCount: Int = 0,
    terminalActionVisible: Bool = false,
    diffActionVisible: Bool = false,
    pwaInstallActionVisible: Bool = false,

    bookmarkActionVisible: Bool = false,
    siteMenuVisible: Bool = false
  ) -> RadiusNativeSinglePaneLayout {
    RadiusNativeSinglePaneLayout(
      enabled: true,
      targetWebContentsId: 11,
      extensionToolbarVisible: extensionToolbarVisible,
      extensionActions: (0..<extensionActionCount).map { index in
        RadiusNativeExtensionAction(
          extensionId: "extension-\(index)",
          extensionName: "Extension \(index)",
          toolbarOrder: index
        )
      },
      terminalActionVisible: terminalActionVisible,
      diffActionVisible: diffActionVisible,
      pwaInstallActionVisible: pwaInstallActionVisible,

      bookmarkActionVisible: bookmarkActionVisible,
      bookmarkActionEnabled: bookmarkActionVisible,
      siteMenuVisible: siteMenuVisible
    )
  }
}
