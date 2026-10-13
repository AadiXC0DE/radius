import Foundation
import XCTest

@testable import RadiusNativeTabs

final class RadiusNativeOmniboxBehaviorTests: XCTestCase {
  private struct Fixture: Decodable {
    struct ExternalText: Decodable {
      let input: String
      let expected: String
    }

    struct DisplayCandidates: Decodable {
      let value: String
      let expected: [String]
    }

    struct InlineCompletion: Decodable {
      let fullValue: String
      let typedValue: String
      let expected: String
    }

    struct PreserveInlineCompletion: Decodable {
      let defaultMatchChanged: Bool
      let inlineActive: Bool
      let typedDisplay: String
      let inlineDisplay: String
      let expected: Bool
    }

    struct ScopeIdentity: Decodable {
      let current: RadiusNativeOmniboxScopeIdentity?
      let next: RadiusNativeOmniboxScopeIdentity?
      let expected: Bool
    }

    struct ResultSequence: Decodable {
      let sessionId: String?
      let sequence: Int?
      let expected: Bool
    }

    let version: Int
    let maximumVisibleSuggestions: Int
    let externalText: [ExternalText]
    let displayCandidates: [DisplayCandidates]
    let inlineCompletion: [InlineCompletion]
    let preserveInlineCompletion: [PreserveInlineCompletion]
    let scopeIdentity: [ScopeIdentity]
    let resultSequence: [ResultSequence]
  }

  func testSharedBehaviorFixture() throws {
    let fixture = try JSONDecoder().decode(
      Fixture.self,
      from: try fixtureData(named: "native-omnibox-behavior.json")
    )

    XCTAssertEqual(fixture.version, 1)
    XCTAssertEqual(
      fixture.maximumVisibleSuggestions,
      RadiusNativeOmniboxMaximumVisibleSuggestions
    )
    for scenario in fixture.externalText {
      XCTAssertEqual(
        RadiusNativeOmniboxBehavior.normalizeExternalText(scenario.input),
        scenario.expected
      )
    }
    for scenario in fixture.displayCandidates {
      XCTAssertEqual(
        RadiusNativeOmniboxBehavior.displayCandidates(for: scenario.value),
        scenario.expected
      )
    }
    for scenario in fixture.inlineCompletion {
      XCTAssertEqual(
        RadiusNativeOmniboxBehavior.inlineCompletionSuffix(
          fullValue: scenario.fullValue,
          typedValue: scenario.typedValue
        ),
        scenario.expected
      )
    }
    for scenario in fixture.preserveInlineCompletion {
      XCTAssertEqual(
        RadiusNativeOmniboxBehavior.shouldPreserveInlineCompletion(
          defaultMatchChanged: scenario.defaultMatchChanged,
          inlineActive: scenario.inlineActive,
          typedDisplay: scenario.typedDisplay,
          inlineDisplay: scenario.inlineDisplay
        ),
        scenario.expected
      )
    }
    for scenario in fixture.scopeIdentity {
      XCTAssertEqual(
        RadiusNativeOmniboxBehavior.scopeIdentityMatches(
          scenario.current,
          scenario.next
        ),
        scenario.expected
      )
    }

    var gate = RadiusNativeOmniboxResultSequenceGate()
    for scenario in fixture.resultSequence {
      XCTAssertEqual(
        gate.shouldApply(
          sessionId: scenario.sessionId,
          sequence: scenario.sequence
        ),
        scenario.expected
      )
    }
  }

  func testSequenceGateResetAllowsARepeatedSequence() {
    var gate = RadiusNativeOmniboxResultSequenceGate()
    XCTAssertTrue(gate.shouldApply(sessionId: "session", sequence: 4))
    XCTAssertFalse(gate.shouldApply(sessionId: "session", sequence: 4))
    gate.reset()
    XCTAssertTrue(gate.shouldApply(sessionId: "session", sequence: 4))
  }

  func testInteractionStateCoalescesCompositionUpdatesAndReleasesLatestOnCancel() {
    var state = RadiusNativeOmniboxInteractionState()
    state.beginSession()
    let first = update(sequence: 1, title: "First")
    let latest = update(sequence: 2, title: "Latest")

    XCTAssertNil(state.receive(update: first, isComposing: true))
    XCTAssertNil(state.receive(update: latest, isComposing: true))
    XCTAssertTrue(state.compositionActive)
    XCTAssertEqual(state.deferredUpdate, latest)
    XCTAssertEqual(state.finishComposition(committedEdit: false), latest)
    XCTAssertFalse(state.compositionActive)
    XCTAssertNil(state.deferredUpdate)
  }

  func testInteractionStateDropsPrecommitResultsWhenCompositionCommits() {
    var state = RadiusNativeOmniboxInteractionState()
    state.beginSession()
    XCTAssertNil(state.receive(update: update(sequence: 4), isComposing: true))

    XCTAssertNil(state.finishComposition(committedEdit: true))
    XCTAssertNil(state.deferredUpdate)
    XCTAssertTrue(state.permitsCommittedInteraction)
  }

  func testInteractionStateKeepsUpdatesDeferredUntilCompositionIsResolved() {
    var state = RadiusNativeOmniboxInteractionState()
    state.beginSession()
    state.noteCompositionStarted()
    let update = update(sequence: 7)

    XCTAssertNil(state.receive(update: update, isComposing: false))
    XCTAssertEqual(state.deferredUpdate, update)
    XCTAssertFalse(state.permitsCommittedInteraction)
  }

  func testInitialSelectionIsOneShotAndNeverClaimsAfterEditingOrDuringComposition() {
    var state = RadiusNativeOmniboxInteractionState()
    state.beginSession()
    XCTAssertFalse(
      state.claimInitialSelection(
        hasUserEditedInput: false,
        editorAvailable: false,
        isComposing: false
      ))
    XCTAssertFalse(
      state.claimInitialSelection(
        hasUserEditedInput: true,
        editorAvailable: true,
        isComposing: false
      ))
    XCTAssertFalse(
      state.claimInitialSelection(
        hasUserEditedInput: false,
        editorAvailable: true,
        isComposing: true
      ))
    XCTAssertTrue(
      state.claimInitialSelection(
        hasUserEditedInput: false,
        editorAvailable: true,
        isComposing: false
      ))
    XCTAssertFalse(
      state.claimInitialSelection(
        hasUserEditedInput: false,
        editorAvailable: true,
        isComposing: false
      ))
  }

  func testEndingInteractionSessionClearsTransientState() {
    var state = RadiusNativeOmniboxInteractionState()
    state.beginSession()
    _ = state.receive(update: update(sequence: 1), isComposing: true)
    _ = state.claimInitialSelection(
      hasUserEditedInput: false,
      editorAvailable: true,
      isComposing: false
    )

    state.endSession()

    XCTAssertFalse(state.sessionActive)
    XCTAssertFalse(state.compositionActive)
    XCTAssertFalse(state.initialSelectionApplied)
    XCTAssertNil(state.deferredUpdate)
    XCTAssertFalse(state.permitsCommittedInteraction)
  }

  func testAccessibilityAppearanceStrengthensBoundariesWithoutChangingMotionPolicy() {
    XCTAssertEqual(
      RadiusNativeOmniboxAccessibilityAppearance(
        increasedContrast: false,
        reduceMotion: false
      ),
      .init(
        increasedContrast: false,
        reduceMotion: false
      )
    )
    let accessible = RadiusNativeOmniboxAccessibilityAppearance(
      increasedContrast: true,
      reduceMotion: true
    )
    XCTAssertEqual(accessible.cardBorderWidth, 1)
    XCTAssertEqual(accessible.selectedRowBorderWidth, 1.5)
    XCTAssertEqual(accessible.actionBorderWidth, 1)
    XCTAssertTrue(accessible.reduceMotion)
  }

  private func update(
    sequence: Int,
    title: String = "Suggestion"
  ) -> RadiusNativeOmniboxUpdateRequest {
    .init(
      suggestions: [.init(id: "suggestion-\(sequence)", title: title)],
      resultSeq: sequence,
      sessionId: "session"
    )
  }

  private func fixtureData(named name: String) throws -> Data {
    let url = try XCTUnwrap(Bundle.module.resourceURL)
      .appendingPathComponent("Fixtures/\(name)")
    return try Data(contentsOf: url)
  }
}
