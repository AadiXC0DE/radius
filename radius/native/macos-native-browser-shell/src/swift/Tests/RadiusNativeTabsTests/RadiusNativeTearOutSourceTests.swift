import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeTearOutSourceTests: XCTestCase {
  private func descendants(_ view: NSView) -> [RadiusNativeTabRowView] {
    view.subviews.flatMap { (($0 as? RadiusNativeTabRowView).map { [$0] } ?? []) + descendants($0) }
  }
  private func event(_ type: NSEvent.EventType, _ point: CGPoint) -> NSEvent {
    NSEvent.mouseEvent(with: type, location: point, modifierFlags: [], timestamp: 0,
      windowNumber: 0, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!
  }
  private func withDrag(pinned: Bool = false, grouped: Bool = false, split: Bool = false, draggedTabID: Int = 1, startDetached: Bool = true,
    _ body: (RadiusNativeBrowserShellController, NSView, CGPoint, () -> [[String: Any]]) throws -> Void) throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 900, height: 700),
      styleMask: [.borderless], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let host = NSView(frame: window.contentView!.bounds)
    window.contentView!.addSubview(host)
    let suite = "RadiusTearOutTests.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    var intents: [[String: Any]] = []
    let controller = RadiusNativeBrowserShellController(sourceView: host,
      state: .init(shellId: "tear-out-source", activeTabId: 1,
        tabs: [.init(tabId: 1, title: "Dragged", active: true, pinned: pinned),
          .init(tabId: 2, title: "Neighbor"), .init(tabId: 3, title: "Split partner")],
        tabGroups: grouped ? [.init(id: "group", name: "Group", tabIds: [1, 3])] : [],
        splitLayout: split ? .init(slots: [.init(id: "slot", root: .split(id: "split", axis: .horizontal,
          children: [.leaf(id: "a", tabId: 1), .leaf(id: "b", tabId: 3)], sizes: [0.5, 0.5]))]) : .init()),
      intentHandler: { intents.append($0) },
      sidebarPreferenceStore: .init(defaults: defaults))
    controller.debugSetReducedMotion(true)
    XCTAssertTrue(controller.attach())
    defer { controller.detach() }
    let row = try XCTUnwrap(descendants(window.contentView!).first { $0.item.tabIds.contains(1) && $0.item.kind != .groupHeader })
    let source: NSView = split ? try XCTUnwrap(row.contextMenuSourceView(forTabId: draggedTabID)) : row
    let press = source.convert(.init(x: 16, y: source.bounds.midY), to: nil)
    source.mouseDown(with: event(.leftMouseDown, press))
    if startDetached {
      source.mouseDragged(with: event(.leftMouseDragged, .init(x: 940, y: press.y)))
      XCTAssertEqual(controller.debugDragPlacement, .tearout)
    }
    try body(controller, source, press, { intents })
    XCTAssertFalse(window.isVisible)
  }
  private func operation(_ intents: [[String: Any]]) throws -> String {
    try XCTUnwrap(intents.last(where: { $0["phase"] as? String == "begin" })?["operationId"] as? String)
  }

  func testSidebarDragPreparesSplitTargetsWithoutClaimingTheRow() throws {
    for pinned in [false, true] { for grouped in [false, true] { for split in [false, true] {
      for cancel in [false, true] {
        try withDrag(pinned: pinned, grouped: grouped, split: split, startDetached: false) { controller, source, press, intents in
          XCTAssertFalse(intents().contains { $0["action"] as? String == "tab-tear-out" }, "A click is not a drag")
          let dragged = CGPoint(x: press.x, y: press.y - 12)
          source.mouseDragged(with: event(.leftMouseDragged, dragged))
          XCTAssertNotEqual(controller.debugDragPlacement, .tearout)
          let op = try operation(intents())
          XCTAssertNotNil(controller.tearOutSource(operationID: op, tabID: 1, action: "capture")?["tabSnapshotDataUrl"])
          XCTAssertEqual(controller.tearOutSource(operationID: op, tabID: 1, action: "position")?["docked"] as? Bool, true)
          XCTAssertNil(controller.tearOutSource(operationID: op, tabID: 1, action: "claim"))
          XCTAssertFalse(controller.debugDragGhostHidden)
          XCTAssertEqual(controller.debugDragGhostItem?.tabIds, split ? [1, 3] : [1])
          if cancel {
            source.keyDown(with: try XCTUnwrap(NSEvent.keyEvent(with: .keyDown, location: .zero,
              modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil,
              characters: "\u{1b}", charactersIgnoringModifiers: "\u{1b}", isARepeat: false, keyCode: 53)))
          } else {
            source.mouseUp(with: event(.leftMouseUp, dragged))
          }
          XCTAssertEqual(intents().filter { $0["phase"] as? String == "cancel" }.count, 1)
          XCTAssertFalse(intents().contains { $0["phase"] as? String == "commit" })
          XCTAssertNil(controller.tearOutSource(operationID: op, tabID: 1, action: "capture"))
          XCTAssertNil(controller.tearOutSource(operationID: op, tabID: 1, action: "claim"))
        }
      }
    } } }
  }

  func testSourceStaysInColumnAndOnlyYieldsWhenFloatingPreviewClaimsCurrentDrag() throws {
    for pinned in [false, true] {
      try withDrag(pinned: pinned) { controller, source, press, intents in
        let op = try operation(intents())
        let first = try XCTUnwrap(controller.debugDragGhostFrame)
        XCTAssertLessThan(first.maxX, controller.debugSidebarFrameInRoot.maxX + 1)
        XCTAssertFalse(controller.debugDragGhostHidden)
        let captured = try XCTUnwrap(controller.tearOutSource(operationID: op, tabID: 1, action: "capture"))
        XCTAssertEqual(captured["tabCornerRadius"] as? Double, pinned ? 11 : 12)
        let url = try XCTUnwrap(captured["tabSnapshotDataUrl"] as? String)
        let png = try XCTUnwrap(Data(base64Encoded: String(url.dropFirst("data:image/png;base64,".count))))
        let bitmap = try XCTUnwrap(NSBitmapImageRep(data: png))
        XCTAssertLessThan(try XCTUnwrap(bitmap.colorAt(x: bitmap.pixelsWide / 2, y: 4)).alphaComponent, 0.01,
          "The foreground snapshot must not bake in an opaque material")
        XCTAssertFalse(controller.debugDragGhostHidden, "Preparation cannot remove the only visible source")
        source.mouseDragged(with: event(.leftMouseDragged, .init(x: 550, y: press.y - 25)))
        let latest = try XCTUnwrap(controller.debugDragGhostFrame)
        XCTAssertEqual(latest.minX, first.minX, accuracy: 0.001)
        XCTAssertEqual(latest.minY - first.minY, 25, accuracy: 0.001)
        XCTAssertNil(controller.tearOutSource(operationID: op, tabID: 2, action: "claim"))
        XCTAssertFalse(controller.debugDragGhostHidden)
        let claim = try XCTUnwrap(controller.tearOutSource(operationID: op, tabID: 1, action: "claim"))
        XCTAssertTrue(controller.debugDragGhostHidden)
        let frame = try XCTUnwrap(claim["tabRect"] as? [String: CGFloat])
        XCTAssertEqual(frame["width"], latest.width)
        let pointer = try XCTUnwrap(claim["pointer"] as? [String: CGFloat])
        XCTAssertGreaterThan(try XCTUnwrap(pointer["x"]), try XCTUnwrap(frame["x"]) + latest.width,
          "The lift receives the actual detached pointer separately from the locked source")
        XCTAssertNil(controller.tearOutSource(operationID: op, tabID: 1, action: "claim"))
        source.mouseDragged(with: event(.leftMouseDragged, .init(x: 570, y: press.y)))
        XCTAssertTrue(controller.debugDragGhostHidden, "Pointer updates cannot resurrect the source")
        XCTAssertNotNil(controller.tearOutSource(operationID: op, tabID: 1, action: "position"),
          "The floating panel can read the newest point without claiming twice")
        _ = controller.tearOutSource(operationID: op, tabID: 1, action: "release")
        XCTAssertFalse(controller.debugDragGhostHidden, "Failed external presentation restores the source")
      }
    }
  }

  func testReturningGlassIsImmediatelyOpaqueWithoutMovingTheRow() throws {
    for reducedMotion in [false, true] {
      try withDrag { controller, source, press, intents in
        let op = try operation(intents())
        _ = controller.tearOutSource(operationID: op, tabID: 1, action: "claim")
        source.mouseDragged(with: event(.leftMouseDragged, press))
        let ghost = try XCTUnwrap(descendants(source.window!.contentView!).first {
          !$0.hitTestingEnabled && $0.item.tabIds.contains(1)
        })
        ghost.motionConfiguration = .radiusDefaults.respectingReducedMotion(reducedMotion)
        let frame = ghost.frame
        _ = controller.tearOutSource(operationID: op, tabID: 1, action: "release")
        XCTAssertFalse(ghost.isHidden)
        XCTAssertEqual(ghost.frame, frame)
        XCTAssertEqual(ghost.layer?.opacity, 1)
        XCTAssertNil(ghost.layer?.animation(forKey: "radius.tearOutGlassReturn"))
        source.mouseDragged(with: event(.leftMouseDragged, .init(x: 550, y: press.y)))
        _ = controller.tearOutSource(operationID: op, tabID: 1, action: "claim")
        XCTAssertNil(ghost.layer?.animation(forKey: "radius.tearOutGlassReturn"))
      }
    }
  }

  func testReturningGlassMovesFromPreviewWithFullOpacityAndCanReliftMidAnimation() throws {
    for reducedMotion in [false, true] { for split in [false, true] {
      try withDrag(split: split) { controller, source, press, intents in
        let op = try operation(intents())
        _ = controller.tearOutSource(operationID: op, tabID: 1, action: "claim")
        source.mouseDragged(with: event(.leftMouseDragged, press))
        let ghost = try XCTUnwrap(descendants(source.window!.contentView!).first {
          !$0.hitTestingEnabled && $0.item.tabIds.contains(1)
        })
        ghost.motionConfiguration = .radiusDefaults.respectingReducedMotion(reducedMotion)
        let model = ghost.frame
        let position = try XCTUnwrap(controller.tearOutSource(operationID: op, tabID: 1, action: "position"))
        let rect = try XCTUnwrap(position["tabRect"] as? [String: CGFloat])
        let from = CGRect(x: try XCTUnwrap(rect["x"]) + 120,
          y: try XCTUnwrap(rect["y"]) - 20, width: 210, height: 140)
        _ = controller.tearOutSource(operationID: op, tabID: 1, action: "release", returnFromRect: from)
        XCTAssertFalse(ghost.isHidden)
        XCTAssertEqual(ghost.layer?.opacity, 1)
        XCTAssertEqual(ghost.frame, model, "Pointer/slot layout must remain authoritative")
        let animation = ghost.layer?.animation(forKey: "radius.tearOutReturnGeometry") as? CABasicAnimation
        if reducedMotion { XCTAssertNil(animation) }
        else {
          XCTAssertEqual(try XCTUnwrap(animation).duration,
            RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000)
          XCTAssertEqual(ghost.tearOutPresentationFrame.width, 210)
          XCTAssertEqual(ghost.tearOutPresentationFrame.height, 140)
          XCTAssertEqual(ghost.tearOutPresentationFrame.minX, model.minX + 120, accuracy: 0.001)
          XCTAssertEqual(ghost.tearOutPresentationFrame.minY, model.minY - 20, accuracy: 0.001)
        }
        source.mouseDragged(with: event(.leftMouseDragged, .init(x: 550, y: press.y)))
        let claim = try XCTUnwrap(controller.tearOutSource(operationID: op, tabID: 1, action: "claim"))
        let claimedRect = try XCTUnwrap(claim["tabRect"] as? [String: CGFloat])
        XCTAssertEqual(claimedRect["width"], reducedMotion ? model.width : 210)
        XCTAssertTrue(ghost.isHidden)
        XCTAssertNil(ghost.layer?.animation(forKey: "radius.tearOutReturnGeometry"))
      }
    } }
  }

  func testSidewaysRowStaysLockedAcrossDetachBoundaryUntilHandoff() throws {
    for grouped in [false, true] {
    for split in [false, true] {
    try withDrag(grouped: grouped, split: split, startDetached: false) { controller, source, press, intents in
      var previous: CGRect?
      for x in stride(from: press.x + 10, through: 500, by: 5) {
        source.mouseDragged(with: event(.leftMouseDragged, .init(x: x, y: press.y)))
        let frame = try XCTUnwrap(controller.debugDragGhostFrame)
        if let previous {
          XCTAssertEqual(frame.minX, previous.minX, accuracy: 0.001,
            "The sidebar row must not slide horizontally before native ownership handoff")
          XCTAssertEqual(frame.size, previous.size)
        }
        previous = frame
      }
      XCTAssertEqual(controller.debugDragPlacement, .tearout)
      XCTAssertEqual(intents().filter { $0["phase"] as? String == "begin" }.count, 1)
    }
    }
    }
  }

  func testDetachUsesTheExistingThresholdAndReentryRestoresTheColumn() throws {
    try withDrag(startDetached: false) { controller, source, press, intents in
      let edge = controller.debugSidebarFrameInRoot.maxX
      let threshold = RadiusTabInteractionPolicy.radius.tearOutDistance
      for x in [edge - 1, edge, edge + threshold] {
        source.mouseDragged(with: event(.leftMouseDragged, .init(x: x, y: press.y)))
        XCTAssertNotEqual(controller.debugDragPlacement, .tearout)
        XCTAssertEqual(intents().filter { $0["phase"] as? String == "begin" }.count, 1)
        let op = try operation(intents())
        XCTAssertEqual(controller.tearOutSource(operationID: op, tabID: 1, action: "position")?["docked"] as? Bool, true)
        XCTAssertNil(controller.tearOutSource(operationID: op, tabID: 1, action: "claim"))
      }
      let attached = try XCTUnwrap(controller.debugDragGhostFrame)
      source.mouseDragged(with: event(.leftMouseDragged, .init(x: edge + threshold + 1, y: press.y)))
      XCTAssertEqual(controller.debugDragPlacement, .tearout)
      XCTAssertEqual(controller.debugDragGhostFrame, attached)
      source.mouseDragged(with: event(.leftMouseDragged, .init(x: edge - 2, y: press.y)))
      XCTAssertNotEqual(controller.debugDragPlacement, .tearout)
      XCTAssertEqual(controller.debugDragGhostFrame, attached)
      XCTAssertFalse(intents().contains { $0["phase"] as? String == "cancel" })
      source.mouseUp(with: event(.leftMouseUp, .init(x: edge - 2, y: press.y)))
      XCTAssertEqual(intents().filter { $0["phase"] as? String == "cancel" }.count, 1)
    }
  }

  func testEitherSplitSegmentDragsOneIntactCollectionThroughReturnAndRelease() throws {
    for tabID in [1, 3] { for grouped in [false, true] {
    try withDrag(grouped: grouped, split: true, draggedTabID: tabID) { controller, source, press, intents in
      let op = try operation(intents())
      XCTAssertEqual(intents().last(where: { $0["phase"] as? String == "begin" })?["tabId"] as? Int, tabID)
      XCTAssertEqual(controller.debugDragGhostItem?.tabIds, [1, 3])
      XCTAssertEqual(controller.debugDragGhostItem?.segments.map(\.tabId), [1, 3])
      XCTAssertNotNil(controller.tearOutSource(operationID: op, tabID: tabID, action: "capture"))
      XCTAssertNotNil(controller.tearOutSource(operationID: op, tabID: tabID, action: "claim"))
      XCTAssertTrue(controller.debugDragGhostHidden)
      let content = try XCTUnwrap(source.window?.contentView)
      @MainActor func assertNoVisibleSplitCopy() {
        let copies = descendants(content).filter { $0.item.kind != .groupHeader && !$0.item.tabIds.isEmpty && !$0.item.tabIds.allSatisfy { $0 == 2 } }
        XCTAssertFalse(copies.contains { !$0.isHidden && ($0.layer?.opacity ?? 1) > 0 },
          "The external preview owns the complete split, not just the pressed segment")
        XCTAssertFalse(copies.contains { $0.item.tabIds == [1] || $0.item.tabIds == [3] },
          "A split drag must not manufacture a residual row")
      }
      assertNoVisibleSplitCopy()
      source.mouseDragged(with: event(.leftMouseDragged, press))
      XCTAssertEqual(controller.debugDragGhostItem?.tabIds, [1, 3])
      XCTAssertEqual(controller.tearOutSource(operationID: op, tabID: tabID, action: "position")?["docked"] as? Bool, true)
      assertNoVisibleSplitCopy()
      source.mouseUp(with: event(.leftMouseUp, press))
      XCTAssertFalse(intents().contains { $0["phase"] as? String == "commit" })
      for reorder in intents().filter({ $0["action"] as? String == "reorder-tab" }) {
        XCTAssertEqual(reorder["tabIds"] as? [Int], [1, 3])
      }
      assertNoVisibleSplitCopy()
      XCTAssertNotNil(controller.tearOutSource(operationID: op, tabID: tabID, action: "release"))
      let visible = descendants(content).filter { $0.item.kind != .groupHeader && !$0.isHidden && ($0.layer?.opacity ?? 1) > 0 && $0.item.tabIds == [1, 3] }
      XCTAssertEqual(visible.count, 1)
      XCTAssertEqual(visible.first?.item.segments.map(\.tabId), [1, 3])
    }
    }}
  }

  func testClaimedReentryAndReliftKeepOneMorphOwner() throws {
    try withDrag { controller, source, press, intents in
      let first = try operation(intents())
      XCTAssertNotNil(controller.tearOutSource(operationID: first, tabID: 1, action: "claim"))
      source.mouseDragged(with: event(.leftMouseDragged, press))
      XCTAssertNotEqual(controller.debugDragPlacement, .tearout)
      XCTAssertTrue(controller.debugDragGhostHidden)
      XCTAssertNil(controller.tearOutSource(operationID: first, tabID: 1, action: "claim"))
      XCTAssertEqual(controller.tearOutSource(operationID: first, tabID: 1, action: "position")?["docked"] as? Bool, true)
      XCTAssertFalse(intents().contains { $0["phase"] as? String == "cancel" })
      source.mouseDragged(with: event(.leftMouseDragged, .init(x: 960, y: press.y)))
      let second = try operation(intents())
      XCTAssertEqual(first, second)
      XCTAssertEqual(intents().filter { $0["phase"] as? String == "begin" }.count, 1)
      XCTAssertNil(controller.tearOutSource(operationID: second, tabID: 1, action: "claim"))
      XCTAssertEqual(controller.tearOutSource(operationID: first, tabID: 1, action: "position")?["docked"] as? Bool, false)
      XCTAssertTrue(controller.debugDragGhostHidden, "Reversing a morph cannot resurrect the source")
    }
  }

  func testDropDuringReturnRetainsSourceUntilNativeAnimationReleasesIt() throws {
    for pinned in [false, true] {
      try withDrag(pinned: pinned) { controller, source, press, intents in
        let op = try operation(intents())
        XCTAssertNotNil(controller.tearOutSource(operationID: op, tabID: 1, action: "claim"))
        source.mouseDragged(with: event(.leftMouseDragged, press))
        source.mouseUp(with: event(.leftMouseUp, press))
        XCTAssertEqual(intents().filter { $0["phase"] as? String == "cancel" }.count, 1)
        XCTAssertFalse(intents().contains { $0["phase"] as? String == "commit" })
        let finishing = try XCTUnwrap(controller.tearOutSource(operationID: op, tabID: 1, action: "position"))
        XCTAssertEqual(finishing["docked"] as? Bool, true)
        XCTAssertNil(controller.tearOutSource(operationID: op, tabID: 1, action: "claim"))
        XCTAssertEqual(source.layer?.opacity, 0, "Mouse-up must not reveal the row under a morphing preview")
        XCTAssertNotNil(controller.tearOutSource(operationID: op, tabID: 1, action: "release"))
        XCTAssertEqual(source.layer?.opacity, 1)
        XCTAssertNil(controller.tearOutSource(operationID: op, tabID: 1, action: "position"))
      }
    }
  }

  func testQuickReturnToDifferentRowEmitsReorderWhilePreviewStillOwnsSource() throws {
    for split in [false, true] { for claimed in [false, true] {
      try withDrag(split: split) { controller, source, _, intents in
        let op = try operation(intents())
        if claimed { XCTAssertNotNil(controller.tearOutSource(operationID: op, tabID: 1, action: "claim")) }
        let root = try XCTUnwrap(source.window?.contentView)
        let neighbor = try XCTUnwrap(descendants(root).first { $0.item.tabIds == [2] })
        let target = neighbor.convert(CGPoint(x: 20, y: neighbor.bounds.height - 2), to: nil)
        source.mouseDragged(with: event(.leftMouseDragged, target))
        // No release receipt or run-loop delay between reentry and mouse-up.
        source.mouseUp(with: event(.leftMouseUp, target))
        let reorders = intents().filter { $0["action"] as? String == "reorder-tab" }
        XCTAssertEqual(reorders.count, 1)
        let reorder = try XCTUnwrap(reorders.first)
        XCTAssertEqual(reorder["tabIds"] as? [Int], split ? [1, 3] : [1])
        XCTAssertEqual(reorder["targetTabId"] as? Int, 2)
        XCTAssertEqual(reorder["targetPosition"] as? String, "after")
        let cancel = try XCTUnwrap(intents().firstIndex { $0["phase"] as? String == "cancel" })
        let commit = try XCTUnwrap(intents().firstIndex { $0["action"] as? String == "reorder-tab" })
        XCTAssertLessThan(cancel, commit, "Retire preview before emitting the semantic move")
        if claimed {
          XCTAssertNotNil(controller.tearOutSource(operationID: op, tabID: 1, action: "release"))
          XCTAssertEqual(intents().filter { $0["action"] as? String == "reorder-tab" }.count, 1)
        }
      }
    } }
  }

  func testUnclaimedReentryRetainsSplitTargetsButCannotClaimUntilRelift() throws {
    try withDrag { controller, source, press, intents in
      let old = try operation(intents())
      source.mouseDragged(with: event(.leftMouseDragged, press))
      XCTAssertNil(controller.tearOutSource(operationID: old, tabID: 1, action: "claim"))
      XCTAssertEqual(controller.tearOutSource(operationID: old, tabID: 1, action: "position")?["docked"] as? Bool, true)
      XCTAssertFalse(controller.debugDragGhostHidden)
      source.mouseDragged(with: event(.leftMouseDragged, .init(x: 960, y: press.y)))
      let current = try operation(intents())
      XCTAssertEqual(old, current)
      XCTAssertNotNil(controller.tearOutSource(operationID: current, tabID: 1, action: "claim"))
      XCTAssertTrue(controller.debugDragGhostHidden)
    }
  }

  func testLateReturnCompletionCannotRevealANewDragOfTheSameTab() throws {
    try withDrag { controller, source, press, intents in
      let old = try operation(intents())
      XCTAssertNotNil(controller.tearOutSource(operationID: old, tabID: 1, action: "claim"))
      source.mouseDragged(with: event(.leftMouseDragged, press))
      source.mouseUp(with: event(.leftMouseUp, press))
      source.mouseDown(with: event(.leftMouseDown, press))
      source.mouseDragged(with: event(.leftMouseDragged, .init(x: 960, y: press.y)))
      let current = try operation(intents())
      XCTAssertNotEqual(old, current)
      XCTAssertNotNil(controller.tearOutSource(operationID: current, tabID: 1, action: "claim"))
      XCTAssertNotNil(controller.tearOutSource(operationID: old, tabID: 1, action: "release"))
      XCTAssertTrue(controller.debugDragGhostHidden)
      XCTAssertEqual(source.layer?.opacity, 0)
    }
  }

  func testEscapeKeepsClaimedSourceHiddenUntilReturnCompletes() throws {
    try withDrag { controller, source, _, intents in
      let op = try operation(intents())
      XCTAssertNotNil(controller.tearOutSource(operationID: op, tabID: 1, action: "claim"))
      let escape = try XCTUnwrap(NSEvent.keyEvent(with: .keyDown, location: .zero,
        modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil,
        characters: "\u{1b}", charactersIgnoringModifiers: "\u{1b}", isARepeat: false, keyCode: 53))
      source.keyDown(with: escape)
      XCTAssertEqual(intents().filter { $0["phase"] as? String == "cancel" }.count, 1)
      XCTAssertEqual(source.layer?.opacity, 0)
      XCTAssertNotNil(controller.tearOutSource(operationID: op, tabID: 1, action: "release"))
      XCTAssertEqual(source.layer?.opacity, 1)
    }
  }

  func testLateUnclaimedPreviewCannotTakeOwnershipFromANewDrag() throws {
    try withDrag { controller, source, press, intents in
      let old = try operation(intents())
      source.mouseUp(with: event(.leftMouseUp, .init(x: 940, y: press.y)))
      XCTAssertNotNil(controller.tearOutSource(operationID: old, tabID: 1, action: "position"))
      source.mouseDown(with: event(.leftMouseDown, press))
      source.mouseDragged(with: event(.leftMouseDragged, .init(x: 960, y: press.y)))
      let current = try operation(intents())
      XCTAssertNotEqual(old, current)
      XCTAssertNil(controller.tearOutSource(operationID: old, tabID: 1, action: "claim"))
      XCTAssertEqual(controller.debugDragSessionID, current)
      XCTAssertEqual(controller.debugDragArtifact, .sidebarRow)
      XCTAssertNotNil(controller.tearOutSource(operationID: current, tabID: 1, action: "claim"))
      XCTAssertNotNil(controller.tearOutSource(operationID: old, tabID: 1, action: "release"))
      XCTAssertEqual(controller.debugDragSessionID, current)
      XCTAssertEqual(controller.debugDragArtifact, .floatingWindow)
      XCTAssertTrue(controller.debugDragGhostHidden)
    }
  }

  func testMouseUpBeforeAllocationPreservesSourceForOneHandoffAndOneCommit() throws {
    try withDrag { controller, source, press, intents in
      let op = try operation(intents())
      source.mouseUp(with: event(.leftMouseUp, .init(x: 940, y: press.y)))
      let commits = intents().filter { $0["phase"] as? String == "commit" }
      XCTAssertEqual(commits.count, 1)
      XCTAssertNotNil(controller.tearOutSource(operationID: op, tabID: 1, action: "capture"))
      XCTAssertNotNil(controller.tearOutSource(operationID: op, tabID: 1, action: "claim"))
      XCTAssertNil(controller.tearOutSource(operationID: op, tabID: 1, action: "claim"))
      XCTAssertNotNil(controller.tearOutSource(operationID: op, tabID: 1, action: "release"))
      XCTAssertNil(controller.tearOutSource(operationID: op, tabID: 1, action: "claim"))
      XCTAssertFalse(intents().contains { $0["action"] as? String == "reorder-tab" })
    }
  }
}
