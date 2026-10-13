import CoreGraphics
import Foundation
import XCTest

@testable import RadiusNativeTabs

final class RadiusNativeSplitMenuTests: XCTestCase {
  func testNativeProjectionExcludesTheCompleteSourceSplitAndPreservesNativeOrder() throws {
    let state = RadiusNativeBrowserShellState(
      revision: 17,
      nativeRevision: 13,
      nativeLayoutRevision: 5,
      shellId: "native-split-menu-projection",
      dark: true,
      activeTabId: 2,
      nativeSplitControlEnabled: true,
      tabs: [
        .init(tabId: 1, title: "First", url: "https://first.test"),
        .init(tabId: 2, title: "Source", url: "https://source.test"),
        .init(tabId: 3, title: "Partner", url: "https://partner.test"),
        .init(
          tabId: 4,
          title: "Target",
          url: "https://target.test",
          favicons: ["data:image/png;base64,dGFyZ2V0"]
        ),
      ],
      splitLayout: .init(
        slots: [
          .init(
            id: "slot-split",
            root: .split(
              id: "split-root",
              axis: .horizontal,
              children: [
                .leaf(id: "cell-source", tabId: 2),
                .leaf(id: "cell-partner", tabId: 3),
              ],
              sizes: [0.5, 0.5]
            )
          ),
          .init(id: "slot-first", root: .leaf(id: "cell-first", tabId: 1)),
          .init(id: "slot-target", root: .leaf(id: "cell-target", tabId: 4)),
        ],
        activeSlotId: "slot-split",
        focusedCellId: "cell-source"
      )
    )

    let request = try XCTUnwrap(RadiusNativeSplitMenuProjection.request(
      state: state,
      sourceTabId: 2,
      sourceCellId: "cell-source",
      includeCommands: true
    ))

    XCTAssertEqual(request.tabs.map(\.tabId), [1, 4])
    XCTAssertEqual(request.tabs.last?.faviconDataUri, "data:image/png;base64,dGFyZ2V0")
    XCTAssertEqual(request.appearance, "dark")
    XCTAssertEqual(request.sourceTabId, 2)
    XCTAssertEqual(request.sourceCellId, "cell-source")
    XCTAssertEqual(
      request.commands.map(\.action),
      [.moveTabLeft, .moveTabRight, .newTab, .addRightSplit, .addLeftSplit, .separateTabFromSplit]
    )
    XCTAssertFalse(request.commands[0].enabled)
    XCTAssertTrue(request.commands[1].enabled)
    XCTAssertTrue(request.commands[2].separatorBefore)
  }

  func testNativeProjectionRejectsAStaleCellIdentity() {
    let state = RadiusNativeBrowserShellState(
      shellId: "native-split-menu-stale-cell",
      activeTabId: 2,
      nativeSplitControlEnabled: true,
      tabs: [.init(tabId: 2, title: "Source")],
      splitLayout: .init(
        slots: [.init(id: "slot-source", root: .leaf(id: "cell-source", tabId: 2))],
        activeSlotId: "slot-source",
        focusedCellId: "cell-source"
      )
    )

    XCTAssertNil(RadiusNativeSplitMenuProjection.request(
      state: state,
      sourceTabId: 2,
      sourceCellId: "stale-cell",
      includeCommands: true
    ))
  }

  func testRequestPreservesCommandAndTabOrderWhileBoundingDirectRows() throws {
    let tabs = (1...14).map { index in
      """
      {
        "tabId": \(index),
        "title": "Tab \(index)",
        "url": "https://example.com/\(index)",
        "faviconDataUri": null,
        "active": false
      }
      """
    }.joined(separator: ",")
    let data = """
      {
        "anchorRect": { "x": 948, "y": 12, "width": 24, "height": 24 },
        "coordinateSpace": "view",
        "sourceCellId": "cell-7",
        "sourceTabId": 7,
        "tabs": [\(tabs)],
        "placement": "below",
        "sectionTitle": "SPLIT WITH TAB",
        "includeNewTabItem": false,
        "commands": [
          { "action": "new-tab", "label": "New Tab", "enabled": true, "separatorBefore": false },
          { "action": "add-right-split", "label": "Add Right Split", "enabled": true, "separatorBefore": true }
        ],
        "appearance": "dark"
      }
      """.data(using: .utf8)!

    let request = try JSONDecoder().decode(RadiusNativeSplitMenuRequest.self, from: data)

    XCTAssertEqual(request.tabs.count, 14)
    XCTAssertEqual(request.sourceCellId, "cell-7")
    XCTAssertEqual(request.sourceTabId, 7)
    XCTAssertEqual(request.commands.map(\.action), [.newTab, .addRightSplit])
    XCTAssertEqual(
      RadiusNativeSplitMenuPresentation.directTabs(request.tabs).map(\.tabId),
      Array(1...12)
    )
    XCTAssertEqual(
      RadiusNativeSplitMenuPresentation.overflowTabs(request.tabs).map(\.tabId),
      [13, 14]
    )
  }

  func testDisplayTitleUsesTitleHostURLAndUntitledFallbacks() throws {
    let data = """
      {
        "anchorRect": { "x": 0, "y": 0, "width": 24, "height": 24 },
        "tabs": [
          { "tabId": 1, "title": "Named", "url": "https://named.test" },
          { "tabId": 2, "title": "", "url": "https://host.test/path" },
          { "tabId": 3, "title": "", "url": "radius://newtab" },
          { "tabId": 4, "title": "", "url": "" }
        ]
      }
      """.data(using: .utf8)!

    let request = try JSONDecoder().decode(RadiusNativeSplitMenuRequest.self, from: data)
    XCTAssertEqual(
      request.tabs.map(\.displayTitle),
      [
        "Named", "host.test", "newtab", "Untitled",
      ])
  }

  func testPlacementMatchesTheExistingNativeMenuContract() {
    let anchor = CGRect(x: 948, y: 12, width: 24, height: 24)
    XCTAssertEqual(
      RadiusNativeSplitMenuPresentation.menuOrigin(
        localAnchorRect: anchor,
        placement: "below",
        sourceViewFlipped: false
      ),
      CGPoint(x: 718, y: 8)
    )
    XCTAssertEqual(
      RadiusNativeSplitMenuPresentation.menuOrigin(
        localAnchorRect: anchor,
        placement: "left",
        sourceViewFlipped: false
      ),
      CGPoint(x: 948, y: 8)
    )
    XCTAssertEqual(
      RadiusNativeSplitMenuPresentation.menuOrigin(
        localAnchorRect: CGRect(x: 0, y: 0, width: 24, height: 24),
        placement: "below",
        sourceViewFlipped: true
      ),
      CGPoint(x: -230, y: 28)
    )
  }

  func testResponseEncodesTheSharedSemanticAction() throws {
    let response = RadiusNativeSplitMenuResponse(action: .select, tabId: 42)
    let object = try XCTUnwrap(
      JSONSerialization.jsonObject(with: JSONEncoder().encode(response)) as? [String: Any]
    )
    XCTAssertEqual(object["action"] as? String, "select")
    XCTAssertEqual(object["tabId"] as? Int, 42)
  }
}
