import AppKit
import XCTest

@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeDiffControlTests: XCTestCase {
  func testDiffControlPublishesStableAccessibilityIdentity() {
    let control = RadiusNativeDiffControlView(
      frame: CGRect(x: 0, y: 0, width: 28, height: 28)
    )
    control.update(dark: false, enabled: true)

    XCTAssertEqual(control.debugAccessibilityIdentifier, "radius.toolbar.open-diff")
    XCTAssertEqual(control.debugAccessibilityLabel, "Open diff viewer")
    XCTAssertTrue(control.debugButtonEnabled)

    control.update(dark: false, enabled: true, accessibilityScope: "cell-1")
    XCTAssertEqual(control.debugAccessibilityIdentifier, "radius.toolbar.open-diff.cell-1")
  }

  func testDiffControlEmitsOpenAndHonorsDisabledState() {
    let control = RadiusNativeDiffControlView(
      frame: CGRect(x: 0, y: 0, width: 28, height: 28)
    )
    var openCount = 0
    control.onOpenDiff = { openCount += 1 }
    control.update(dark: true, enabled: true)

    control.debugPerformOpenDiff()
    XCTAssertEqual(openCount, 1)

    control.update(dark: true, enabled: false)
    control.debugPerformOpenDiff()
    XCTAssertEqual(openCount, 1)
    XCTAssertFalse(control.debugButtonEnabled)
  }

  func testPendingDiffCommandDoesNotDisableAReplacementTab() throws {
    _ = NSApplication.shared
    let window = NSWindow(
      contentRect: CGRect(x: 0, y: 0, width: 1_200, height: 800),
      styleMask: [.borderless],
      backing: .buffered,
      defer: false
    )
    let sourceView = NSView(frame: window.contentView?.bounds ?? .zero)
    window.contentView?.addSubview(sourceView)
    var intents: [[String: Any]] = []
    let state = makeState(activeTabId: 1, revision: 1, layoutRevision: 1)
    let controller = RadiusNativeBrowserShellController(
      sourceView: sourceView,
      state: state,
      intentHandler: { intents.append($0) }
    )
    XCTAssertTrue(controller.attach())
    window.contentView?.layoutSubtreeIfNeeded()
    XCTAssertTrue(controller.debugSidebarDiffEnabled)

    controller.debugPerformSidebarDiff()
    let commandId = try XCTUnwrap(intents.last?["commandId"] as? String)
    XCTAssertFalse(controller.debugSidebarDiffEnabled)

    controller.update(
      state: makeState(activeTabId: 2, revision: 2, layoutRevision: 2),
      animated: false
    )
    window.contentView?.layoutSubtreeIfNeeded()
    XCTAssertTrue(controller.debugSidebarDiffEnabled)

    XCTAssertTrue(controller.acknowledge(commandResult: RadiusNativeShellCommandResult(
      shellId: state.shellId,
      commandId: commandId,
      sourceRevision: state.revision,
      sourceNativeRevision: state.nativeRevision,
      sourceNativeLayoutRevision: state.nativeLayoutRevision,
      status: .rejected,
      acceptedRevision: nil,
      acceptedLayoutRevision: nil,
      message: "The project diff could not be opened."
    )))
    XCTAssertTrue(controller.debugSidebarDiffEnabled)
    controller.detach()
  }

  private func makeState(
    activeTabId: Int,
    revision: Int,
    layoutRevision: Int
  ) -> RadiusNativeBrowserShellState {
    RadiusNativeBrowserShellState(
      revision: revision,
      shellId: "diff-pending-controller",
      activeTabId: activeTabId,
      singlePaneLayout: RadiusNativeSinglePaneLayout(
        layoutRevision: layoutRevision,
        enabled: true,
        targetWebContentsId: activeTabId,
        diffActionVisible: true,
        diffActionEnabled: true
      ),
      tabs: [
        RadiusNativeTab(tabId: 1, title: "One", active: activeTabId == 1),
        RadiusNativeTab(tabId: 2, title: "Two", active: activeTabId == 2),
      ]
    )
  }

  private func descendants<T: NSView>(of type: T.Type, in view: NSView) -> [T] {
    var result = view is T ? [view as! T] : []
    for child in view.subviews {
      result.append(contentsOf: descendants(of: type, in: child))
    }
    return result
  }
}
