import AppKit
import Foundation
import XCTest

@testable import RadiusNativeTabs

final class RadiusNativeFindInPageTests: XCTestCase {
  @MainActor
  func testSearchFieldOwnsFindNextPreviousAndEscape() {
    let field = RadiusNativeFindInPageTextField(frame: .zero)
    var actions: [String] = []
    field.onNext = { actions.append("next") }
    field.onPrevious = { actions.append("previous") }
    field.onClose = { actions.append("close") }
    func key(_ characters: String, _ code: UInt16, _ flags: NSEvent.ModifierFlags = []) {
      let event = NSEvent.keyEvent(with: .keyDown, location: .zero,
        modifierFlags: flags, timestamp: 0, windowNumber: 0, context: nil,
        characters: characters, charactersIgnoringModifiers: characters,
        isARepeat: false, keyCode: code)!
      XCTAssertTrue(field.performKeyEquivalent(with: event))
    }
    key("g", 5, .command)
    key("G", 5, [.command, .shift])
    key("\r", 36)
    key("\r", 36, .shift)
    key("\u{1b}", 53)
    XCTAssertEqual(actions, ["next", "previous", "next", "previous", "close"])
  }

  func testRequestDecodingAndResultPresentation() throws {
    let request = try JSONDecoder().decode(
      RadiusNativeFindInPageRequest.self,
      from: Data(#"""
      {
        "viewportRect":{"x":246,"y":44,"width":948,"height":750},
        "value":"radius",
        "matchCount":7,
        "activeMatchOrdinal":3,
        "appearance":"dark"
      }
      """#.utf8)
    )

    XCTAssertEqual(request.viewportRect.cgRect, CGRect(x: 246, y: 44, width: 948, height: 750))
    XCTAssertEqual(request.value, "radius")
    XCTAssertEqual(request.appearance, .dark)
    XCTAssertEqual(
      RadiusNativeFindInPagePresentation.resultLabel(
        matchCount: request.matchCount,
        activeMatchOrdinal: request.activeMatchOrdinal
      ),
      "3/7"
    )
    XCTAssertTrue(RadiusNativeFindInPagePresentation.navigationEnabled(
      matchCount: request.matchCount,
      activeMatchOrdinal: request.activeMatchOrdinal
    ))
  }

  func testPanelAnchorsToTheTopTrailingEdgeOfItsViewport() {
    XCTAssertEqual(
      RadiusNativeFindInPagePresentation.panelFrame(
        in: CGRect(x: 246, y: 44, width: 948, height: 750)
      ),
      CGRect(x: 882, y: 56, width: 300, height: 32)
    )
    XCTAssertEqual(
      RadiusNativeFindInPagePresentation.panelFrame(
        in: CGRect(x: 20, y: 30, width: 280, height: 500)
      ),
      CGRect(x: 32, y: 42, width: 300, height: 32)
    )
  }

  func testUnknownResultsStayHiddenUntilChromiumReportsAStableMatch() {
    XCTAssertNil(RadiusNativeFindInPagePresentation.resultLabel(
      matchCount: -1,
      activeMatchOrdinal: -1
    ))
    XCTAssertEqual(RadiusNativeFindInPagePresentation.resultLabel(
      matchCount: 0,
      activeMatchOrdinal: 0
    ), "0/0")
    XCTAssertFalse(RadiusNativeFindInPagePresentation.navigationEnabled(
      matchCount: 0,
      activeMatchOrdinal: 0
    ))
  }
}
