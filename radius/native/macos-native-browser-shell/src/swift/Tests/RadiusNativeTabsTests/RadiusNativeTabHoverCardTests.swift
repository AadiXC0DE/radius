import AppKit
import CoreGraphics
import Foundation
import XCTest

@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeTabHoverCardTests: XCTestCase {
  func testRequestSanitizesRowsAndDerivesNativeActionOrder() throws {
    let data = """
      {
        "anchorRect": { "x": 30, "y": 80, "width": 180, "height": 32 },
        "coordinateSpace": "screen",
        "title": "Source",
        "url": "https://source.test/path",
        "host": "source.test",
        "pinned": true,
        "showChatAction": false,
        "showBookmarkAction": true,
        "bookmarkFilled": true,
        "placement": "right",
        "items": [
          { "title": "", "url": "https://first.test", "host": "first.test" },
          { "title": "Diff", "url": "radius://diff", "host": "", "diffStats": { "additions": -3, "deletions": 8 } }
        ]
      }
      """.data(using: .utf8)!

    let request = try JSONDecoder().decode(RadiusNativeTabHoverCardRequest.self, from: data)

    XCTAssertEqual(request.coordinateSpace, "screen")
    XCTAssertEqual(request.placement, "right")
    XCTAssertEqual(request.items.map(\.displayTitle), ["New Tab", "Diff"])
    XCTAssertEqual(request.items[1].diffStats?.additions, 0)
    XCTAssertEqual(request.items[1].diffStats?.deletions, 8)
    XCTAssertEqual(
      RadiusNativeTabHoverCardPresentation.actionSpecs(
        pinned: request.pinned,
        bookmarkFilled: request.bookmarkFilled,
        showBookmarkAction: request.showBookmarkAction,
        showChatAction: request.showChatAction
      ),
      [
        .init(id: "pin", symbolName: "pin.slash", tooltip: "Unpin tab"),
        .init(id: "bookmark", symbolName: "bookmark.fill", tooltip: "Bookmarked"),
        .init(id: "split", symbolName: "rectangle.split.2x1", tooltip: "Split tab"),
      ]
    )
  }

  func testPanelGeometryMatchesTheLegacyRightAndBelowContracts() {
    let anchor = CGRect(x: 100, y: 500, width: 180, height: 32)
    let card = CGSize(width: 186, height: 82)
    let host = CGRect(x: 0, y: 0, width: 1_000, height: 800)

    XCTAssertEqual(
      RadiusNativeTabHoverCardPresentation.panelFrame(
        anchorScreenRect: anchor,
        cardSize: card,
        hostWindowFrame: host,
        placement: "right"
      ),
      CGRect(x: 286, y: 450, width: 186, height: 82)
    )
    XCTAssertEqual(
      RadiusNativeTabHoverCardPresentation.panelFrame(
        anchorScreenRect: anchor,
        cardSize: card,
        hostWindowFrame: host,
        placement: "below"
      ),
      CGRect(x: 97, y: 412, width: 186, height: 82)
    )
    XCTAssertEqual(
      RadiusNativeTabHoverCardPresentation.panelFrame(
        anchorScreenRect: CGRect(x: 950, y: 500, width: 40, height: 32),
        cardSize: card,
        hostWindowFrame: host,
        placement: "right"
      ).minX,
      810
    )
  }

  func testEventEncodingMatchesTheExistingBridgeVocabulary() throws {
    let event = RadiusNativeTabHoverCardEvent(
      action: "button-hover-enter",
      buttonId: "split",
      anchorRect: .init(x: 300, y: 200, width: 44, height: 30)
    )
    let object = try XCTUnwrap(
      JSONSerialization.jsonObject(with: JSONEncoder().encode(event)) as? [String: Any]
    )

    XCTAssertEqual(object["action"] as? String, "button-hover-enter")
    XCTAssertEqual(object["buttonId"] as? String, "split")
    XCTAssertEqual((object["anchorRect"] as? [String: Any])?["width"] as? Double, 44)
  }

  func testPanelClampsToWindowAtBottomAndTopEdges() {
    let window = CGRect(x: 200,y: 300,width: 800,height: 600)
    for anchor in [CGRect(x: 250,y: 302,width: 100,height: 30),
                   CGRect(x: 250,y: 1_100,width: 100,height: 30)] {
      let frame = RadiusNativeTabHoverCardPresentation.panelFrame(anchorScreenRect: anchor,
        cardSize: .init(width: 186,height: 580),hostWindowFrame: window,placement: "right")
      XCTAssertTrue(window.contains(frame))
    }
  }

  func testReplacementOwnsNewActionsAndLargePreviewRemainsScrollable() throws {
    let window = NSWindow(contentRect: CGRect(x: 100,y: 100,width: 600,height: 400),
      styleMask: [.titled],backing: .buffered,defer: false)
    defer { window.close() }
    window.isReleasedWhenClosed = false
    let source = NSView(frame: window.contentView!.bounds)
    window.contentView!.addSubview(source)
    let request = try decodeRequest(items: Array(repeating: ["title":"Long split preview","host":"fixture.test","url":"https://fixture.test"],count: 32))
    var old = 0, new = 0
    let session = RadiusNativeTabHoverCardSession(promptId: "replacement",request: request,
      sourceView: source,onEvent: { _ in old += 1 })
    defer { session.dismiss() }
    XCTAssertTrue(session.present())
    XCTAssertTrue(window.frame.contains(try XCTUnwrap(session.debugPanelFrame)))
    let panel = try XCTUnwrap(window.childWindows?.first)
    let scroll = try XCTUnwrap(panel.contentView as? NSScrollView)
    let document = try XCTUnwrap(scroll.documentView)
    XCTAssertGreaterThan(document.bounds.height,scroll.bounds.height)
    XCTAssertTrue(session.replace(with: request,eventHandler: { _ in new += 1 }))
    let button = try XCTUnwrap(document.subviews.first(where: {
      $0.accessibilityIdentifier() == "radius.tab-hover-card.action.pin"
    }))
    XCTAssertTrue(button.accessibilityPerformPress())
    XCTAssertEqual(old,0); XCTAssertEqual(new,1)
  }

  func testSessionAttachesUpdatesAndDetachesAsAChildPanel() throws {
    let window = NSWindow(
      contentRect: CGRect(x: 100, y: 100, width: 900, height: 700),
      styleMask: [.titled],
      backing: .buffered,
      defer: false
    )
    let sourceView = NSView(frame: window.contentView?.bounds ?? .zero)
    window.contentView?.addSubview(sourceView)
    let request = try decodeRequest(items: [
      ["title": "One", "url": "https://one.test", "host": "one.test"],
    ])
    let session = RadiusNativeTabHoverCardSession(
      promptId: "hover-card",
      request: request,
      sourceView: sourceView,
      onEvent: { _ in }
    )

    XCTAssertTrue(session.present())
    XCTAssertTrue(session.debugIsPresented)
    XCTAssertEqual(session.debugActionButtonIDs, ["pin", "bookmark", "split", "comment"])
    let initialHeight = try XCTUnwrap(session.debugPanelFrame?.height)

    let updateData = try JSONSerialization.data(withJSONObject: [
      "title": "One",
      "url": "https://one.test",
      "host": "one.test",
      "items": [
        ["title": "One", "url": "https://one.test", "host": "one.test"],
        ["title": "Two", "url": "https://two.test", "host": "two.test"],
      ],
      "pinned": true,
      "bookmarkFilled": true,
    ])
    let update = try JSONDecoder().decode(RadiusNativeTabHoverCardUpdate.self, from: updateData)
    XCTAssertTrue(session.update(update))
    XCTAssertGreaterThan(try XCTUnwrap(session.debugPanelFrame?.height), initialHeight)

    XCTAssertTrue(session.dismiss())
    XCTAssertFalse(session.debugIsPresented)
    XCTAssertFalse(session.dismiss())
  }

  private func decodeRequest(
    items: [[String: Any]]
  ) throws -> RadiusNativeTabHoverCardRequest {
    let data = try JSONSerialization.data(withJSONObject: [
      "anchorRect": ["x": 20, "y": 40, "width": 180, "height": 32],
      "coordinateSpace": "view",
      "title": "One",
      "url": "https://one.test",
      "host": "one.test",
      "items": items,
      "pinned": false,
      "showChatAction": true,
      "showBookmarkAction": true,
      "bookmarkFilled": false,
      "placement": "right",
    ])
    return try JSONDecoder().decode(RadiusNativeTabHoverCardRequest.self, from: data)
  }
}
