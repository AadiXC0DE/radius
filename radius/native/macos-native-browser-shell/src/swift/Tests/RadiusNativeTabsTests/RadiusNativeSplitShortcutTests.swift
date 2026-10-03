import AppKit
import XCTest

@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeSplitShortcutTests: XCTestCase {
  func testSinglePaneShortcutRequestsBlankSplitAndCenteredSearch() throws {
    let (window, sourceView) = makeWindow()
    var intents: [[String: Any]] = []
    let controller = RadiusNativeBrowserShellController(
      sourceView: sourceView,
      state: RadiusNativeBrowserShellState(
        shellId: "single-pane-split-shortcut",
        activeTabId: 11,
        singlePaneLayout: RadiusNativeSinglePaneLayout(
          layoutRevision: 3,
          enabled: true,
          targetWebContentsId: 11
        ),
        nativeSplitControlEnabled: true,
        tabs: [RadiusNativeTab(tabId: 11, title: "Active", active: true)],
        splitLayout: singlePaneTabLayout(tabId: 11)
      ),
      intentHandler: { intents.append($0) }
    )

    XCTAssertTrue(controller.attach())
    window.contentView?.layoutSubtreeIfNeeded()
    XCTAssertTrue(controller.requestSplitMenuFromShortcut())

    XCTAssertEqual(intents.last?["action"] as? String, "split-menu-command")
    XCTAssertEqual(intents.last?["command"] as? String, "add-right-split")
    XCTAssertEqual(intents.last?["tabId"] as? Int, 11)
    XCTAssertNil(controller.debugNativeSplitMenuSource())
    XCTAssertFalse(controller.requestSplitMenuFromShortcut())
    controller.detach()
  }

  func testSplitPaneShortcutPresentsFromTheFocusedNativePaneIdentity() throws {
    let (window, sourceView) = makeWindow()
    var intents: [[String: Any]] = []
    let controller = RadiusNativeBrowserShellController(
      sourceView: sourceView,
      state: RadiusNativeBrowserShellState(
        nativeLayoutRevision: 7,
        shellId: "focused-split-pane-shortcut",
        activeTabId: 12,
        splitPaneToolbars: [
          splitPresentation(cellId: "left", tabId: 11),
          splitPresentation(cellId: "right", tabId: 12),
        ],
        nativeSplitControlEnabled: true,
        tabs: [
          RadiusNativeTab(tabId: 11, title: "Left"),
          RadiusNativeTab(tabId: 12, title: "Right", active: true),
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
      ),
      intentHandler: { intents.append($0) }
    )

    XCTAssertTrue(controller.attach())
    window.contentView?.layoutSubtreeIfNeeded()
    XCTAssertTrue(controller.requestSplitMenuFromShortcut())

    XCTAssertTrue(intents.isEmpty)
    let source = try XCTUnwrap(controller.debugNativeSplitMenuSource())
    XCTAssertEqual(source.tabId, 12)
    XCTAssertEqual(source.cellId, "right")
    controller.detach()
  }

  func testShortcutDeclinesWhenTheNativeControlIsUnavailable() {
    let (window, sourceView) = makeWindow()
    var intents: [[String: Any]] = []
    let controller = RadiusNativeBrowserShellController(
      sourceView: sourceView,
      state: RadiusNativeBrowserShellState(
        shellId: "unavailable-split-shortcut",
        activeTabId: 11,
        singlePaneLayout: RadiusNativeSinglePaneLayout(
          layoutRevision: 3,
          enabled: true,
          targetWebContentsId: 11
        ),
        nativeSplitControlEnabled: false,
        tabs: [RadiusNativeTab(tabId: 11, title: "Active", active: true)],
        splitLayout: singlePaneTabLayout(tabId: 11)
      ),
      intentHandler: { intents.append($0) }
    )

    XCTAssertTrue(controller.attach())
    window.contentView?.layoutSubtreeIfNeeded()
    XCTAssertFalse(controller.requestSplitMenuFromShortcut())
    XCTAssertTrue(intents.isEmpty)

    controller.update(
      state: RadiusNativeBrowserShellState(
        shellId: "unavailable-split-shortcut",
        activeTabId: 11,
        contentFullscreen: true,
        singlePaneLayout: RadiusNativeSinglePaneLayout(
          layoutRevision: 4,
          enabled: true,
          targetWebContentsId: 11
        ),
        nativeSplitControlEnabled: true,
        tabs: [RadiusNativeTab(tabId: 11, title: "Active", active: true)],
        splitLayout: singlePaneTabLayout(tabId: 11)
      ),
      animated: false
    )
    XCTAssertFalse(controller.requestSplitMenuFromShortcut())
    XCTAssertTrue(intents.isEmpty)
    controller.detach()
  }

  private func makeWindow() -> (NSWindow, NSView) {
    _ = NSApplication.shared
    let window = NSWindow(
      contentRect: CGRect(x: 0, y: 0, width: 1_200, height: 700),
      styleMask: [.borderless],
      backing: .buffered,
      defer: false
    )
    let sourceView = NSView(frame: window.contentView?.bounds ?? .zero)
    window.contentView?.addSubview(sourceView)
    return (window, sourceView)
  }

  private func assertUsableAnchorRect(
    _ value: Any?,
    file: StaticString = #filePath,
    line: UInt = #line
  ) {
    guard let anchor = value as? [String: Any] else {
      XCTFail("Expected an anchor rectangle", file: file, line: line)
      return
    }
    XCTAssertGreaterThan((anchor["width"] as? NSNumber)?.doubleValue ?? 0, 0, file: file, line: line)
    XCTAssertGreaterThan((anchor["height"] as? NSNumber)?.doubleValue ?? 0, 0, file: file, line: line)
  }

  private func number(_ value: Any?) throws -> Double {
    try XCTUnwrap(value as? NSNumber).doubleValue
  }
}

private func singlePaneTabLayout(tabId: Int) -> RadiusNativeTabLayout {
  RadiusNativeTabLayout(
    slots: [
      RadiusNativeTabSlot(
        id: "slot-single",
        root: .leaf(id: "cell-single", tabId: tabId)
      )
    ],
    activeSlotId: "slot-single",
    focusedCellId: "cell-single"
  )
}

private func splitPresentation(
  cellId: String,
  tabId: Int
) -> RadiusNativeFocusedSplitPaneToolbar {
  RadiusNativeFocusedSplitPaneToolbar(
    cellId: cellId,
    tabId: tabId,
    addressBarPresentation: RadiusNativeAddressBarPresentation(
      tabId: tabId,
      url: "https://example.test/\(tabId)"
    ),
    splitActionVisible: true,
    splitActionEnabled: true
  )
}
