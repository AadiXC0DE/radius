import XCTest
@testable import RadiusNativeTabs

final class RadiusNativeSpaceCreationOverdragTests: XCTestCase {
  func testElasticDistanceMatchesArcAndSupportsSettlingTakeover() {
    typealias Overdrag = RadiusNativeSpaceCreationOverdrag
    XCTAssertEqual(Overdrag.elasticExcess(forRawExcess: 164.516129), 22.5, accuracy: 0.00001)
    for raw: CGFloat in [0, 1, 50, 164.516129, 400, 1200] {
      let elastic = Overdrag.elasticExcess(forRawExcess: raw)
      XCTAssertGreaterThanOrEqual(elastic, 0)
      XCTAssertLessThan(elastic, 255)
      XCTAssertEqual(Overdrag.rawExcess(forElasticExcess: elastic), raw, accuracy: 0.000001)
    }
    for invalid: CGFloat in [-1, .nan, .infinity, -.infinity] {
      XCTAssertEqual(Overdrag.elasticExcess(forRawExcess: invalid), 0)
      XCTAssertEqual(Overdrag.rawExcess(forElasticExcess: invalid), 0)
    }
    XCTAssertEqual(Overdrag.rawExcess(forElasticExcess: 255), 0)
    XCTAssertEqual(Overdrag.rawExcess(forElasticExcess: 256), 0)
  }

  func testCueRevealsBeforeArmingAndCapsItsPresentation() {
    var overdrag = RadiusNativeSpaceCreationOverdrag()
    let halfwayVisible = overdrag.update(excess: 7.5, timestamp: 0)
    XCTAssertEqual(halfwayVisible.opacity, 0.5)
    XCTAssertEqual(halfwayVisible.progress, 1 / 3, accuracy: 0.0001)
    XCTAssertFalse(halfwayVisible.isArmed)
    let visible = overdrag.update(excess: 15, timestamp: 0.02)
    XCTAssertEqual(visible.opacity, 1)
    XCTAssertFalse(visible.isArmed)
    let armed = overdrag.update(excess: 22.5, timestamp: 0.04)
    XCTAssertEqual(armed.progress, 1)
    XCTAssertTrue(armed.isArmed)
    XCTAssertTrue(armed.armedChanged)
    let farther = overdrag.update(excess: 200, timestamp: 0.06)
    XCTAssertEqual(farther.opacity, 1)
    XCTAssertEqual(farther.progress, 1)
    XCTAssertTrue(farther.isArmed)
    XCTAssertFalse(farther.armedChanged, "Remaining armed must not repeat the haptic")
  }

  func testReleaseRequiresLongerThanHoldDurationAndDoesNotNeedChangedEvents() {
    for elapsed in [0.05, 0.1, 0.1001, 0.5] {
      var overdrag = RadiusNativeSpaceCreationOverdrag()
      _ = overdrag.update(excess: 22.5, timestamp: 0)
      XCTAssertEqual(overdrag.finish(timestamp: elapsed), elapsed > 0.1)
      XCTAssertFalse(overdrag.finish(timestamp: elapsed + 1), "One gesture can open only one draft")
    }
  }

  func testReversingBelowThresholdDisarmsAndRestartsHold() {
    var overdrag = RadiusNativeSpaceCreationOverdrag()
    _ = overdrag.update(excess: 30, timestamp: 1)
    let reversed = overdrag.update(excess: 22.4, timestamp: 1.2)
    XCTAssertFalse(reversed.isArmed)
    XCTAssertTrue(reversed.armedChanged)
    XCTAssertFalse(overdrag.finish(timestamp: 2), "A prior completed hold cannot survive reversal")
    _ = overdrag.update(excess: 30, timestamp: 3)
    _ = overdrag.update(excess: -10, timestamp: 3.2)
    let rearmed = overdrag.update(excess: 30, timestamp: 3.3)
    XCTAssertTrue(rearmed.armedChanged)
    XCTAssertFalse(overdrag.finish(timestamp: 3.35), "Rearming starts a fresh hold")
  }

  func testCancellationAndInvalidSamplesClearTheGesture() {
    var overdrag = RadiusNativeSpaceCreationOverdrag()
    _ = overdrag.update(excess: 30, timestamp: 0)
    XCTAssertFalse(overdrag.finish(timestamp: 1, cancelled: true))
    XCTAssertFalse(overdrag.finish(timestamp: 2))
    for (excess, timestamp) in [(CGFloat.nan, 3.0), (.infinity, 3.0), (30, .nan), (30, .infinity),
      (30, -1), (30, 1)] {
      _ = overdrag.update(excess: 30, timestamp: 2)
      let invalidated = overdrag.update(excess: excess, timestamp: timestamp)
      XCTAssertEqual(invalidated.progress, 0)
      XCTAssertEqual(invalidated.opacity, 0)
      XCTAssertFalse(invalidated.isArmed)
      XCTAssertTrue(invalidated.armedChanged)
      XCTAssertFalse(overdrag.finish(timestamp: 4))
    }
    for timestamp in [TimeInterval.nan, .infinity, -1, 1] {
      _ = overdrag.update(excess: 30, timestamp: 2)
      XCTAssertFalse(overdrag.finish(timestamp: timestamp))
      XCTAssertFalse(overdrag.finish(timestamp: 4))
    }
  }
}
