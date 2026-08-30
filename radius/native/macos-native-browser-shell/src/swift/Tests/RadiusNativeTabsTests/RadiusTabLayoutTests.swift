import AppKit
import XCTest
@testable import RadiusNativeTabs

final class RadiusTabLayoutTests: XCTestCase {
  func testLayoutUsesRadiusAsymmetricInsets() {
    let state = RadiusNativeBrowserShellState(
      shellId: "test",
      tabs: [RadiusNativeTab(tabId: 1, title: "One", active: true)]
    )
    let items = RadiusTabLayoutEngine.presentationItems(state: state, contentWidth: 220)

    XCTAssertEqual(items.count, 1)
    XCTAssertEqual(items[0].frame.origin.x, 8)
    XCTAssertEqual(items[0].frame.width, 210)
    XCTAssertEqual(items[0].frame.height, 34)
  }

  func testCollapsedGroupKeepsHeaderAndHidesChildren() {
    let state = RadiusNativeBrowserShellState(
      shellId: "test",
      activeTabId: 2,
      tabs: [
        RadiusNativeTab(tabId: 1, title: "One"),
        RadiusNativeTab(tabId: 2, title: "Two", active: true),
      ],
      tabGroups: [
        RadiusNativeTabGroup(
          id: "group-a",
          name: "Research",
          tabIds: [1, 2],
          collapsed: true
        ),
      ]
    )
    let items = RadiusTabLayoutEngine.presentationItems(state: state, contentWidth: 220)

    XCTAssertEqual(items.map(\.id), ["group:group-a"])
    XCTAssertTrue(items[0].active)
    XCTAssertTrue(items[0].collapsed)
    XCTAssertEqual(items[0].frame.origin.x, 8)
    XCTAssertEqual(items[0].frame.width, 204)
  }

  func testPinnedTabsUseRadiusAutoFitGridBeforeNormalRows() {
    let state = RadiusNativeBrowserShellState(
      shellId: "test",
      tabs: [
        RadiusNativeTab(tabId: 1, title: "One", pinned: true),
        RadiusNativeTab(tabId: 2, title: "Two", pinned: true),
        RadiusNativeTab(tabId: 3, title: "Three", pinned: true),
        RadiusNativeTab(tabId: 4, title: "Four"),
      ]
    )
    let items = RadiusTabLayoutEngine.presentationItems(state: state, contentWidth: 220)

    XCTAssertEqual(
      items.prefix(3).map(\.kind),
      [
        RadiusTabPresentationKind.pinnedTab,
        RadiusTabPresentationKind.pinnedTab,
        RadiusTabPresentationKind.pinnedTab,
      ]
    )
    XCTAssertEqual(items[0].frame, CGRect(x: 8, y: 8, width: 66, height: 40))
    XCTAssertEqual(items[1].frame, CGRect(x: 80, y: 8, width: 66, height: 40))
    XCTAssertEqual(items[2].frame, CGRect(x: 152, y: 8, width: 66, height: 40))
    XCTAssertEqual(items[3].frame.origin.y, 54)
  }

  func testPinnedGroupsAreProjectedBeforeNormalTabs() {
    let state = RadiusNativeBrowserShellState(
      shellId: "test",
      tabs: [
        RadiusNativeTab(tabId: 1, title: "Normal"),
        RadiusNativeTab(tabId: 2, title: "Pinned Group Tab"),
      ],
      tabGroups: [
        RadiusNativeTabGroup(
          id: "pinned-group",
          name: "Pinned Project",
          tabIds: [2],
          pinned: true
        ),
      ]
    )
    let items = RadiusTabLayoutEngine.presentationItems(state: state, contentWidth: 220)

    XCTAssertEqual(items.map(\.id), ["group:pinned-group", "slot:2", "slot:1"])
  }

  func testSplitSlotIsOnePresentationNode() {
    let state = RadiusNativeBrowserShellState(
      shellId: "test",
      activeTabId: 2,
      tabs: [
        RadiusNativeTab(tabId: 1, title: "One"),
        RadiusNativeTab(tabId: 2, title: "Two", active: true),
      ],
      splitLayout: RadiusNativeTabLayout(
        slots: [
          RadiusNativeTabSlot(
            id: "slot-a",
            root: .split(
              id: "split-a",
              axis: .horizontal,
              children: [
                .leaf(id: "cell-a", tabId: 1),
                .leaf(id: "cell-b", tabId: 2),
              ],
              sizes: [0.5, 0.5]
            )
          ),
        ],
        activeSlotId: "slot-a",
        focusedCellId: "cell-b"
      )
    )
    let items = RadiusTabLayoutEngine.presentationItems(state: state, contentWidth: 220)

    XCTAssertEqual(items.count, 1)
    XCTAssertEqual(items[0].tabIds, [1, 2])
    XCTAssertEqual(items[0].title, "One  ·  Two")
    XCTAssertTrue(items[0].active)
  }

  func testMotionPlanPreservesStableIdentityAcrossReorder() {
    let first = RadiusNativeBrowserShellState(
      shellId: "test",
      tabs: [
        RadiusNativeTab(tabId: 1, title: "One"),
        RadiusNativeTab(tabId: 2, title: "Two"),
      ]
    )
    let second = RadiusNativeBrowserShellState(
      shellId: "test",
      tabs: [
        RadiusNativeTab(tabId: 2, title: "Two"),
        RadiusNativeTab(tabId: 1, title: "One"),
      ]
    )
    let before = RadiusTabLayoutEngine.presentationItems(state: first, contentWidth: 220)
    let after = RadiusTabLayoutEngine.presentationItems(state: second, contentWidth: 220)
    let plan = RadiusTabLayoutEngine.motionPlan(previous: before, next: after)

    XCTAssertEqual(plan.count, 2)
    XCTAssertTrue(plan.allSatisfy {
      if case .move = $0 { return true }
      return false
    })
  }

  func testDecoderBackfillsNewMotionAndGeometryFields() throws {
    let data = Data("""
    {
      "shellId":"test",
      "metrics":{"sidebarWidth":240},
      "motion":{"reducedMotion":true}
    }
    """.utf8)
    let state = try JSONDecoder().decode(RadiusNativeBrowserShellState.self, from: data)

    XCTAssertEqual(state.metrics.sidebarWidth, 240)
    XCTAssertEqual(state.metrics.rowHeight, 34)
    XCTAssertEqual(state.metrics.pinnedTileHeight, 40)
    XCTAssertEqual(state.motion.springResponse, 0.30)
    XCTAssertTrue(state.motion.reducedMotion)
  }

  @MainActor
  func testReducedMotionAppliesFrameAndOpacityImmediately() {
    let view = NSView(frame: CGRect(x: 0, y: 0, width: 10, height: 10))
    let coordinator = RadiusTabMotionCoordinator()
    var configuration = RadiusNativeMotionConfiguration.radiusDefaults
    configuration.reducedMotion = true

    coordinator.setFrame(
      CGRect(x: 8, y: 12, width: 120, height: 34),
      for: view,
      key: "test-frame",
      animated: true,
      configuration: configuration
    )
    coordinator.setOpacity(
      0.4,
      for: view,
      key: "test-opacity",
      animated: true,
      configuration: configuration
    )

    XCTAssertEqual(view.frame, CGRect(x: 8, y: 12, width: 120, height: 34))
    XCTAssertEqual(view.alphaValue, 0.4, accuracy: 0.001)
  }
}
