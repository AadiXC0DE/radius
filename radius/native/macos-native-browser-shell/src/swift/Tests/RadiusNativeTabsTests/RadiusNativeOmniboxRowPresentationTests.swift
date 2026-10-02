import XCTest
import AppKit

@testable import RadiusNativeTabs

final class RadiusNativeOmniboxRowPresentationTests: XCTestCase {
  @MainActor
  func testDirectionalSplitActionsFillTheDestinationHalf() {
    for (id, symbol) in [
      ("tabs.split-left", "rectangle.lefthalf.filled"),
      ("tabs.split-right", "rectangle.righthalf.filled"),
      ("tabs.split", "rectangle.split.2x1"),
    ] {
      let presentation = RadiusNativeOmniboxRowPresentation(suggestion: .init(
        id: id, title: "Split", type: "radius-command", actionId: id))
      XCTAssertEqual(presentation.icon, .systemSymbol(symbol))
      XCTAssertNotNil(NSImage(systemSymbolName: symbol, accessibilityDescription: nil), symbol)
    }
  }

  func testSuggestionPayloadDecodesRichChromiumPresentationMetadata() throws {
    let suggestion = try JSONDecoder().decode(
      RadiusNativeOmniboxSuggestion.self,
      from: Data(
        #"{"id":"rich","title":"Fallback","url":"https://radius.test","contentsPrefix":"how to","entityId":"entity","answerType":1,"answerHeadline":"Headline","answerSubhead":"Subhead","actionHints":["Open"],"faviconDataUri":"data:image/png;base64,AAAA"}"#
          .utf8
      )
    )

    XCTAssertEqual(suggestion.contentsPrefix, "how to")
    XCTAssertEqual(suggestion.entityId, "entity")
    XCTAssertEqual(suggestion.answerType, 1)
    XCTAssertEqual(suggestion.answerHeadline, "Headline")
    XCTAssertEqual(suggestion.answerSubhead, "Subhead")
    XCTAssertEqual(suggestion.actionHints, ["Open"])
  }

  func testAnswerAndEntityMetadataDrivePresentation() {
    let answer = RadiusNativeOmniboxRowPresentation(
      suggestion: .init(
        id: "answer",
        title: "Fallback title",
        subtitle: "Fallback subtitle",
        answerType: 1,
        answerHeadline: "42",
        answerSubhead: "The answer"
      ))
    XCTAssertEqual(answer.title, "42")
    XCTAssertEqual(answer.subtitle, "The answer")
    XCTAssertEqual(answer.icon, .systemSymbol("info.circle"))

    let entity = RadiusNativeOmniboxRowPresentation(
      suggestion: .init(
        id: "entity",
        title: "Ada Lovelace",
        entityId: "person:ada"
      ))
    XCTAssertEqual(entity.icon, .systemSymbol("person.crop.square"))
  }

  func testActionButtonsPreserveOriginalIndexesAndSuppressOpenTabAffordance() {
    let presentation = RadiusNativeOmniboxRowPresentation(
      suggestion: .init(
        id: "tab",
        title: "Radius",
        url: "https://radius.test",
        type: "open-tab",
        actionHints: ["", "Switch to this tab", "Dismiss"],
        affordance: "Switch to Tab"
      ))
    XCTAssertEqual(
      presentation.actions,
      [
        .init(index: 1, title: "Switch to this tab", isSwitchToTab: true),
        .init(index: 2, title: "Dismiss", isSwitchToTab: false),
      ])
    XCTAssertEqual(presentation.affordance, "")
  }

  func testActionButtonsCapAtSevenWithoutRenumbering() {
    let presentation = RadiusNativeOmniboxRowPresentation(
      suggestion: .init(
        id: "actions",
        title: "Actions",
        actionHints: ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight"]
      ))

    XCTAssertEqual(presentation.actions.map(\.index), [1, 2, 3, 4, 5, 6, 7])
  }

  func testTailSuggestionsSuppressIconsActionsAndDeletion() {
    let presentation = RadiusNativeOmniboxRowPresentation(
      suggestion: .init(
        id: "tail",
        title: "... radius browser",
        subtitle: "Search suggestion",
        contentsPrefix: "how to use",
        type: "search-suggest-tail",
        actionHints: ["Open"],
        deletable: true
      ))
    XCTAssertTrue(presentation.isTailSuggestion)
    XCTAssertEqual(presentation.contentsPrefix, "how to use")
    XCTAssertEqual(presentation.subtitle, "")
    XCTAssertTrue(presentation.actions.isEmpty)
    XCTAssertEqual(presentation.icon, RadiusNativeOmniboxRowIcon.none)
    XCTAssertFalse(presentation.isDeletable)
  }

  func testFaviconAndKeywordIconsTakePrecedence() {
    let favicon = RadiusNativeOmniboxRowPresentation(
      suggestion: .init(
        id: "favicon",
        title: "Radius",
        faviconDataUri: "data:image/png;base64,AAAA"
      ))
    XCTAssertEqual(
      favicon.icon,
      .faviconDataURI("data:image/png;base64,AAAA", fallbackSystemSymbol: "globe")
    )

    let keyword = RadiusNativeOmniboxRowPresentation(
      suggestion: .init(
        id: "tabs",
        title: "Search Tabs",
        keyword: "@tabs"
      ))
    XCTAssertEqual(keyword.icon, .systemSymbol("rectangle.stack"))
  }
}
