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
        chatActionVisible: true,
        bookmarkActionVisible: true,
        siteMenuVisible: true
      )
    )

    XCTAssertEqual(
      layout.omniboxSurfaceFrame,
      CGRect(x: 396, y: 9, width: 589, height: 31)
    )
    XCTAssertEqual(
      layout.omniboxActivationFrame,
      CGRect(x: 396, y: 9, width: 477, height: 31)
    )
    XCTAssertEqual(
      layout.splitControlFrame,
      CGRect(x: 929, y: 12.5, width: 24, height: 24)
    )
    XCTAssertEqual(
      layout.bookmarkControlFrame,
      CGRect(x: 903, y: 12.5, width: 24, height: 24)
    )
    XCTAssertEqual(
      layout.siteControlFrame,
      CGRect(x: 955, y: 12.5, width: 24, height: 24)
    )
    XCTAssertEqual(
      layout.extensionToolbarFrame,
      CGRect(x: 991, y: 10.5, width: 60, height: 28)
    )
    XCTAssertEqual(
      layout.terminalControlFrame,
      CGRect(x: 1_057, y: 10.5, width: 28, height: 28)
    )
    XCTAssertEqual(
      layout.diffControlFrame,
      CGRect(x: 1_091, y: 10.5, width: 28, height: 28)
    )
    XCTAssertEqual(
      layout.chatControlFrame,
      CGRect(x: 1_125, y: 10.5, width: 69, height: 28)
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
        chatActionVisible: true,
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

  func testOneExtensionAndChatMatchTheRuntimePixelContract() {
    let layout = RadiusNativeToolbarGeometryEngine.layout(
      addressBarFrame: CGRect(x: 232, y: 9, width: 1_036, height: 31),
      presentation: makePresentation(
        extensionToolbarVisible: true,
        extensionActionCount: 1,
        chatActionVisible: true,
        siteMenuVisible: true
      )
    )

    XCTAssertEqual(
      layout.omniboxSurfaceFrame,
      CGRect(x: 368, y: 9, width: 791, height: 31)
    )
    XCTAssertEqual(
      layout.omniboxActivationFrame,
      CGRect(x: 368, y: 9, width: 679, height: 31)
    )
    XCTAssertEqual(
      layout.chatControlFrame,
      CGRect(x: 1_199, y: 10.5, width: 69, height: 28)
    )
    XCTAssertEqual(
      layout.extensionToolbarFrame,
      CGRect(x: 1_165, y: 10.5, width: 28, height: 28)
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
    XCTAssertNil(layout.chatControlFrame)
    XCTAssertNil(layout.extensionToolbarFrame)
    XCTAssertNil(layout.terminalControlFrame)
    XCTAssertNil(layout.diffControlFrame)
    XCTAssertNil(layout.bookmarkControlFrame)
    XCTAssertNil(layout.closeSplitControlFrame)
  }

  func testFocusedSplitCloseControlOwnsTheRightmostToolbarSlot() {
    let layout = RadiusNativeToolbarGeometryEngine.layout(
      addressBarFrame: CGRect(x: 327, y: 13, width: 274, height: 31),
      presentation: makePresentation(chatActionVisible: true),
      includesSidebarToggle: false,
      closeSplitVisible: true
    )

    XCTAssertEqual(
      layout.closeSplitControlFrame,
      CGRect(x: 573, y: 14.5, width: 28, height: 28)
    )
    XCTAssertEqual(layout.chatControlFrame?.maxX, 567)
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
        chatActionOccupied: true,
        closeSplitVisible: true
      )
    )

    XCTAssertEqual(
      layout.omniboxSurfaceFrame,
      CGRect(x: 429, y: 13, width: 255, height: 31)
    )
    XCTAssertEqual(
      layout.omniboxActivationFrame,
      CGRect(x: 429, y: 13, width: 143, height: 31)
    )
    XCTAssertNil(layout.closeSplitControlFrame)
    XCTAssertNil(layout.chatControlFrame)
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
    XCTAssertNil(layout.chatControlFrame)
    XCTAssertNil(layout.extensionToolbarFrame)
    XCTAssertNil(layout.terminalControlFrame)
    XCTAssertNil(layout.diffControlFrame)
  }

  func testChatControlHidesWhenTheToolbarCannotFitPastNativeNavigation() {
    let layout = RadiusNativeToolbarGeometryEngine.layout(
      addressBarFrame: CGRect(x: 12, y: 9, width: 160, height: 31),
      presentation: makePresentation(chatActionVisible: true)
    )

    XCTAssertNil(layout.chatControlFrame)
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
    chatActionVisible: Bool = false,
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
      chatActionVisible: chatActionVisible,
      bookmarkActionVisible: bookmarkActionVisible,
      bookmarkActionEnabled: bookmarkActionVisible,
      siteMenuVisible: siteMenuVisible
    )
  }
}
