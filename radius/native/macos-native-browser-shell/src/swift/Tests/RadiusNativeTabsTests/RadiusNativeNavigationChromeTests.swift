import CoreGraphics
import XCTest

@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeNavigationChromeTests: XCTestCase {
  func testExpandedSidebarPlacesNativeControlsOverTheReservedReactSpacer() {
    XCTAssertEqual(
      RadiusNativeNavigationChromeGeometry.frame(
        sidebarWidth: 220,
        sidebarCollapsed: false
      ),
      CGRect(x: 232, y: 10.5, width: 130, height: 28)
    )
  }

  func testCollapsedSidebarMovesNativeControlsToTheWindowLeadingEdge() {
    XCTAssertEqual(
      RadiusNativeNavigationChromeGeometry.frame(
        sidebarWidth: 220,
        sidebarCollapsed: true
      ),
      CGRect(x: 12, y: 10.5, width: 130, height: 28)
    )
  }

  func testFocusedNonLeadingSplitPaneUsesOnlyTheThreePageActions() {
    let panes = [
      RadiusNativeSplitPaneGeometry(
        cellId: "left",
        tabId: 11,
        frame: CGRect(x: 10, y: 10, width: 300, height: 400),
        focused: false
      ),
      RadiusNativeSplitPaneGeometry(
        cellId: "right",
        tabId: 12,
        frame: CGRect(x: 318, y: 10, width: 300, height: 400),
        focused: true
      ),
    ]
    let placement = RadiusNativeNavigationChromePlacement.resolve(
      contentFullscreen: false,
      activeSlotTabIds: [11, 12],
      activeTabId: 12,
      singlePaneFrame: nil,
      focusedSplitPaneToolbarContext: RadiusNativeFocusedSplitPaneToolbarResolver.resolve(
        presentation: focusedSplitPresentation(cellId: "right", tabId: 12),
        panes: panes,
        activeTabId: 12,
        contentFullscreen: false
      )
    )

    XCTAssertEqual(placement?.tabId, 12)
    XCTAssertEqual(placement?.showsSidebarToggle, false)
    XCTAssertEqual(placement?.frame, CGRect(x: 325, y: 15.5, width: 96, height: 28))
  }

  func testFocusedLeadingSplitPaneRetainsTheSidebarToggle() {
    let panes = [
      RadiusNativeSplitPaneGeometry(
        cellId: "left",
        tabId: 11,
        frame: CGRect(x: 10, y: 10, width: 300, height: 400),
        focused: true
      ),
      RadiusNativeSplitPaneGeometry(
        cellId: "right",
        tabId: 12,
        frame: CGRect(x: 318, y: 10, width: 300, height: 400),
        focused: false
      ),
    ]
    let placement = RadiusNativeNavigationChromePlacement.resolve(
      contentFullscreen: false,
      activeSlotTabIds: [11, 12],
      activeTabId: 11,
      singlePaneFrame: nil,
      focusedSplitPaneToolbarContext: RadiusNativeFocusedSplitPaneToolbarResolver.resolve(
        presentation: focusedSplitPresentation(cellId: "left", tabId: 11),
        panes: panes,
        activeTabId: 11,
        contentFullscreen: false
      )
    )

    XCTAssertEqual(placement?.tabId, 11)
    XCTAssertEqual(placement?.showsSidebarToggle, true)
    XCTAssertEqual(placement?.frame, CGRect(x: 17, y: 15.5, width: 130, height: 28))
  }

  func testSplitPaneControlsOmitTheSidebarButtonWithoutLeavingALeadingGap() {
    let controls = RadiusNativeNavigationControlsView(
      frame: CGRect(x: 0, y: 0, width: 96, height: 28)
    )
    controls.update(
      activeTab: RadiusNativeTab(tabId: 12, title: "Focused pane"),
      sidebarCollapsed: false,
      dark: false,
      showsSidebarToggle: false
    )
    controls.layoutSubtreeIfNeeded()

    XCTAssertTrue(controls.debugSidebarHidden)
    XCTAssertEqual(controls.debugBackFrame, CGRect(x: 0, y: 0, width: 28, height: 28))
    XCTAssertEqual(controls.debugBackAccessibilityIdentifier, "radius.toolbar.navigate-back")
  }

  func testControllerBuildsTitleHeadersWithExactPaneSplitAndCloseActions() throws {
    _ = NSApplication.shared
    let window = NSWindow(
      contentRect: CGRect(x: 0, y: 0, width: 1_200, height: 700),
      styleMask: [.borderless],
      backing: .buffered,
      defer: false
    )
    let sourceView = NSView(frame: window.contentView?.bounds ?? .zero)
    window.contentView?.addSubview(sourceView)
    var intents: [[String: Any]] = []
    let state = RadiusNativeBrowserShellState(
      nativeLayoutRevision: 4,
      shellId: "plural-navigation-controller",
      activeTabId: 12,
      splitPaneToolbars: [
        focusedSplitPresentation(cellId: "left", tabId: 11),
        focusedSplitPresentation(
          cellId: "right",
          tabId: 12,
          chatActionVisible: true,
          chatActionEnabled: true
        ),
      ],
      nativeSplitControlEnabled: true,
      tabs: [
        RadiusNativeTab(tabId: 11, title: "Left", canGoBack: true),
        RadiusNativeTab(tabId: 12, title: "Right", active: true, canGoForward: true),
      ],
      splitLayout: RadiusNativeTabLayout(
        slots: [
          RadiusNativeTabSlot(
            id: "slot-1",
            root: .split(
              id: "split-1",
              axis: .horizontal,
              children: [
                .leaf(id: "left", tabId: 11),
                .leaf(id: "right", tabId: 12),
              ],
              sizes: [0.5, 0.5]
            )
          )
        ],
        activeSlotId: "slot-1",
        focusedCellId: "right"
      )
    )
    let controller = RadiusNativeBrowserShellController(
      sourceView: sourceView,
      state: state,
      intentHandler: { intents.append($0) }
    )

    XCTAssertTrue(controller.attach())
    window.contentView?.layoutSubtreeIfNeeded()
    defer { controller.detach() }
    XCTAssertEqual(controller.debugSplitTitleHeaderCount, 2)
    XCTAssertEqual(controller.debugSplitPaneNavigationViewCount, 0)
    XCTAssertEqual(controller.debugSplitPaneOmniboxActivationViewCount, 0)
    XCTAssertEqual(controller.debugSplitPaneSplitControlViewCount, 0)
    XCTAssertEqual(controller.debugSplitPaneCloseSplitControlViewCount, 0)
    XCTAssertEqual(controller.debugSplitPaneSiteControlViewCount, 0)
    XCTAssertFalse(controller.debugSiteControlIsHidden, "Page settings stay in the sidebar")
    let left = try XCTUnwrap(controller.debugSplitTitleHeader(tabId: 11))
    let right = try XCTUnwrap(controller.debugSplitTitleHeader(tabId: 12))
    XCTAssertEqual(left.titleLabel.stringValue, "Left")
    XCTAssertEqual(right.titleLabel.stringValue, "Right")
    XCTAssertEqual(left.sidewaysButton.accessibilityIdentifier(), "radius.split-header.sideways.left")
    XCTAssertEqual(left.downButton.accessibilityLabel(), "Split Down")
    XCTAssertEqual(left.closeButton.accessibilityLabel(), "Close Split")
    XCTAssertTrue(left.perform(.sideways))
    XCTAssertEqual(intents.last?["action"] as? String, "split-menu-command")
    XCTAssertEqual(intents.last?["command"] as? String, "add-right-split")
    XCTAssertEqual(intents.last?["tabId"] as? Int, 11)
    XCTAssertEqual(intents.last?["cellId"] as? String, "left")
    XCTAssertEqual(intents.last?["sourceNativeLayoutRevision"] as? Int, 4)
    let afterFirst = intents.count
    _ = left.perform(.sideways)
    XCTAssertEqual(intents.count, afterFirst, "A pending split cannot be repeated")
    XCTAssertTrue(right.perform(.down))
    XCTAssertEqual(intents.last?["command"] as? String, "add-down-split")
    XCTAssertEqual(intents.last?["tabId"] as? Int, 12)
    XCTAssertEqual(intents.last?["cellId"] as? String, "right")
    XCTAssertTrue(left.perform(.close))
    XCTAssertEqual(intents.last?["action"] as? String, "close-split-cell")
    XCTAssertEqual(intents.last?["tabId"] as? Int, 11)
    XCTAssertEqual(intents.last?["cellId"] as? String, "left")
    XCTAssertFalse(intents.contains { $0["action"] as? String == "focus-split-cell" },
      "Splitting or closing an inactive header never first redirects focus")
    XCTAssertEqual(Set(intents.compactMap { $0["commandId"] as? String }).count, intents.count,
      "Each button activation must have its own command identity")
    let focusEvent = try XCTUnwrap(NSEvent.mouseEvent(with: .leftMouseDown, location: .zero,
      modifierFlags: [], timestamp: 1, windowNumber: window.windowNumber,
      context: nil, eventNumber: 1, clickCount: 1, pressure: 1))
    left.mouseDown(with: focusEvent)
    XCTAssertEqual(intents.last?["action"] as? String, "focus-split-cell")
    XCTAssertEqual(intents.last?["tabId"] as? Int, 11)
    XCTAssertFalse(intents.contains { $0["action"] as? String == "focus-address" })
    XCTAssertEqual(controller.debugSidebarPageActionPresentation?.extensionActions.first?.extensionId, "extension-a")
    XCTAssertEqual(controller.debugSidebarPageActionPresentation?.bookmarkActionVisible, true)
    XCTAssertEqual(controller.debugSidebarPageActionPresentation?.pwaInstallActionVisible, true)
    XCTAssertTrue(controller.showOmnibox(
      request: RadiusNativeOmniboxShowRequest(
        promptId: "focused-editor", targetTabId: 12, targetCellId: "right",
        sourceNativeLayoutRevision: 4, anchorRect: .init(x: 0, y: 0, width: 1, height: 1),
        initialValue: ""),
      inputHandler: { _ in }, resolveHandler: { _ in }))
    XCTAssertFalse(left.isHidden)
    XCTAssertFalse(right.isHidden)
    XCTAssertTrue(controller.hideOmnibox(promptId: "focused-editor"))
    controller.update(state: RadiusNativeBrowserShellState(
      revision: state.revision + 1, nativeRevision: state.nativeRevision + 1,
      nativeLayoutRevision: 5, shellId: state.shellId, activeTabId: 11,
      tabs: [RadiusNativeTab(tabId: 11, title: "Only tab", active: true)]), animated: false)
    XCTAssertEqual(controller.debugSplitTitleHeaderCount, 0)
    XCTAssertNil(left.window)
    let count = intents.count
    XCTAssertFalse(left.perform(.close))
    XCTAssertEqual(intents.count, count, "Removed/replaced panes cannot dispatch")
    XCTAssertFalse(window.isVisible)
  }

  func testSplitChatActionMovesOutOfThePageToolbar() throws {
    _ = NSApplication.shared
    let window = NSWindow(
      contentRect: CGRect(x: 0, y: 0, width: 1_200, height: 700),
      styleMask: [.borderless],
      backing: .buffered,
      defer: false
    )
    let sourceView = NSView(frame: window.contentView?.bounds ?? .zero)
    window.contentView?.addSubview(sourceView)
    var intents: [[String: Any]] = []
    let state = RadiusNativeBrowserShellState(
      nativeLayoutRevision: 5,
      shellId: "inactive-last-pane-chat-controller",
      activeTabId: 11,
      splitPaneToolbars: [
        focusedSplitPresentation(
          cellId: "left",
          tabId: 11,
          chatActionVisible: true,
          chatActionEnabled: true
        ),
        focusedSplitPresentation(
          cellId: "right",
          tabId: 12,
          chatActionVisible: true,
          chatActionEnabled: true
        ),
      ],
      tabs: [
        RadiusNativeTab(tabId: 11, title: "Left", active: true),
        RadiusNativeTab(tabId: 12, title: "Right"),
      ],
      splitLayout: RadiusNativeTabLayout(
        slots: [
          RadiusNativeTabSlot(
            id: "slot-chat",
            root: .split(
              id: "split-chat",
              axis: .horizontal,
              children: [
                .leaf(id: "left", tabId: 11),
                .leaf(id: "right", tabId: 12),
              ],
              sizes: [0.5, 0.5]
            )
          )
        ],
        activeSlotId: "slot-chat",
        focusedCellId: "left"
      )
    )
    let controller = RadiusNativeBrowserShellController(
      sourceView: sourceView,
      state: state,
      intentHandler: { intents.append($0) }
    )

    XCTAssertTrue(controller.attach())
    window.contentView?.layoutSubtreeIfNeeded()
    XCTAssertEqual(controller.debugSplitPaneChatControlViewCount, 0)
    XCTAssertNil(controller.debugSplitPaneChatAccessibilityIdentifier(tabId: 11))
    XCTAssertNil(controller.debugSplitPaneChatAccessibilityIdentifier(tabId: 12))
    XCTAssertEqual(controller.debugSplitTitleHeaderCount, 2)
    // The renderer semantic inventory remains intact for the focused sidebar.
    XCTAssertEqual(controller.debugSidebarPageActionPresentation?.targetWebContentsId, 11)
    controller.detach()
  }

  func testControlsReflectActiveTabCapabilitiesAndLoadingState() {
    let controls = RadiusNativeNavigationControlsView()

    controls.update(
      activeTab: RadiusNativeTab(
        tabId: 7,
        title: "Radius",
        loading: true,
        canGoBack: true,
        canGoForward: false
      ),
      sidebarCollapsed: false,
      dark: false
    )

    XCTAssertTrue(controls.debugBackEnabled)
    XCTAssertFalse(controls.debugForwardEnabled)
    XCTAssertEqual(controls.debugReloadAccessibilityLabel, "Stop")

    controls.update(
      activeTab: RadiusNativeTab(
        tabId: 7,
        title: "Radius",
        loading: false,
        canGoBack: false,
        canGoForward: true
      ),
      sidebarCollapsed: true,
      dark: true
    )

    XCTAssertFalse(controls.debugBackEnabled)
    XCTAssertTrue(controls.debugForwardEnabled)
    XCTAssertEqual(controls.debugReloadAccessibilityLabel, "Reload")
  }

  func testEnabledControlsDispatchTheirSemanticCallbacks() {
    let controls = RadiusNativeNavigationControlsView()
    var calls: [String] = []
    controls.onToggleSidebar = { calls.append("toggle-sidebar") }
    controls.onNavigateBack = { calls.append("navigate-back") }
    controls.onNavigateForward = { calls.append("navigate-forward") }
    controls.onReload = { calls.append("reload") }
    controls.update(
      activeTab: RadiusNativeTab(
        tabId: 9,
        title: "Radius",
        canGoBack: true,
        canGoForward: true
      ),
      sidebarCollapsed: false,
      dark: false
    )

    controls.debugPerformToggleSidebar()
    controls.debugPerformNavigateBack()
    controls.debugPerformNavigateForward()
    controls.debugPerformReload()

    XCTAssertEqual(calls, ["toggle-sidebar", "navigate-back", "navigate-forward", "reload"])
  }

  func testSplitControlUsesOnlyAResolvedNativeToolbarFrame() {
    let candidateFrame = CGRect(x: 916, y: 12, width: 24, height: 24)
    XCTAssertEqual(
      RadiusNativeSplitControlPlacement.frame(
        enabled: true,
        activeSlotTabIds: [11],
        activeTabId: 11,
        contentFullscreen: false,
        editorActive: false,
        singlePaneCandidateFrame: candidateFrame,
        focusedSplitPaneToolbarContext: nil
      ),
      candidateFrame
    )
    XCTAssertNil(
      RadiusNativeSplitControlPlacement.frame(
        enabled: true,
        activeSlotTabIds: [11, 12],
        activeTabId: 11,
        contentFullscreen: false,
        editorActive: false,
        singlePaneCandidateFrame: candidateFrame,
        focusedSplitPaneToolbarContext: nil
      )
    )

    let panes = [
      RadiusNativeSplitPaneGeometry(
        cellId: "left",
        tabId: 11,
        frame: CGRect(x: 10, y: 10, width: 300, height: 400),
        focused: true
      ),
      RadiusNativeSplitPaneGeometry(
        cellId: "right",
        tabId: 12,
        frame: CGRect(x: 318, y: 10, width: 300, height: 400),
        focused: false
      ),
    ]
    let focusedContext = RadiusNativeFocusedSplitPaneToolbarResolver.resolve(
      presentation: focusedSplitPresentation(cellId: "left", tabId: 11),
      panes: panes,
      activeTabId: 11,
      contentFullscreen: false
    )
    XCTAssertEqual(
      RadiusNativeSplitControlPlacement.frame(
        enabled: true,
        activeSlotTabIds: [11, 12],
        activeTabId: 11,
        contentFullscreen: false,
        editorActive: false,
        singlePaneCandidateFrame: nil,
        focusedSplitPaneToolbarContext: focusedContext
      ),
      focusedContext?.toolbarGeometry.splitControlFrame
    )
  }

  func testSplitControlIsAccessibleAndDispatchesItsAnchorView() {
    let control = RadiusNativeSplitControlView(frame: CGRect(x: 948, y: 12, width: 24, height: 24))
    var emittedAnchor: NSView?
    control.onOpenMenu = { emittedAnchor = $0 }
    control.update(dark: false, enabled: true, accessibilityScope: "cell-7")

    control.debugPerformOpenMenu()

    XCTAssertTrue(control.debugButtonEnabled)
    XCTAssertEqual(control.debugAccessibilityIdentifier, "radius.toolbar.split-with-tab.cell-7")
    XCTAssertEqual(control.debugAccessibilityLabel, "Split with tab")
    XCTAssertNotNil(emittedAnchor)
  }

  func testCloseSplitControlIsAccessibleAndDispatchesItsSemanticAction() {
    let control = RadiusNativeCloseSplitControlView(
      frame: CGRect(x: 1_166, y: 10.5, width: 28, height: 28)
    )
    var callCount = 0
    control.onCloseSplit = { callCount += 1 }
    control.update(dark: false, enabled: true, accessibilityScope: "cell-7")

    control.debugPerformCloseSplit()

    XCTAssertEqual(callCount, 1)
    XCTAssertTrue(control.debugButtonEnabled)
    XCTAssertEqual(control.debugAccessibilityIdentifier, "radius.toolbar.close-split.cell-7")
    XCTAssertEqual(control.debugAccessibilityLabel, "Close split tab")

    control.update(dark: true, enabled: false)
    control.debugPerformCloseSplit()
    XCTAssertFalse(control.debugButtonEnabled)
    XCTAssertEqual(control.debugAccessibilityIdentifier, "radius.toolbar.close-split")
    XCTAssertEqual(callCount, 1)
  }

  func testChatControlIsAccessibleAndDispatchesItsSemanticAction() {
    let control = RadiusNativeChatControlView(frame: CGRect(x: 1_125, y: 10.5, width: 69, height: 28))
    var callCount = 0
    control.onOpenChat = { callCount += 1 }
    control.update(dark: false, accentColor: .systemPurple, enabled: true)

    control.debugPerformOpenChat()

    XCTAssertEqual(callCount, 1)
    XCTAssertTrue(control.debugButtonEnabled)
    XCTAssertEqual(control.debugAccessibilityIdentifier, "radius.toolbar.open-chat")
    XCTAssertEqual(control.debugAccessibilityLabel, "Open chat")

    control.update(
      dark: false,
      accentColor: .systemPurple,
      enabled: true,
      accessibilityScope: "cell-last"
    )
    XCTAssertEqual(
      control.debugAccessibilityIdentifier,
      "radius.toolbar.open-chat.cell-last"
    )

    control.update(dark: true, accentColor: .systemPurple, enabled: false)
    control.debugPerformOpenChat()
    XCTAssertFalse(control.debugButtonEnabled)
    XCTAssertEqual(control.debugAccessibilityIdentifier, "radius.toolbar.open-chat")
    XCTAssertEqual(callCount, 1)
  }

  func testBookmarkControlReflectsStateAndDispatchesItsSemanticAction() {
    let control = RadiusNativeBookmarkControlView(
      frame: CGRect(x: 920, y: 12.5, width: 24, height: 24)
    )
    var callCount = 0
    control.onOpenBookmark = { _ in callCount += 1 }
    control.update(
      dark: false,
      bookmarked: false,
      enabled: true,
      popoverActive: false,
      accessibilityScope: "cell-1"
    )

    control.debugPerformOpenBookmark()

    XCTAssertEqual(callCount, 1)
    XCTAssertTrue(control.debugButtonEnabled)
    XCTAssertEqual(control.debugAccessibilityIdentifier, "radius.toolbar.bookmark.cell-1")
    XCTAssertEqual(control.debugAccessibilityLabel, "Bookmark this page")
    XCTAssertEqual(control.debugAccessibilityValue as? String, "Not bookmarked")

    control.update(
      dark: true,
      bookmarked: true,
      enabled: false,
      popoverActive: true
    )
    control.debugPerformOpenBookmark()
    XCTAssertFalse(control.debugButtonEnabled)
    XCTAssertEqual(control.debugAccessibilityLabel, "Edit bookmark")
    XCTAssertEqual(control.debugAccessibilityValue as? String, "Bookmarked")
    XCTAssertEqual(callCount, 1)
  }

  func testSiteControlReflectsPermissionPrivateAndMenuState() {
    let control = RadiusNativeSiteControlView(
      frame: CGRect(x: 948, y: 12.5, width: 24, height: 24)
    )
    var emittedAnchor: NSView?
    control.onOpenMenu = { emittedAnchor = $0 }
    control.update(
      dark: false,
      accentColor: .systemPurple,
      enabled: true,
      menuOpen: false,
      privateBrowsing: true,
      permissionKind: "geolocation",
      permissionHost: "example.test",
      accessibilityScope: "cell-1"
    )

    control.debugPerformOpenMenu()

    XCTAssertTrue(control.debugButtonEnabled)
    XCTAssertEqual(control.debugAccessibilityIdentifier, "radius.toolbar.site-settings.cell-1")
    XCTAssertEqual(
      control.debugAccessibilityLabel,
      "geolocation permission requested for example.test (private browsing)"
    )
    XCTAssertEqual(control.debugAccessibilityValue as? String, "Menu closed")
    XCTAssertNotNil(emittedAnchor)

    control.update(
      dark: true,
      accentColor: .systemPurple,
      enabled: false,
      menuOpen: true,
      privateBrowsing: false,
      permissionKind: nil,
      permissionHost: nil
    )
    control.debugPerformOpenMenu()
    XCTAssertFalse(control.debugButtonEnabled)
    XCTAssertEqual(control.debugAccessibilityLabel, "Site settings")
    XCTAssertEqual(control.debugAccessibilityValue as? String, "Menu open")
  }

  func testPermissionPromptPresentationGateEmitsEachPromptIdentityOnce() {
    var gate = RadiusNativePermissionPromptPresentationGate()

    XCTAssertNil(gate.nextPromptId(
      tabId: 11,
      cellId: "left",
      promptId: "permission-1",
      anchorAvailable: false,
      commandPending: false
    ))
    XCTAssertEqual(gate.nextPromptId(
      tabId: 11,
      cellId: "left",
      promptId: "permission-1",
      anchorAvailable: true,
      commandPending: false
    ), "permission-1")
    XCTAssertNil(gate.nextPromptId(
      tabId: 11,
      cellId: "left",
      promptId: "permission-1",
      anchorAvailable: true,
      commandPending: false
    ))
    XCTAssertNil(gate.nextPromptId(
      tabId: 12,
      cellId: "right",
      promptId: "permission-2",
      anchorAvailable: true,
      commandPending: true
    ))
    XCTAssertEqual(gate.nextPromptId(
      tabId: 12,
      cellId: "right",
      promptId: "permission-2",
      anchorAvailable: true,
      commandPending: false
    ), "permission-2")
    XCTAssertNil(gate.nextPromptId(
      tabId: 12,
      cellId: "right",
      promptId: nil,
      anchorAvailable: true,
      commandPending: false
    ))
    XCTAssertNil(gate.nextPromptId(
      tabId: 11,
      cellId: "left",
      promptId: "permission-1",
      anchorAvailable: true,
      commandPending: false
    ))
    XCTAssertEqual(gate.nextPromptId(
      tabId: 13,
      cellId: "third",
      promptId: "permission-1",
      anchorAvailable: true,
      commandPending: false
    ), "permission-1")
    gate.markPresented(tabId: 14, cellId: "fourth", promptId: "permission-clicked")
    XCTAssertNil(gate.nextPromptId(
      tabId: 14,
      cellId: "fourth",
      promptId: "permission-clicked",
      anchorAvailable: true,
      commandPending: false
    ))
  }
}

private func focusedSplitPresentation(
  cellId: String,
  tabId: Int,
  chatActionVisible: Bool = false,
  chatActionEnabled: Bool = false
) -> RadiusNativeFocusedSplitPaneToolbar {
  RadiusNativeFocusedSplitPaneToolbar(
    cellId: cellId,
    tabId: tabId,
    addressBarPresentation: RadiusNativeAddressBarPresentation(
      tabId: tabId,
      url: "https://example.test/\(tabId)"
    ),
    extensionToolbarVisible: true,
    extensionActions: [RadiusNativeExtensionAction(extensionId: "extension-a")],
    terminalActionVisible: true,
    terminalActionEnabled: true,
    diffActionVisible: true,
    diffActionEnabled: true,
    pwaInstallActionVisible: true,
    pwaInstallActionEnabled: true,
    pwaInstallAppName: "Example App",
    chatActionVisible: chatActionVisible,
    chatActionEnabled: chatActionEnabled,
    bookmarkActionVisible: true,
    bookmarkActionEnabled: true,
    siteMenuVisible: true,
    siteActionEnabled: true,
    splitActionVisible: true,
    splitActionEnabled: true
  )
}
