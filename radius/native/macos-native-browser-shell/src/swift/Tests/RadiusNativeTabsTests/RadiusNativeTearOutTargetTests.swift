import CoreGraphics
import XCTest
@testable import RadiusNativeTabs

final class RadiusNativeTearOutTargetTests: XCTestCase {
  private func descendants<T: NSView>(of type: T.Type, in root: NSView) -> [T] {
    root.subviews.flatMap { view -> [T] in
      let match = (view as? T).map { [$0] } ?? []
      return match + descendants(of: type, in: view)
    }
  }

  func testEnterAndUpdateKeepOneSessionAndPreserveDraggedIdentity() throws {
    let enter = try decodeEvent("""
      {
        "action": "enter",
        "previewSessionId": "preview-1",
        "insertionIndex": 1,
        "slotSizePx": 32,
        "cursorScreenX": 440,
        "cursorScreenY": 210,
        "orientation": "vertical",
        "tab": {
          "active": true,
          "favicon": "data:image/png;base64,AA==",
          "tabId": 42,
          "title": "Radius",
          "url": "https://radius.test"
        }
      }
      """)

    let preview = try XCTUnwrap(RadiusNativeTearOutTargetPreview(event: enter))
    XCTAssertEqual(preview.previewSessionId, "preview-1")
    XCTAssertEqual(preview.displayTabId, 42)
    XCTAssertEqual(preview.displayTitle, "Radius")
    XCTAssertEqual(preview.slotSize, 32)

    let update = try decodeEvent("""
      {
        "action": "update",
        "previewSessionId": "preview-1",
        "insertionIndex": 2,
        "slotSizePx": 34,
        "cursorScreenX": 440,
        "cursorScreenY": 278,
        "orientation": "vertical"
      }
      """)
    let updated = try XCTUnwrap(preview.updating(with: update))
    XCTAssertEqual(updated.insertionIndex, 2)
    XCTAssertEqual(updated.slotSize, 34)
    XCTAssertEqual(updated.cursorScreenY, 278)
    XCTAssertEqual(updated.displayTabId, 42)
    XCTAssertEqual(updated.displayTitle, "Radius")
  }

  func testPreviewRejectsHorizontalTargetsAndEmptyGroups() throws {
    let horizontal = try decodeEvent("""
      {
        "action": "enter",
        "previewSessionId": "preview-1",
        "insertionIndex": 0,
        "slotSizePx": 32,
        "cursorScreenX": 100,
        "cursorScreenY": 100,
        "orientation": "horizontal",
        "tab": {
          "active": false,
          "tabId": 1,
          "title": "Tab",
          "url": "https://radius.test"
        }
      }
      """)
    XCTAssertNil(RadiusNativeTearOutTargetPreview(event: horizontal))

    let emptyGroup = try decodeEvent("""
      {
        "action": "enter",
        "previewSessionId": "preview-2",
        "insertionIndex": 0,
        "slotSizePx": 32,
        "cursorScreenX": 100,
        "cursorScreenY": 100,
        "orientation": "vertical",
        "group": { "name": "Empty", "tabs": [] }
      }
      """)
    XCTAssertNil(RadiusNativeTearOutTargetPreview(event: emptyGroup))
  }

  func testProjectionCreatesOneGapWithoutMutatingCanonicalRows() {
    let slots = [
      RadiusNativeTearOutTargetRow(
        id: "tab:1",
        frame: CGRect(x: 8, y: 100, width: 230, height: 32)
      ),
      RadiusNativeTearOutTargetRow(
        id: "tab:2",
        frame: CGRect(x: 8, y: 134, width: 230, height: 32)
      ),
      RadiusNativeTearOutTargetRow(
        id: "tab:3",
        frame: CGRect(x: 8, y: 168, width: 230, height: 32)
      ),
    ]

    let projection = RadiusNativeTearOutTargetProjectionEngine.project(
      slots: slots,
      rows: slots,
      insertionIndex: 1,
      slotSize: 32,
      rowSpacing: 2,
      pointerY: 150,
      fallbackFrame: CGRect(x: 8, y: 100, width: 230, height: 32)
    )

    XCTAssertEqual(projection.gap, 34)
    XCTAssertEqual(projection.insertionY, 134)
    XCTAssertEqual(projection.rowFrames["tab:1"], slots[0].frame)
    XCTAssertEqual(
      projection.rowFrames["tab:2"],
      slots[1].frame.offsetBy(dx: 0, dy: 34)
    )
    XCTAssertEqual(
      projection.rowFrames["tab:3"],
      slots[2].frame.offsetBy(dx: 0, dy: 34)
    )
    XCTAssertEqual(projection.ghostFrame, CGRect(x: 8, y: 134, width: 230, height: 32))
    XCTAssertEqual(slots[1].frame, CGRect(x: 8, y: 134, width: 230, height: 32))
  }

  func testTargetLayoutEncodesStableSplitMembership() throws {
    let layout = RadiusNativeTearOutTargetLayout(
      tabBarRect: CGRect(x: 0, y: 132, width: 248, height: 210),
      slots: [
        RadiusNativeTearOutTargetSlot(
          tabId: 7,
          tabIds: [7, 8],
          rect: CGRect(x: 8, y: 132, width: 238, height: 32)
        )
      ]
    )
    let data = try JSONEncoder().encode(layout)
    let object = try XCTUnwrap(
      JSONSerialization.jsonObject(with: data) as? [String: Any]
    )
    XCTAssertEqual(object["orientation"] as? String, "vertical")
    let slots = try XCTUnwrap(object["slots"] as? [[String: Any]])
    XCTAssertEqual(slots.first?["tabId"] as? Int, 7)
    XCTAssertEqual(slots.first?["tabIds"] as? [Int], [7, 8])
  }

  @MainActor
  func testControllerOwnsTargetGapGhostAndCleanup() throws {
    _ = NSApplication.shared
    let window = NSWindow(
      contentRect: CGRect(x: 80, y: 120, width: 900, height: 700),
      styleMask: [.borderless],
      backing: .buffered,
      defer: false
    )
    let sourceView = NSView(frame: window.contentView?.bounds ?? .zero)
    window.contentView?.addSubview(sourceView)
    var geometries: [RadiusNativeBrowserGeometry] = []
    let controller = RadiusNativeBrowserShellController(
      sourceView: sourceView,
      state: RadiusNativeBrowserShellState(
        shellId: "tearout-target-controller",
        activeTabId: 1,
        tabs: [
          RadiusNativeTab(tabId: 1, title: "One", active: true),
          RadiusNativeTab(tabId: 2, title: "Two"),
          RadiusNativeTab(tabId: 3, title: "Three"),
        ]
      ),
      intentHandler: { _ in },
      geometryHandler: { geometries.append($0) }
    )
    controller.debugSetReducedMotion(true)
    XCTAssertTrue(controller.attach())
    window.contentView?.layoutSubtreeIfNeeded()

    let contentView = try XCTUnwrap(window.contentView)
    let targetLayout = try XCTUnwrap(geometries.last?.tearOutTargetLayout)
    XCTAssertEqual(targetLayout.orientation, "vertical")
    XCTAssertEqual(targetLayout.slots.count, 3)
    let expectedGap = targetLayout.slots[1].rect.y - targetLayout.slots[0].rect.y
    let targetRow = try XCTUnwrap(
      descendants(of: RadiusNativeTabRowView.self, in: contentView)
        .first(where: { $0.item.tabIds == [2] })
    )
    let canonicalFrame = try XCTUnwrap(controller.debugRowFrameInRoot(for: targetRow.item.id))
    let pointInWindow = targetRow.convert(
      CGPoint(x: targetRow.bounds.midX, y: targetRow.bounds.midY),
      to: nil
    )
    let pointOnScreen = window.convertPoint(toScreen: pointInWindow)
    let electronScreenY = (NSScreen.screens.first?.frame.maxY ?? 0) - pointOnScreen.y
    let enter = RadiusNativeTearOutTargetEvent(
      action: .enter,
      previewSessionId: "preview-controller",
      insertionIndex: 1,
      slotSizePx: targetLayout.slots[0].rect.height,
      cursorScreenX: Double(pointOnScreen.x),
      cursorScreenY: Double(electronScreenY),
      orientation: "vertical",
      tab: RadiusNativeTearOutTargetTab(
        active: false,
        favicon: nil,
        tabId: 42,
        title: "Incoming",
        url: "https://incoming.radius"
      ),
      group: nil
    )

    XCTAssertTrue(controller.updateTearOutTarget(enter))
    XCTAssertEqual(controller.debugTearOutTargetPreview?.previewSessionId, "preview-controller")
    XCTAssertNotNil(controller.debugTearOutTargetGhostFrame)
    let incoming = try XCTUnwrap(
      descendants(of: RadiusNativeTabRowView.self, in: contentView)
        .first(where: { $0.item.tabIds == [42] })
    )
    XCTAssertFalse(incoming.item.active, "Drag styling must not select an uncommitted incoming tab")
    let material = try XCTUnwrap(descendants(of: RadiusNativeGlassEffectView.self, in: incoming).first)
    XCTAssertFalse(material.isHidden)
    XCTAssertEqual(incoming.debugBackgroundOpacity, 1)
    let projectedFrame = try XCTUnwrap(
      controller.debugRowFrameInRoot(for: targetRow.item.id)
    )
    XCTAssertEqual(
      projectedFrame.minY,
      canonicalFrame.minY + expectedGap,
      accuracy: 0.001
    )

    let leave = RadiusNativeTearOutTargetEvent(
      action: .leave,
      previewSessionId: "preview-controller",
      insertionIndex: nil,
      slotSizePx: nil,
      cursorScreenX: nil,
      cursorScreenY: nil,
      orientation: nil,
      tab: nil,
      group: nil
    )
    XCTAssertTrue(controller.updateTearOutTarget(leave))
    XCTAssertNil(controller.debugTearOutTargetPreview)
    XCTAssertNil(controller.debugTearOutTargetGhostFrame)
    let restoredFrame = try XCTUnwrap(
      controller.debugRowFrameInRoot(for: targetRow.item.id)
    )
    XCTAssertEqual(
      restoredFrame.minY,
      canonicalFrame.minY,
      accuracy: 0.001
    )
    controller.detach()
  }

  @MainActor
  func testCollapsedControllerPublishesCanonicalTargetAndRevealsWithoutResizingBrowser() throws {
    _ = NSApplication.shared
    let window = NSWindow(
      contentRect: CGRect(x: 80, y: 120, width: 900, height: 700),
      styleMask: [.borderless],
      backing: .buffered,
      defer: false
    )
    let sourceView = NSView(frame: window.contentView?.bounds ?? .zero)
    window.contentView?.addSubview(sourceView)
    let suiteName = "RadiusNativeTearOutTargetTests.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suiteName))
    defer { defaults.removePersistentDomain(forName: suiteName) }
    var geometries: [RadiusNativeBrowserGeometry] = []
    let controller = RadiusNativeBrowserShellController(
      sourceView: sourceView,
      state: RadiusNativeBrowserShellState(
        shellId: "collapsed-tearout-target-controller",
        sidebarCollapsed: true,
        activeTabId: 1,
        singlePaneLayout: RadiusNativeSinglePaneLayout(
          layoutRevision: 4,
          enabled: true,
          targetWebContentsId: 91
        ),
        tabs: [
          RadiusNativeTab(tabId: 1, title: "One", active: true),
          RadiusNativeTab(tabId: 2, title: "Two"),
          RadiusNativeTab(tabId: 3, title: "Three"),
        ]
      ),
      intentHandler: { _ in },
      geometryHandler: { geometries.append($0) },
      sidebarPreferenceStore: RadiusNativeSidebarPreferenceStore(defaults: defaults)
    )
    controller.debugSetReducedMotion(true)
    XCTAssertTrue(controller.attach())
    window.contentView?.layoutSubtreeIfNeeded()

    let initialGeometry = try XCTUnwrap(geometries.last)
    let initialTargetLayout = try XCTUnwrap(initialGeometry.tearOutTargetLayout)
    XCTAssertEqual(initialTargetLayout.slots.count, 3)
    XCTAssertGreaterThanOrEqual(initialTargetLayout.tabBarRect.x, 0)
    XCTAssertLessThanOrEqual(
      initialTargetLayout.tabBarRect.x + initialTargetLayout.tabBarRect.width,
      controller.debugSidebarFrameInRoot.width + RadiusNativeFloatingSidebarBackdrop.windowInset
    )
    XCTAssertGreaterThan(initialTargetLayout.tabBarRect.width, 0)
    XCTAssertNil(initialGeometry.sidebarFrame)
    XCTAssertEqual(try XCTUnwrap(initialGeometry.viewportRect).x, 6, accuracy: 0.001)
    XCTAssertLessThan(controller.debugSidebarFrameInRoot.minX, 0)
    XCTAssertEqual(controller.debugSidebarOpacity, 0, accuracy: 0.001)

    let targetRow = try XCTUnwrap(
      descendants(of: RadiusNativeTabRowView.self, in: try XCTUnwrap(window.contentView))
        .first(where: { $0.item.tabIds == [2] })
    )
    let pointInWindow = targetRow.convert(
      CGPoint(x: targetRow.bounds.midX, y: targetRow.bounds.midY),
      to: nil
    )
    let pointOnScreen = window.convertPoint(toScreen: pointInWindow)
    let electronScreenY = (NSScreen.screens.first?.frame.maxY ?? 0) - pointOnScreen.y
    let enter = RadiusNativeTearOutTargetEvent(
      action: .enter,
      previewSessionId: "collapsed-preview",
      insertionIndex: 1,
      slotSizePx: initialTargetLayout.slots[0].rect.height,
      cursorScreenX: Double(pointOnScreen.x),
      cursorScreenY: Double(electronScreenY),
      orientation: "vertical",
      tab: RadiusNativeTearOutTargetTab(
        active: false,
        favicon: nil,
        tabId: 42,
        title: "Incoming",
        url: "https://incoming.radius"
      ),
      group: nil
    )

    XCTAssertTrue(controller.updateTearOutTarget(enter))
    XCTAssertEqual(controller.debugSidebarFrameInRoot.minX, 6, accuracy: 0.001)
    XCTAssertEqual(controller.debugSidebarOpacity, 1, accuracy: 0.001)
    let revealedGeometry = try XCTUnwrap(geometries.last)
    XCTAssertNil(revealedGeometry.sidebarFrame)
    XCTAssertEqual(revealedGeometry.viewportRect, initialGeometry.viewportRect)
    XCTAssertEqual(revealedGeometry.tearOutTargetLayout?.tabBarRect, initialTargetLayout.tabBarRect)
    XCTAssertEqual(revealedGeometry.tearOutTargetLayout?.slots, initialTargetLayout.slots)
    XCTAssertGreaterThanOrEqual(try XCTUnwrap(controller.debugTearOutTargetGhostFrame).minX, 0)

    XCTAssertTrue(
      controller.updateTearOutTarget(
        RadiusNativeTearOutTargetEvent(
          action: .leave,
          previewSessionId: "collapsed-preview",
          insertionIndex: nil,
          slotSizePx: nil,
          cursorScreenX: nil,
          cursorScreenY: nil,
          orientation: nil,
          tab: nil,
          group: nil
        )
      )
    )
    XCTAssertLessThan(controller.debugSidebarFrameInRoot.minX, 0)
    XCTAssertEqual(controller.debugSidebarOpacity, 0, accuracy: 0.001)
    XCTAssertNil(controller.debugTearOutTargetGhostFrame)
    XCTAssertNotNil(geometries.last?.tearOutTargetLayout)
    controller.detach()
  }

  private func decodeEvent(_ json: String) throws -> RadiusNativeTearOutTargetEvent {
    try JSONDecoder().decode(
      RadiusNativeTearOutTargetEvent.self,
      from: Data(json.utf8)
    )
  }
}
