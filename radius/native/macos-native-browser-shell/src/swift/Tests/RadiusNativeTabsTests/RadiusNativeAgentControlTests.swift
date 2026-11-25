import AppKit
import XCTest
@testable import RadiusNativeTabs

final class RadiusNativeAgentControlTests: XCTestCase {
  @MainActor private func buttons(in view: NSView) -> [NSButton] {
    (view as? NSButton).map { [$0] } ?? view.subviews.flatMap { buttons(in: $0) }
  }

  @MainActor private func controls(in view: NSView) -> [RadiusNativeAgentControlView] {
    (view as? RadiusNativeAgentControlView).map { [$0] }
      ?? view.subviews.flatMap { controls(in: $0) }
  }

  @MainActor func testControllerTracksClaimedSplitThroughResizeSpacePresentationAndRelease() throws {
    _ = NSApplication.shared
    for axis in [RadiusNativeSplitAxis.horizontal, .vertical] {
      let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1100, height: 800),
        styleMask: [.borderless], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      defer { window.close() }
      let source = NSView(frame: window.contentView!.bounds)
      source.autoresizingMask = [.width, .height]
      window.contentView!.addSubview(source)
      var geometry: RadiusNativeBrowserGeometry?
      var revision = 0
      func state(claimed: Bool = true, split: Bool = true, active: Int = 12,
        hidden: Bool = false, owner: String = "request:turn") -> RadiusNativeBrowserShellState {
        revision += 1
        let tabs: [RadiusNativeTab] = [
          .init(tabId: 11, title: "Agent page", url: "https://example.test", active: active == 11,
            agentControlId: claimed ? owner : nil),
          .init(tabId: 12, title: "User page", url: "https://user.test", active: active == 12),
        ]
        return .init(revision: revision, nativeRevision: revision, nativeLayoutRevision: revision,
          shellId: "agent-control", activeTabId: active, browserContentHidden: hidden,
          singlePaneLayout: .init(enabled: !split, targetWebContentsId: active),
          splitPaneToolbars: split ? tabs.map { .init(cellId: $0.tabId == 11 ? "left" : "right", tabId: $0.tabId,
            addressBarPresentation: .init(tabId: $0.tabId, url: $0.url)) } : [],
          tabs: tabs, splitLayout: .init(slots: split ? [.init(id: "split", root: .split(id: "root", axis: axis,
            children: [.leaf(id: "left", tabId: 11), .leaf(id: "right", tabId: 12)], sizes: [0.5, 0.5]))]
            : tabs.map { .init(id: "tab-\($0.tabId)", root: .leaf(id: "cell-\($0.tabId)", tabId: $0.tabId)) },
            activeSlotId: split ? "split" : "tab-\(active)"))
      }
      let controller = RadiusNativeBrowserShellController(sourceView: source, state: state(),
        intentDelivery: .native({ _, _ in }), geometryHandler: { geometry = $0 })
      controller.debugSetReducedMotion(true)
      XCTAssertTrue(controller.attach())
      defer { controller.detach() }
      let content = try XCTUnwrap(window.contentView)
      let overlay = try XCTUnwrap(controls(in: content).first)
      XCTAssertEqual(controls(in: content).count, 1, "The unclaimed neighbor must have no controls")
      XCTAssertEqual(overlay.frame, try XCTUnwrap(geometry?.splitViewports.first { $0.tabId == 11 }).viewportRect.cgRect)
      let initial = overlay.frame
      XCTAssertFalse(controller.focusAgentControls(tabID: 12), "Unclaimed panes cannot receive overlay focus")
      XCTAssertTrue(controller.focusAgentControls(tabID: 11))
      XCTAssertTrue(window.firstResponder === overlay, "Physical keys now route to the covering view")
      window.setContentSize(.init(width: 1250, height: 900))
      controller.update(state: state(), animated: false)
      XCTAssertEqual(overlay.frame, try XCTUnwrap(geometry?.splitViewports.first { $0.tabId == 11 }).viewportRect.cgRect)
      XCTAssertNotEqual(overlay.frame, initial)
      XCTAssertTrue(controller.setSpacePresented(true))
      controller.update(state: state(), animated: false)
      XCTAssertEqual(overlay.superview?.accessibilityIdentifier(), "radius.native-shell.root")
      XCTAssertTrue(controller.setSpacePresented(false))
      XCTAssertTrue(overlay.isHiddenOrHasHiddenAncestor)
      XCTAssertTrue(controller.setSpacePresented(true))
      XCTAssertFalse(overlay.isHiddenOrHasHiddenAncestor)
      controller.update(state: state(claimed: false), animated: false)
      XCTAssertNil(overlay.superview, "Release removes the control immediately")
      XCTAssertTrue(controls(in: content).isEmpty)
      XCTAssertFalse(controller.focusAgentControls(tabID: 11), "Released controls cannot retain focus")
      controller.update(state: state(split: false, active: 12), animated: false)
      XCTAssertTrue(controls(in: content).isEmpty, "Switching to an unrelated tab hides the claimed tab's controls")
      controller.update(state: state(split: false, active: 11), animated: false)
      XCTAssertEqual(controls(in: content).count, 1)
      XCTAssertEqual(controls(in: content).first?.frame, geometry?.viewportRect?.cgRect)
      controller.update(state: state(split: false, active: 11, hidden: true), animated: false)
      XCTAssertTrue(controls(in: content).isEmpty)
      controller.update(state: state(split: false, active: 11), animated: false)
      let originalOwner = try XCTUnwrap(controls(in: content).first)
      controller.update(state: state(split: false, active: 11, owner: "replacement:turn"), animated: false)
      let replacementOwner = try XCTUnwrap(controls(in: content).first)
      XCTAssertFalse(originalOwner === replacementOwner)
      XCTAssertNil(originalOwner.superview)
      XCTAssertNil(originalOwner.onAction, "A press held across ownership replacement cannot target the new run")
      XCTAssertFalse(window.isVisible, "Native tests must not show windows on the user's desktop")
    }
  }

  @MainActor func testPageIsCoveredAndBothNativeButtonsDispatch() throws {
    _ = NSApplication.shared
    let host = NSView(frame: .init(x: 0, y: 0, width: 1000, height: 800))
    let view = RadiusNativeAgentControlView(frame: .init(x: 120, y: 70, width: 800, height: 600))
    host.addSubview(view)
    view.update(title: "A long page title", favicon: "data:image/png;base64,invalid")
    view.layoutSubtreeIfNeeded()
    XCTAssertTrue(view.hitTest(view.convert(.init(x: 400, y: 200), to: host)) === view)
    XCTAssertNil(view.hitTest(.init(x: 0, y: 0)))
    let buttons = buttons(in: view)
    XCTAssertEqual(buttons.map(\.title), ["Take over", "Stop"])
    XCTAssertEqual(buttons.map { $0.accessibilityIdentifier() }, [
      "radius.agent-control.take-control", "radius.agent-control.stop",
    ])
    XCTAssertEqual(buttons.last?.accessibilityLabel(), "Stop agent run")
    var actions: [Bool] = []
    view.onAction = { actions.append($0) }
    for button in buttons {
      let center = button.convert(.init(x: button.bounds.midX, y: button.bounds.midY), to: host)
      XCTAssertTrue(view.hitTest(center) === button)
      button.performClick(nil)
    }
    XCTAssertEqual(actions, [false, true])
  }

  @MainActor func testNarrowSplitKeepsControlsInsideViewportAndRetargetsWithoutMoving() throws {
    _ = NSApplication.shared
    let view = RadiusNativeAgentControlView(frame: .init(x: 0, y: 0, width: 210, height: 350))
    view.update(title: String(repeating: "title", count: 500), favicon: nil)
    view.layoutSubtreeIfNeeded()
    let buttons = buttons(in: view)
    for button in buttons {
      let rect = button.convert(button.bounds, to: view)
      XCTAssertTrue(view.bounds.contains(rect), "Both actions must fit in a narrow split")
      XCTAssertGreaterThanOrEqual(rect.width, 64)
    }
    XCTAssertEqual(buttons.count, 2)
    XCTAssertLessThanOrEqual(buttons[0].frame.maxX, buttons[1].frame.minX,
      "Take over must stay to the left of Stop without overlapping")
    let before = buttons.map(\.frame)
    view.update(title: "New task", favicon: nil)
    view.layoutSubtreeIfNeeded()
    XCTAssertEqual(buttons.map(\.frame), before)
    view.removeFromSuperview()
    XCTAssertNil(view.superview)
  }

  @MainActor func testTakeOverHoverUsesChromeTokenWithoutChangingNativeActionOrGeometry() throws {
    _ = NSApplication.shared
    for dark in [false, true] {
      let view = RadiusNativeAgentControlView(frame: .init(x: 0, y: 0, width: 800, height: 600))
      view.update(title: "Synthetic page", favicon: nil, dark: dark)
      view.layoutSubtreeIfNeeded()
      let all = buttons(in: view)
      let take = try XCTUnwrap(all.first as? RadiusNativeAgentTakeControlButton)
      let stop = try XCTUnwrap(all.last)
      let frames = all.map(\.frame), font = take.font
      let event = NSEvent()
      var actions: [Bool] = []
      view.onAction = { actions.append($0) }
      take.mouseEntered(with: event)
      XCTAssertEqual(take.layer?.backgroundColor, RadiusNativeURLBarTheme(dark: dark).hover.chromeCGColor)
      XCTAssertGreaterThan(take.layer?.backgroundColor?.alpha ?? 0, 0)
      XCTAssertEqual(all.map(\.frame), frames)
      XCTAssertEqual(take.font, font)
      XCTAssertTrue(take.acceptsFirstResponder)
      XCTAssertTrue(take.acceptsFirstMouse(for: nil))
      XCTAssertTrue(actions.isEmpty, "Hover must not take over or stop a turn")
      take.performClick(nil)
      XCTAssertEqual(actions, [false])
      take.mouseExited(with: event)
      XCTAssertEqual(take.layer?.backgroundColor?.alpha, 0)
      XCTAssertFalse(stop is RadiusNativeAgentTakeControlButton, "Primary Stop keeps its system glass rendering")
      stop.performClick(nil)
      XCTAssertEqual(actions, [false, true])
    }
  }

  @MainActor func testTakeOverHoverRetargetsAndClearsOnDisableDetachAndReducedMotion() throws {
    _ = NSApplication.shared
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 100, height: 100),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let take = RadiusNativeAgentTakeControlButton(frame: .init(x: 0, y: 0, width: 80, height: 36))
    window.contentView!.addSubview(take)
    let event = NSEvent(), key = RadiusNativeAgentTakeControlButton.hoverAnimationKey
    take.mouseEntered(with: event)
    if !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
      XCTAssertEqual(take.layer?.animation(forKey: key)?.duration,
        RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000)
    }
    take.mouseExited(with: event)
    XCTAssertEqual(take.layer?.backgroundColor?.alpha, 0, "Exit commits immediately, even during a fade")
    take.mouseEntered(with: event)
    take.interactionReducedMotion = true
    XCTAssertNil(take.layer?.animation(forKey: key))
    take.mouseExited(with: event)
    take.mouseEntered(with: event)
    XCTAssertNil(take.layer?.animation(forKey: key))
    take.isEnabled = false
    XCTAssertEqual(take.layer?.backgroundColor?.alpha, 0)
    take.isEnabled = true
    take.mouseEntered(with: event)
    take.removeFromSuperview()
    XCTAssertEqual(take.layer?.backgroundColor?.alpha, 0)
    XCTAssertNil(take.layer?.animation(forKey: key))
    XCTAssertFalse(window.isVisible, "Tests never present host windows")
  }
}
