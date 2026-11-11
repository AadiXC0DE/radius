import AppKit
import XCTest
@testable import RadiusNativeTabs

final class RadiusNativePageZoomIndicatorTimelineTests: XCTestCase {
  func testAcceptsFreshEventsOnceAndRejectsStaleEvents() {
    var timeline = RadiusNativePageZoomIndicatorTimeline()
    let fresh = RadiusNativeAddressBarPresentation(
      tabId: 4,
      url: "https://example.com",
      zoomPercent: 125,
      zoomSequence: 7,
      zoomCommand: .in,
      zoomOccurredAtMs: 1_000
    )

    XCTAssertEqual(
      timeline.consume(fresh, nowMilliseconds: 1_250),
      RadiusNativePageZoomIndicatorPresentation(
        command: .in,
        percent: 125,
        remainingMilliseconds: 400,
        sequence: 7
      )
    )
    XCTAssertNil(timeline.consume(fresh, nowMilliseconds: 1_260))

    let stale = RadiusNativeAddressBarPresentation(
      tabId: 4,
      url: "https://example.com",
      zoomPercent: 150,
      zoomSequence: 8,
      zoomCommand: .in,
      zoomOccurredAtMs: 1_000
    )
    XCTAssertNil(timeline.consume(stale, nowMilliseconds: 1_651))
    XCTAssertNil(timeline.consume(stale, nowMilliseconds: 1_652))
  }
}

@MainActor
final class RadiusNativeOmniboxChromeTests: XCTestCase {
  func testWindowOwnedPickerRequiresAnEmptyWindowAndCurrentRevision() {
    let request = RadiusNativeOmniboxShowRequest(promptId: "empty", sourceNativeLayoutRevision: 19, anchorRect: .init(x: 0, y: 0, width: 600, height: 40), initialValue: "")
    XCTAssertTrue(RadiusNativeOmniboxTargetGate.accepts(request: request,
      activeTabId: nil, activeCellId: nil, nativeLayoutRevision: 19, emptyWindow: true))
    XCTAssertFalse(RadiusNativeOmniboxTargetGate.accepts(request: request,
      activeTabId: nil, activeCellId: nil, nativeLayoutRevision: 20, emptyWindow: true))
    XCTAssertFalse(RadiusNativeOmniboxTargetGate.accepts(request: request,
      activeTabId: 7, activeCellId: nil, nativeLayoutRevision: 19, emptyWindow: true))
    XCTAssertFalse(RadiusNativeOmniboxTargetGate.accepts(request: request,
      activeTabId: nil, activeCellId: nil, nativeLayoutRevision: 19, emptyWindow: false))
  }
  func testNativePromptMustMatchTheCurrentPaneAndLayoutRevision() {
    let request = RadiusNativeOmniboxShowRequest(
      promptId: "prompt",
      targetTabId: 7,
      targetCellId: "cell-7",
      sourceNativeLayoutRevision: 19,
      anchorRect: .init(x: 100, y: 8, width: 600, height: 456),
      initialValue: "https://radius.test"
    )

    XCTAssertTrue(
      RadiusNativeOmniboxTargetGate.accepts(
        request: request,
        activeTabId: 7,
        activeCellId: "cell-7",
        nativeLayoutRevision: 19
      )
    )
    XCTAssertFalse(
      RadiusNativeOmniboxTargetGate.accepts(
        request: request,
        activeTabId: 8,
        activeCellId: "cell-7",
        nativeLayoutRevision: 19
      )
    )
    XCTAssertFalse(
      RadiusNativeOmniboxTargetGate.accepts(
        request: request,
        activeTabId: 7,
        activeCellId: "cell-8",
        nativeLayoutRevision: 19
      )
    )
    XCTAssertFalse(
      RadiusNativeOmniboxTargetGate.accepts(
        request: request,
        activeTabId: 7,
        activeCellId: "cell-7",
        nativeLayoutRevision: 20
      )
    )
  }

  func testActivationFrameLeavesRendererTrailingActionsInteractive() {
    XCTAssertEqual(
      RadiusNativeOmniboxChromeGeometry.activationFrame(
        from: CGRect(x: 368, y: 9, width: 700, height: 31)
      ),
      CGRect(x: 368, y: 9, width: 588, height: 31)
    )
  }

  func testEditorPresentationUsesNativeGeometryAppearanceAndAccent() {
    let request = RadiusNativeOmniboxShowRequest(
      promptId: "prompt",
      targetTabId: 7,
      targetCellId: "cell-7",
      sourceNativeLayoutRevision: 19,
      anchorRect: .init(x: 900, y: 500, width: 320, height: 120),
      initialValue: "https://radius.test",
      selectInitialText: false,
      initialSelectionStart: 4,
      placeholder: "Search Radius",
      accentColor: "#renderer",
      appearance: "light",
      scope: .init(keyword: "tabs", label: "Tabs", placeholder: "Search tabs"),
      suggestions: [.init(id: "one", title: "One")]
    )

    let nativeRequest = RadiusNativeOmniboxChromeGeometry.nativePresentationRequest(
      from: request,
      omniboxSurfaceFrame: CGRect(x: 396, y: 9, width: 589, height: 31),
      accentColor: "#7c5cff",
      dark: true
    )

    XCTAssertEqual(
      nativeRequest.anchorRect,
      .init(x: 364, y: 0, width: 621, height: 456)
    )
    XCTAssertEqual(nativeRequest.accentColor, "#7c5cff")
    XCTAssertEqual(nativeRequest.appearance, "dark")
    XCTAssertEqual(nativeRequest.promptId, request.promptId)
    XCTAssertEqual(nativeRequest.targetTabId, 7)
    XCTAssertEqual(nativeRequest.targetCellId, "cell-7")
    XCTAssertEqual(nativeRequest.sourceNativeLayoutRevision, 19)
    XCTAssertEqual(nativeRequest.initialValue, request.initialValue)
    XCTAssertEqual(nativeRequest.selectInitialText, false)
    XCTAssertEqual(nativeRequest.initialSelectionStart, 4)
    XCTAssertEqual(nativeRequest.scope, request.scope)
    XCTAssertEqual(nativeRequest.suggestions, request.suggestions)
  }

  func testPwaActionAddsTwentyFourPointsToTheActivationReserve() {
    XCTAssertEqual(
      RadiusNativeOmniboxChromeGeometry.activationFrame(
        from: CGRect(x: 368, y: 9, width: 700, height: 31),
        trailingActionReserve: 136
      ),
      CGRect(x: 368, y: 9, width: 564, height: 31)
    )
  }

  func testActivationViewPublishesNativeTextFieldAccessibility() {
    let view = RadiusNativeOmniboxActivationView(frame: CGRect(x: 148, y: 9, width: 620, height: 31))
    view.update(
      presentation: RadiusNativeAddressBarPresentation(
        tabId: 7,
        url: "https://example.com/path"
      ),
      activeTab: RadiusNativeTab(
        tabId: 7,
        title: "Radius",
        url: "https://example.com/path",
        active: true
      ),
      dark: false
    )

    XCTAssertEqual(view.accessibilityRole(), .textField)
    XCTAssertEqual(view.accessibilityLabel(), "Address and search")
    XCTAssertEqual(view.debugAccessibilityIdentifier, "radius.toolbar.address")
    XCTAssertEqual(view.accessibilityValue() as? String, "https://example.com/path")
    XCTAssertEqual(view.debugDisplayString, "example.com")

    view.update(
      presentation: RadiusNativeAddressBarPresentation(
        tabId: 7,
        url: "https://example.com/path"
      ),
      activeTab: RadiusNativeTab(
        tabId: 7,
        title: "Radius",
        url: "https://example.com/path",
        active: false
      ),
      dark: false,
      accessibilityScope: "cell-7"
    )
    XCTAssertEqual(view.debugAccessibilityIdentifier, "radius.toolbar.address.cell-7")
  }

  func testBlankTabExposesSearchPlaceholderAndActivatesOnce() {
    let view = RadiusNativeOmniboxActivationView()
    var activations = 0
    view.onActivate = { activations += 1 }
    view.update(
      presentation: RadiusNativeAddressBarPresentation(tabId: 8, url: "about:blank"),
      activeTab: RadiusNativeTab(tabId: 8, title: "New Tab", url: "about:blank"),
      dark: false
    )

    XCTAssertEqual(view.accessibilityValue() as? String, "Search or enter URL")
    XCTAssertEqual(view.debugDisplayString, "Search or enter URL")
    view.debugPerformActivate()
    XCTAssertEqual(activations, 1)
  }

  func testTerminalFolderUsesChatBreadcrumbStylingEvenOnHover() {
    let url = "radius://terminal/?scopeId=scope&conversationId=terminal&terminalInstanceId=one"
    let tab = RadiusNativeTab(tabId: 9, title: "vim README.md", url: url, active: true)
    let presentation = RadiusNativeAddressBarPresentation(
      tabId: 9,
      url: url,
      displayTitle: "Terminal",
      displaySubtitle: "untitled folder"
    )
    for hovered in [false, true] {
      let content = RadiusNativeOmniboxRestingContent.resolve(
        presentation: presentation, activeTab: tab, hovered: hovered
      )
      XCTAssertEqual(content.displayString, "Terminal / untitled folder")
      XCTAssertEqual(content.runs.map(\.tone), [.primary, .disabled, .muted])
      XCTAssertEqual(content.accessibilityValue, url)
    }
    let view = RadiusNativeOmniboxActivationView(
      frame: CGRect(x: 0, y: 0, width: 280, height: 31)
    )
    for dark in [false, true] {
      view.update(presentation: presentation, activeTab: tab, dark: dark)
      XCTAssertEqual(view.debugDisplayString, "Terminal / untitled folder")
      XCTAssertEqual(view.accessibilityValue() as? String, url)
    }
  }

  func testRestingPresentationMatchesTitleFriendlyPathHoverAndSearchAxioms() {
    let titled = RadiusNativeOmniboxRestingContent.resolve(
      presentation: RadiusNativeAddressBarPresentation(
        tabId: 1,
        url: "radius://chat/123",
        displayTitle: "Native Radius",
        displaySubtitle: "Inspector"
      ),
      activeTab: RadiusNativeTab(tabId: 1, title: "Native Radius"),
      hovered: false
    )
    XCTAssertEqual(titled.displayString, "Native Radius / Inspector")
    XCTAssertEqual(titled.runs.map(\.tone), [.primary, .disabled, .muted])

    let friendly = RadiusNativeAddressBarPresentation(
      tabId: 2,
      url: "https://www.example.com/projects/one?q=radius",
      displayPathLabel: "Project One"
    )
    XCTAssertEqual(
      RadiusNativeOmniboxRestingContent.resolve(
        presentation: friendly,
        activeTab: RadiusNativeTab(tabId: 2, title: "Project One"),
        hovered: false
      ).displayString,
      "example.com / Project One"
    )
    XCTAssertEqual(
      RadiusNativeOmniboxRestingContent.resolve(
        presentation: friendly,
        activeTab: RadiusNativeTab(tabId: 2, title: "Project One"),
        hovered: true
      ).displayString,
      "example.com/projects/one?q=radius"
    )

    let search = RadiusNativeOmniboxRestingContent.resolve(
      presentation: RadiusNativeAddressBarPresentation(
        tabId: 3,
        url: "https://www.google.com/search?q=swift+appkit"
      ),
      activeTab: RadiusNativeTab(tabId: 3, title: "swift appkit"),
      hovered: false
    )
    XCTAssertEqual(search.displayString, "Google / swift appkit")
  }

  func testLocalAddressLoadingAndZoomPresentationStayNative() {
    let local = RadiusNativeOmniboxRestingContent.resolve(
      presentation: RadiusNativeAddressBarPresentation(
        tabId: 4,
        url: "http://localhost:3090/admin",
        loading: true,
        loadProgress: 0.4
      ),
      activeTab: RadiusNativeTab(tabId: 4, title: "Admin"),
      hovered: false
    )
    XCTAssertEqual(local.displayString, "http://localhost:3090/admin")
    XCTAssertEqual(
      local.loadingFraction ?? -1,
      CGFloat(0.4),
      accuracy: CGFloat(0.0001)
    )

    let zoom = RadiusNativeOmniboxRestingContent.resolve(
      presentation: RadiusNativeAddressBarPresentation(
        tabId: 4,
        url: "http://localhost:3090/admin",
        zoomPercent: 125
      ),
      activeTab: RadiusNativeTab(tabId: 4, title: "Admin"),
      hovered: false
    )
    XCTAssertEqual(zoom.displayString, "125%")
    XCTAssertEqual(zoom.zoomPercent, 125)
  }

  func testStalePresentationFallsBackToTheAuthoritativeActiveTab() {
    let content = RadiusNativeOmniboxRestingContent.resolve(
      presentation: RadiusNativeAddressBarPresentation(
        tabId: 8,
        url: "https://stale.example/path",
        displayTitle: "Stale"
      ),
      activeTab: RadiusNativeTab(
        tabId: 9,
        title: "Current",
        url: "https://www.current.example/current"
      ),
      hovered: false
    )

    XCTAssertEqual(content.displayString, "current.example")
    XCTAssertEqual(content.accessibilityValue, "https://www.current.example/current")
  }
}
