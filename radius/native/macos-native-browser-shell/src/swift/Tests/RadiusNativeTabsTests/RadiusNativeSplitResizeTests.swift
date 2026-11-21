import AppKit
import XCTest

@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeSplitResizeTests: XCTestCase {
  func testNativeResizeHitCheckHandlesNoncentralVerticalDividers() throws {
    let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 1_200, height: 900),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let source = NSView(frame: window.contentView!.bounds)
    window.contentView!.addSubview(source)
    let state = RadiusNativeBrowserShellState(revision: 1, nativeRevision: 1, nativeLayoutRevision: 1,
      shellId: "vertical-resize-hit", activeTabId: 2,
      tabs: [1, 2, 3].map { .init(tabId: $0, title: "Pane \($0)") },
      splitLayout: .init(slots: [.init(id: "slot", root: .split(id: "vertical", axis: .vertical,
        children: [1, 2, 3].map { .leaf(id: "cell-\($0)", tabId: $0) }, sizes: [1, 1, 1]))],
        activeSlotId: "slot", focusedCellId: "cell-2"))
    var intents: [[String: Any]] = []
    let controller = RadiusNativeBrowserShellController(sourceView: source, state: state,
      intentHandler: { intents.append($0) })
    XCTAssertTrue(controller.attach())
    defer { controller.detach() }
    window.contentView!.layoutSubtreeIfNeeded()
    XCTAssertTrue(controller.debugPerformSplitResize(splitId: "vertical", beforeIndex: 0, delta: 40))
    XCTAssertEqual(intents.filter { $0["phase"] as? String == "commit" }.count, 1)
  }

  func testResolverMovesOnlyTheAdjacentPairAndClampsToMinimumPaneFraction() throws {
    let regular = try XCTUnwrap(RadiusNativeSplitResizeResolver.resolve(
      startSizes: [0.25, 0.5, 0.25],
      beforeIndex: 1,
      delta: 50,
      flexSpaceLength: 400
    ))
    XCTAssertEqual(regular.sizes[0], 0.25, accuracy: 0.000_001)
    XCTAssertEqual(regular.sizes[1], 0.625, accuracy: 0.000_001)
    XCTAssertEqual(regular.sizes[2], 0.125, accuracy: 0.000_001)
    XCTAssertEqual(regular.appliedDelta, 50, accuracy: 0.000_001)

    let clamped = try XCTUnwrap(RadiusNativeSplitResizeResolver.resolve(
      startSizes: [0.5, 0.5],
      beforeIndex: 0,
      delta: 1_000,
      flexSpaceLength: 400
    ))
    XCTAssertEqual(clamped.sizes[0], 0.88, accuracy: 0.000_001)
    XCTAssertEqual(clamped.sizes[1], 0.12, accuracy: 0.000_001)
    XCTAssertEqual(clamped.appliedDelta, 152, accuracy: 0.000_001)
  }

  func testGeometryPublishesNativeDividerAndHonorsPresentationOverride() throws {
    let layout = splitLayout(sizes: [0.5, 0.5])
    let committed = RadiusNativeSplitPaneGeometryEngine.layoutWithDividers(
      browserCardFrame: CGRect(x: 254, y: 6, width: 946, height: 788),
      splitLayout: layout,
      activeTabId: 12
    )
    let divider = try XCTUnwrap(committed.dividers.first)
    XCTAssertEqual(divider.splitId, "split-1")
    XCTAssertEqual(divider.beforeIndex, 0)
    XCTAssertEqual(divider.axis, .horizontal)
    XCTAssertEqual(divider.frame, CGRect(x: 723, y: 6, width: 8, height: 788))
    XCTAssertEqual(divider.flexSpaceLength, 938, accuracy: 0.000_001)

    let preview = RadiusNativeSplitPaneGeometryEngine.layoutWithDividers(
      browserCardFrame: CGRect(x: 254, y: 6, width: 946, height: 788),
      splitLayout: layout,
      activeTabId: 12,
      sizeOverrides: ["split-1": [0.6, 0.4]]
    )
    XCTAssertEqual(preview.panes[0].frame.width, 559.8, accuracy: 0.000_001)
    XCTAssertEqual(preview.dividers[0].frame.minX, 816.8, accuracy: 0.000_001)
    XCTAssertEqual(preview.panes[1].frame.minX, 827.8, accuracy: 0.000_001)
  }

  func testControllerEmitsTransientPreviewAndOneTrackedCommit() throws {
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
    let initialState = state(sizes: [0.5, 0.5], revision: 7, nativeRevision: 5, layoutRevision: 3)
    let controller = RadiusNativeBrowserShellController(
      sourceView: sourceView,
      state: initialState,
      intentHandler: { intents.append($0) }
    )

    XCTAssertTrue(controller.attach())
    window.contentView?.layoutSubtreeIfNeeded()
    XCTAssertEqual(controller.debugSplitResizeHandleCount, 1)
    XCTAssertTrue(controller.debugPerformSplitResize(
      splitId: "split-1",
      beforeIndex: 0,
      delta: 100
    ))

    let phases = intents.compactMap { $0["phase"] as? String }
    XCTAssertEqual(phases.first, "begin")
    XCTAssertEqual(phases.last, "commit")
    XCTAssertGreaterThanOrEqual(phases.filter { $0 == "update" }.count, 20)
    XCTAssertEqual(Set(intents.compactMap { $0["sessionId"] as? String }).count, 1)
    XCTAssertEqual(controller.debugPendingCommandCount, 1)
    let committedSizes = try XCTUnwrap(controller.debugPendingSplitResizeSizes)
    XCTAssertGreaterThan(committedSizes[0], 0.5)
    XCTAssertLessThan(committedSizes[1], 0.5)

    let commit = try XCTUnwrap(intents.last)
    let commandId = try XCTUnwrap(commit["commandId"] as? String)
    XCTAssertTrue(controller.acknowledge(commandResult: RadiusNativeShellCommandResult(
      shellId: initialState.shellId,
      commandId: commandId,
      sourceRevision: initialState.revision,
      sourceNativeRevision: initialState.nativeRevision,
      sourceNativeLayoutRevision: initialState.nativeLayoutRevision,
      status: .accepted,
      acceptedRevision: 6,
      acceptedLayoutRevision: 4,
      message: nil
    )))
    XCTAssertNotNil(controller.debugPendingSplitResizeSessionId)

    controller.update(
      state: state(
        sizes: committedSizes,
        revision: 8,
        nativeRevision: 6,
        layoutRevision: 4
      ),
      animated: false
    )
    XCTAssertNil(controller.debugPendingSplitResizeSessionId)
    XCTAssertEqual(controller.debugPendingCommandCount, 0)
    controller.detach()
  }

  func testTransientAcknowledgementRejectionCancelsTheNativePreview() throws {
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
    let initialState = state(sizes: [0.5, 0.5], revision: 7, nativeRevision: 5, layoutRevision: 3)
    let controller = RadiusNativeBrowserShellController(
      sourceView: sourceView,
      state: initialState,
      intentHandler: { intents.append($0) }
    )

    XCTAssertTrue(controller.attach())
    window.contentView?.layoutSubtreeIfNeeded()
    XCTAssertTrue(controller.debugPerformSplitResize(
      splitId: "split-1",
      beforeIndex: 0,
      delta: 100
    ))

    let begin = try XCTUnwrap(intents.first { $0["phase"] as? String == "begin" })
    let update = try XCTUnwrap(intents.first { $0["phase"] as? String == "update" })
    let commit = try XCTUnwrap(intents.last { $0["phase"] as? String == "commit" })
    XCTAssertTrue(controller.acknowledge(commandResult: commandResult(
      state: initialState,
      commandId: try XCTUnwrap(begin["commandId"] as? String),
      status: .accepted
    )))
    XCTAssertNotNil(controller.debugPendingSplitResizeSessionId)

    XCTAssertTrue(controller.acknowledge(commandResult: commandResult(
      state: initialState,
      commandId: try XCTUnwrap(update["commandId"] as? String),
      status: .rejected,
      message: "Split layout changed while resizing."
    )))
    XCTAssertNil(controller.debugPendingSplitResizeSessionId)
    XCTAssertEqual(
      controller.debugCommandFailureMessage,
      "Split layout changed while resizing."
    )

    XCTAssertTrue(controller.acknowledge(commandResult: commandResult(
      state: initialState,
      commandId: try XCTUnwrap(commit["commandId"] as? String),
      status: .rejected
    )))
    XCTAssertEqual(controller.debugPendingCommandCount, 0)
    controller.detach()
  }

  private func splitLayout(sizes: [Double]) -> RadiusNativeTabLayout {
    RadiusNativeTabLayout(
      slots: [
        RadiusNativeTabSlot(
          id: "slot-1",
          root: .split(
            id: "split-1",
            axis: .horizontal,
            children: [
              .leaf(id: "cell-1", tabId: 11),
              .leaf(id: "cell-2", tabId: 12),
            ],
            sizes: sizes
          )
        )
      ],
      activeSlotId: "slot-1",
      focusedCellId: "cell-2"
    )
  }

  private func state(
    sizes: [Double],
    revision: Int,
    nativeRevision: Int,
    layoutRevision: Int
  ) -> RadiusNativeBrowserShellState {
    RadiusNativeBrowserShellState(
      revision: revision,
      nativeRevision: nativeRevision,
      nativeLayoutRevision: layoutRevision,
      shellId: "split-resize-controller",
      activeTabId: 12,
      tabs: [
        RadiusNativeTab(tabId: 11, title: "Left"),
        RadiusNativeTab(tabId: 12, title: "Right", active: true),
      ],
      splitLayout: splitLayout(sizes: sizes)
    )
  }

  private func commandResult(
    state: RadiusNativeBrowserShellState,
    commandId: String,
    status: RadiusNativeCommandStatus,
    message: String? = nil
  ) -> RadiusNativeShellCommandResult {
    RadiusNativeShellCommandResult(
      shellId: state.shellId,
      commandId: commandId,
      sourceRevision: state.revision,
      sourceNativeRevision: state.nativeRevision,
      sourceNativeLayoutRevision: state.nativeLayoutRevision,
      status: status,
      acceptedRevision: status == .accepted ? state.nativeRevision : nil,
      acceptedLayoutRevision: status == .accepted ? state.nativeLayoutRevision : nil,
      message: message
    )
  }
}
