import AppKit
import XCTest
@testable import RadiusNativeTabs

final class RadiusTabRowTransitionsTests: XCTestCase {
  @MainActor
  private final class Driver: RadiusTabRowMotionDriving {
    struct Position {
      let view: NSView
      let frame: CGRect
      let durationMilliseconds: Double
      let completion: (() -> Void)?
    }
    var positions: [Position] = []
    var fades: [(opacity: CGFloat, configuration: RadiusNativeMotionConfiguration, duration: Double?, completion: (() -> Void)?)] = []
    var targets: [String: CGRect] = [:]
    var animationsAvailable = true
    func canAnimateRow(_ view: NSView) -> Bool { animationsAvailable }
    func positionRow(_ view: NSView, id: String, frame: CGRect, initialFrame: CGRect?,
                     animated: Bool, durationMilliseconds: Double,
                     configuration: RadiusNativeMotionConfiguration,
                     preserveActiveAnimation: Bool, completion: (() -> Void)?) {
      if preserveActiveAnimation && targets[id] == frame && !configuration.reducedMotion { return }
      if let initialFrame { view.frame = initialFrame }
      positions.append(.init(view: view, frame: frame, durationMilliseconds: durationMilliseconds,
        completion: completion))
      targets[id] = frame
      if !animated || configuration.reducedMotion {
        view.frame = frame
        completion?()
      }
    }
    func fadeRow(_ view: NSView, id: String, opacity: CGFloat, animated: Bool,
                 configuration: RadiusNativeMotionConfiguration, durationMilliseconds: Double?, completion: (() -> Void)?) {
      fades.append((opacity, configuration, durationMilliseconds, completion))
      if !animated || configuration.reducedMotion {
        view.alphaValue = opacity
        completion?()
      }
    }
  }

  @MainActor
  func testAdoptedPaneRowLandsOnceAtFullOpacityAndMetadataDoesNotRestartIt() {
    for reduced in [false, true] {
      let driver = Driver()
      let transitions = RadiusTabRowTransitions(driver: driver)
      let target = CGRect(x: 8, y: 140, width: 302, height: 34)
      let ghost = target.offsetBy(dx: 0, dy: -9)
      let row = NSView(frame: .zero)
      let motion = RadiusNativeMotionConfiguration.radiusDefaults.respectingReducedMotion(reduced)
      transitions.apply([.insert(id: "a", from: target.offsetBy(dx: 0, dy: 12), to: target)],
        rows: ["a": row], nextIDs: ["a"], freshIDs: ["a"], draggedID: nil,
        animated: true, adoptedFrames: ["a": ghost], configuration: motion,
        remove: { _, _ in XCTFail() })
      XCTAssertEqual(row.alphaValue, 1)
      XCTAssertEqual(row.frame, reduced ? target : ghost)
      XCTAssertEqual(driver.positions.last?.durationMilliseconds, 80)
      if !reduced {
        for _ in 0..<10 {
          transitions.apply([.hold(id: "a", frame: target)], rows: ["a": row], nextIDs: ["a"],
            freshIDs: [], draggedID: nil, animated: true, configuration: motion,
            remove: { _, _ in XCTFail() })
        }
        XCTAssertEqual(driver.positions.count, 1)
        XCTAssertEqual(driver.fades.count, 1)
        XCTAssertEqual(row.alphaValue, 1)
      }
    }
  }

  @MainActor
  func testRemovalOwnershipTracksViewIdentityAndReinsertion() {
    let driver = Driver()
    let transitions = RadiusTabRowTransitions(driver: driver)
    let frame = CGRect(x: 8, y: 40, width: 200, height: 32)
    let row = NSView(frame: frame)
    let replacement = NSView(frame: frame)
    transitions.apply([.remove(id: "a", from: frame, to: frame)], rows: ["a": row],
      nextIDs: [], freshIDs: [], draggedID: nil, animated: true,
      configuration: .radiusDefaults, remove: { _, _ in XCTFail("Reinserted rows must survive old callbacks") })
    XCTAssertTrue(transitions.isRemoving(row, id: "a"))
    XCTAssertFalse(transitions.isRemoving(replacement, id: "a"))
    transitions.apply([.hold(id: "a", frame: frame)], rows: ["a": row],
      nextIDs: ["a"], freshIDs: [], draggedID: nil, animated: true,
      configuration: .radiusDefaults, remove: { _, _ in XCTFail() })
    XCTAssertFalse(transitions.isRemoving(row, id: "a"))
    driver.positions.first?.completion?()
    driver.fades.first?.completion?()
    XCTAssertEqual(transitions.pendingRemovalCount, 0)
  }

  @MainActor
  func testDefaultTabRowsUseShorterMovementAndFadeWithoutChangingOtherMotion() {
    let driver = Driver()
    let transitions = RadiusTabRowTransitions(driver: driver)
    let frame = CGRect(x: 8, y: 40, width: 200, height: 32)
    let row = NSView(frame: frame)
    let sibling = NSView(frame: frame.offsetBy(dx: 0, dy: 36))
    transitions.apply([
      .insert(id: "a", from: frame.offsetBy(dx: 0, dy: 12), to: frame),
      .move(id: "b", from: sibling.frame, to: sibling.frame.offsetBy(dx: 0, dy: 36)),
    ], rows: ["a": row, "b": sibling], nextIDs: ["a", "b"], freshIDs: ["a"],
      draggedID: nil, animated: true, configuration: .radiusDefaults, remove: { _, _ in XCTFail() })
    XCTAssertEqual(driver.positions.map(\.durationMilliseconds), [80, 80])
    XCTAssertEqual(driver.fades.last!.duration, 80)
    XCTAssertEqual(driver.fades.last!.configuration.springResponse, 0.12, accuracy: 0.000001)
    XCTAssertEqual(driver.fades.last!.configuration.springDampingRatio, 0.82)
    let defaults = RadiusNativeMotionConfiguration.radiusDefaults
    XCTAssertEqual(RadiusNativeMotionConfiguration.interactionDurationMilliseconds, 80)
    XCTAssertEqual(defaults.fastDurationMilliseconds, 80)
    XCTAssertEqual(defaults.rowDurationMilliseconds, 200)
    XCTAssertEqual(defaults.springResponse, 0.30)
    XCTAssertEqual(driver.fades.last!.configuration.dragProjectionDurationMilliseconds, 150)
    XCTAssertEqual(driver.fades.last!.configuration.dragLandingDurationMilliseconds,
      RadiusNativeMotionConfiguration.interactionDurationMilliseconds)
    XCTAssertEqual(driver.fades.last!.configuration.collapseDurationMilliseconds, 220)

    var removed = 0
    transitions.apply([.remove(id: "a", from: frame, to: frame.offsetBy(dx: 0, dy: -12))],
      rows: ["a": row, "b": sibling], nextIDs: ["b"], freshIDs: [], draggedID: nil,
      animated: true, configuration: .radiusDefaults, remove: { _, _ in removed += 1 })
    XCTAssertEqual(driver.positions.last!.durationMilliseconds, 80)
    XCTAssertEqual(driver.fades.last!.configuration.springResponse, 0.12, accuracy: 0.000001)
    driver.positions.last?.completion?()
    XCTAssertEqual(removed, 0)
    driver.fades.last?.completion?()
    XCTAssertEqual(removed, 1)
  }

  @MainActor
  func testGroupTransitionSharesBoundedFrameAndFadeTimingWithoutChangingDragTiming() {
    let driver = Driver()
    let transitions = RadiusTabRowTransitions(driver: driver)
    let frame = CGRect(x: 8, y: 40, width: 200, height: 34)
    let row = NSView(frame: frame)
    transitions.apply([.insert(id: "group:g", from: frame, to: frame.offsetBy(dx: 0, dy: -36))],
      rows: ["group:g": row], nextIDs: ["group:g"], freshIDs: ["group:g"], draggedID: nil,
      animated: true, groupTransition: true, configuration: .radiusDefaults, remove: { _, _ in XCTFail() })
    XCTAssertEqual(driver.positions.last?.durationMilliseconds, 80)
    XCTAssertEqual(driver.fades.last?.duration, 80)
    XCTAssertEqual(driver.fades.last?.configuration.springResponse, 0.3)
  }

  @MainActor
  func testOrdinaryInsertFadesAtItsDestinationWithoutExtraVerticalTravel() {
    let driver = Driver()
    let transitions = RadiusTabRowTransitions(driver: driver)
    let destination = CGRect(x: 8, y: 80, width: 270, height: 34)
    let row = NSView(frame: .zero)
    transitions.apply([.insert(id: "new", from: destination.offsetBy(dx: 0, dy: 12), to: destination)],
      rows: ["new": row], nextIDs: ["new"], freshIDs: ["new"], draggedID: nil,
      animated: true, configuration: .radiusDefaults, remove: { _, _ in XCTFail() })
    XCTAssertEqual(row.frame, destination, "Only existing neighbors should travel to make room")
    XCTAssertEqual(row.alphaValue, 0)
    XCTAssertEqual(driver.fades.last?.opacity, 1)
  }

  @MainActor
  func testCloseDuringCreationFadesAtCurrentPositionInsteadOfTravelingPastTheSlot() {
    for grouped in [false, true] {
      let driver = Driver()
      let transitions = RadiusTabRowTransitions(driver: driver)
      let target = CGRect(x: 32, y: 80, width: 240, height: 34)
      let presented = target.offsetBy(dx: 0, dy: 7)
      let row = NSView(frame: presented)
      var removed = 0
      transitions.apply([.remove(id: "closing", from: target, to: target.offsetBy(dx: 0, dy: -12))],
        rows: ["closing": row], nextIDs: [], freshIDs: [], draggedID: nil,
        animated: true, groupTransition: grouped, configuration: .radiusDefaults,
        remove: { _, _ in removed += 1 })
      XCTAssertEqual(driver.positions.last?.frame, presented,
        "Closing should not create a second upward slide while neighbors are reflowing")
      XCTAssertEqual(driver.fades.last?.opacity, 0)
      driver.positions.last?.completion?()
      driver.fades.last?.completion?()
      XCTAssertEqual(removed, 1)
    }
  }

  @MainActor
  func testExplicitDragTimingDoesNotUseTabRowSpeedup() {
    for duration in [150.0, 180.0] {
      let driver = Driver()
      let transitions = RadiusTabRowTransitions(driver: driver)
      let frame = CGRect(x: 8, y: 40, width: 200, height: 32)
      let row = NSView(frame: frame)
      transitions.apply([.insert(id: "a", from: frame.offsetBy(dx: 0, dy: 12), to: frame)],
        rows: ["a": row], nextIDs: ["a"], freshIDs: ["a"], draggedID: nil,
        animated: true, durationMilliseconds: duration, configuration: .radiusDefaults,
        remove: { _, _ in XCTFail() })
      XCTAssertEqual(driver.positions.last!.durationMilliseconds, duration)
      XCTAssertEqual(driver.fades.last!.configuration, .radiusDefaults)
      XCTAssertNil(driver.fades.last!.duration)
    }
  }

  @MainActor
  func testSnappyDefaultKeepsReduceMotionImmediate() {
    let driver = Driver()
    let transitions = RadiusTabRowTransitions(driver: driver)
    let frame = CGRect(x: 8, y: 40, width: 200, height: 32)
    let row = NSView(frame: frame)
    let reduced = RadiusNativeMotionConfiguration.radiusDefaults.respectingReducedMotion(true)
    transitions.apply([.insert(id: "a", from: frame.offsetBy(dx: 0, dy: 12), to: frame)],
      rows: ["a": row], nextIDs: ["a"], freshIDs: ["a"], draggedID: nil,
      animated: true, configuration: reduced, remove: { _, _ in XCTFail() })
    XCTAssertEqual(row.frame, frame)
    XCTAssertEqual(row.alphaValue, 1)
    var removed = 0
    transitions.apply([.remove(id: "a", from: frame, to: .zero)], rows: ["a": row],
      nextIDs: [], freshIDs: [], draggedID: nil, animated: true,
      configuration: reduced, remove: { _, _ in removed += 1 })
    XCTAssertEqual(removed, 1)
    XCTAssertEqual(transitions.pendingRemovalCount, 0)
  }

  @MainActor
  func testMetadataHoldDoesNotSnapOrRestartOpeningAnimation() {
    let driver = Driver()
    let transitions = RadiusTabRowTransitions(driver: driver)
    let from = CGRect(x: 8, y: 52, width: 200, height: 32)
    let to = from.offsetBy(dx: 0, dy: -12)
    let row = NSView(frame: from)
    transitions.apply([.insert(id: "a", from: from, to: to)], rows: ["a": row],
      nextIDs: ["a"], freshIDs: ["a"], draggedID: nil, animated: true,
      durationMilliseconds: 200, configuration: .radiusDefaults, remove: { _, _ in XCTFail() })
    let inFlight = from.offsetBy(dx: 0, dy: -5)
    row.frame = inFlight
    for _ in 0..<1_000 {
      transitions.apply([.hold(id: "a", frame: to)], rows: ["a": row],
        nextIDs: ["a"], freshIDs: [], draggedID: nil, animated: false,
        durationMilliseconds: 200, configuration: .radiusDefaults, remove: { _, _ in XCTFail() })
    }
    XCTAssertEqual(row.frame, inFlight)
    XCTAssertEqual(driver.positions.count, 1)
    XCTAssertEqual(driver.fades.count, 1)
  }

  @MainActor
  func testRemovalWaitsForBothAnimationsAndCompletesOnlyOnce() {
    let driver = Driver()
    let transitions = RadiusTabRowTransitions(driver: driver)
    let row = NSView(frame: CGRect(x: 8, y: 40, width: 200, height: 32))
    var removed = 0
    transitions.apply([.remove(id: "a", from: row.frame, to: row.frame.offsetBy(dx: 0, dy: -12))],
      rows: ["a": row], nextIDs: [], freshIDs: [], draggedID: nil, animated: true,
      durationMilliseconds: 200, configuration: .radiusDefaults, remove: { _, _ in removed += 1 })
    XCTAssertEqual(removed, 0)
    driver.positions.last?.completion?()
    XCTAssertEqual(removed, 0)
    driver.fades.last?.completion?()
    XCTAssertEqual(removed, 1)
    driver.positions.last?.completion?()
    driver.fades.last?.completion?()
    XCTAssertEqual(removed, 1)
  }

  @MainActor
  func testReinsertionKeepsCurrentFrameAndOpacityAndIgnoresOldCompletion() {
    let driver = Driver()
    let transitions = RadiusTabRowTransitions(driver: driver)
    let original = CGRect(x: 8, y: 40, width: 200, height: 32)
    let row = NSView(frame: original)
    var removed = 0
    transitions.apply([.remove(id: "a", from: original, to: original.offsetBy(dx: 0, dy: -12))],
      rows: ["a": row], nextIDs: [], freshIDs: [], draggedID: nil, animated: true,
      durationMilliseconds: 200, configuration: .radiusDefaults, remove: { _, _ in removed += 1 })
    let oldFrameCompletion = driver.positions.last?.completion
    let oldFadeCompletion = driver.fades.last?.completion
    let inFlight = original.offsetBy(dx: 0, dy: -4)
    row.frame = inFlight
    row.alphaValue = 0.42
    transitions.apply([.insert(id: "a", from: original.offsetBy(dx: 0, dy: 12), to: original)],
      rows: ["a": row], nextIDs: ["a"], freshIDs: [], draggedID: nil, animated: true,
      durationMilliseconds: 200, configuration: .radiusDefaults, remove: { _, _ in removed += 1 })
    XCTAssertEqual(row.frame, inFlight)
    XCTAssertEqual(row.alphaValue, 0.42)
    oldFrameCompletion?()
    oldFadeCompletion?()
    XCTAssertEqual(removed, 0)
  }

  @MainActor
  func testCloseBurstKeepsOnlyOneExitPerRowAcrossUnanimatedMetadataUpdates() {
    for count in [1, 30, 70, 200, 500] {
      let driver = Driver()
      let transitions = RadiusTabRowTransitions(driver: driver)
      let rows = Dictionary(uniqueKeysWithValues: (0..<count).map {
        ("tab:\($0)", NSView(frame: CGRect(x: 8, y: 36 * $0, width: 200, height: 32)))
      })
      let plan: [RadiusTabMotionInstruction] = rows.map { id, row in
        .remove(id: id, from: row.frame, to: row.frame.offsetBy(dx: 0, dy: -12))
      }
      var removed = Set<String>()
      transitions.apply(plan, rows: rows, nextIDs: [], freshIDs: [], draggedID: nil,
        animated: true, durationMilliseconds: 200, configuration: .radiusDefaults,
        remove: { id, _ in XCTAssertTrue(removed.insert(id).inserted) })
      for _ in 0..<100 {
        transitions.apply([], rows: rows, nextIDs: [], freshIDs: [], draggedID: nil,
          animated: false, durationMilliseconds: 200, configuration: .radiusDefaults,
          remove: { id, _ in XCTAssertTrue(removed.insert(id).inserted) })
      }
      XCTAssertEqual(transitions.pendingRemovalCount, count)
      XCTAssertEqual(driver.positions.count, count)
      XCTAssertEqual(driver.fades.count, count)
      for fade in driver.fades.reversed() { fade.completion?() }
      XCTAssertTrue(removed.isEmpty)
      for position in driver.positions.reversed() { position.completion?() }
      XCTAssertEqual(removed.count, count)
      XCTAssertEqual(transitions.pendingRemovalCount, 0)
    }
  }

  @MainActor
  func testCloseReopenCloseRejectsTheEarlierCloseCompletions() {
    let driver = Driver()
    let transitions = RadiusTabRowTransitions(driver: driver)
    let frame = CGRect(x: 8, y: 40, width: 200, height: 32)
    let row = NSView(frame: frame)
    let exit = RadiusTabMotionInstruction.remove(id: "a", from: frame, to: frame.offsetBy(dx: 0, dy: -12))
    var removed = 0
    transitions.apply([exit], rows: ["a": row], nextIDs: [], freshIDs: [], draggedID: nil,
      animated: true, durationMilliseconds: 200, configuration: .radiusDefaults, remove: { _, _ in removed += 1 })
    let firstPosition = driver.positions.last?.completion
    let firstOpacity = driver.fades.last?.completion
    transitions.apply([.insert(id: "a", from: frame, to: frame)], rows: ["a": row],
      nextIDs: ["a"], freshIDs: [], draggedID: nil, animated: true,
      durationMilliseconds: 200, configuration: .radiusDefaults, remove: { _, _ in removed += 1 })
    transitions.apply([exit], rows: ["a": row], nextIDs: [], freshIDs: [], draggedID: nil,
      animated: true, durationMilliseconds: 200, configuration: .radiusDefaults, remove: { _, _ in removed += 1 })
    firstPosition?(); firstOpacity?()
    XCTAssertEqual(removed, 0)
    XCTAssertEqual(transitions.pendingRemovalCount, 1)
    driver.positions.last?.completion?(); driver.fades.last?.completion?()
    XCTAssertEqual(removed, 1)
    XCTAssertEqual(transitions.pendingRemovalCount, 0)
  }

  @MainActor
  func testReducedMotionOrDetachmentFinishesPendingRemovalWithoutWaiting() {
    for reducedMotion in [false, true] {
      let driver = Driver()
      let transitions = RadiusTabRowTransitions(driver: driver)
      let row = NSView(frame: CGRect(x: 8, y: 40, width: 200, height: 32))
      var removed = 0
      transitions.apply([.remove(id: "a", from: row.frame, to: .zero)], rows: ["a": row],
        nextIDs: [], freshIDs: [], draggedID: nil, animated: true,
        durationMilliseconds: 200, configuration: .radiusDefaults, remove: { _, _ in removed += 1 })
      driver.animationsAvailable = reducedMotion
      transitions.apply([], rows: ["a": row], nextIDs: [], freshIDs: [], draggedID: nil,
        animated: true, durationMilliseconds: 200,
        configuration: RadiusNativeMotionConfiguration.radiusDefaults.respectingReducedMotion(reducedMotion),
        remove: { _, _ in removed += 1 })
      XCTAssertEqual(removed, 1)
      XCTAssertEqual(transitions.pendingRemovalCount, 0)
      for position in driver.positions { position.completion?() }
      for fade in driver.fades { fade.completion?() }
      XCTAssertEqual(removed, 1)
    }
  }

  @MainActor
  func testReplacementViewAndTeardownInvalidateOldExitCompletions() {
    let driver = Driver()
    let transitions = RadiusTabRowTransitions(driver: driver)
    let frame = CGRect(x: 8, y: 40, width: 200, height: 32)
    let old = NSView(frame: frame)
    let replacement = NSView(frame: frame)
    transitions.apply([.remove(id: "a", from: frame, to: .zero)], rows: ["a": old],
      nextIDs: [], freshIDs: [], draggedID: nil, animated: true,
      durationMilliseconds: 200, configuration: .radiusDefaults, remove: { _, _ in XCTFail("Old view removed") })
    transitions.apply([.insert(id: "a", from: frame, to: frame)], rows: ["a": replacement],
      nextIDs: ["a"], freshIDs: ["a"], draggedID: nil, animated: true,
      durationMilliseconds: 200, configuration: .radiusDefaults, remove: { _, _ in XCTFail() })
    driver.positions.first?.completion?(); driver.fades.first?.completion?()
    transitions.apply([.remove(id: "a", from: frame, to: .zero)], rows: ["a": replacement],
      nextIDs: [], freshIDs: [], draggedID: nil, animated: true,
      durationMilliseconds: 200, configuration: .radiusDefaults, remove: { _, _ in XCTFail("Torn down") })
    transitions.cancelAll()
    for position in driver.positions { position.completion?() }
    for fade in driver.fades { fade.completion?() }
    XCTAssertEqual(transitions.pendingRemovalCount, 0)
  }

  @MainActor
  func testRetargetStartsAtCurrentPresentationAndDoesNotMoveDraggedRow() {
    let driver = Driver()
    let transitions = RadiusTabRowTransitions(driver: driver)
    let logical = CGRect(x: 8, y: 40, width: 200, height: 32)
    let row = NSView(frame: logical.offsetBy(dx: 0, dy: 7))
    let current = row.frame
    transitions.apply([.move(id: "a", from: logical, to: logical.offsetBy(dx: 0, dy: 36))],
      rows: ["a": row], nextIDs: ["a"], freshIDs: [], draggedID: nil, animated: true,
      durationMilliseconds: 200, configuration: .radiusDefaults, remove: { _, _ in XCTFail() })
    XCTAssertEqual(row.frame, current)
    transitions.apply([.hold(id: "a", frame: logical)], rows: ["a": row], nextIDs: ["a"],
      freshIDs: [], draggedID: "a", animated: false,
      durationMilliseconds: 200, configuration: .radiusDefaults, remove: { _, _ in XCTFail() })
    XCTAssertEqual(row.frame, current)
    XCTAssertEqual(driver.positions.count, 1)
  }

  @MainActor
  func testRealCoordinatorCompletesUnattachedExitsSynchronously() {
    let coordinator = RadiusTabMotionCoordinator()
    let transitions = RadiusTabRowTransitions(driver: coordinator)
    let frame = CGRect(x: 8, y: 40, width: 200, height: 32)
    let row = NSView(frame: frame)
    var removed = 0
    transitions.apply([.remove(id: "a", from: frame, to: .zero)], rows: ["a": row],
      nextIDs: [], freshIDs: [], draggedID: nil, animated: true,
      durationMilliseconds: 200, configuration: .radiusDefaults) { id, view in
        XCTAssertTrue(view === row)
        removed += 1
        coordinator.remove(key: id)
        coordinator.remove(key: "opacity:\(id)")
      }
    XCTAssertEqual(removed, 1)
    XCTAssertEqual(transitions.pendingRemovalCount, 0)
    XCTAssertEqual(row.frame, .zero)
    XCTAssertEqual(row.alphaValue, 0)
  }

  @MainActor
  func testMotionBackendsResolveUnattachedViewsWithoutRegisteringADisplayLink() {
    let view = NSView(frame: CGRect(x: 180, y: 220, width: 240, height: 64))
    let target = CGRect(x: 24, y: 36, width: 180, height: 34)
    let easing = RadiusFrameEase(view: view)
    var completed = 0
    easing.retarget(to: target, durationMilliseconds: 200, reducedMotion: false, completion: { completed += 1 })
    XCTAssertEqual(view.frame, target)
    XCTAssertEqual(completed, 1)
    easing.stop()
    XCTAssertEqual(completed, 1)
    let spring = RadiusScalarSpring(initialValue: 1, environment: view, configuration: .radiusDefaults) {
      view.alphaValue = $0
    }
    spring.retarget(currentValue: 1, to: 0, configuration: .radiusDefaults) { completed += 1 }
    XCTAssertEqual(completed, 2)
    XCTAssertEqual(view.alphaValue, 0)
    spring.stop()
    XCTAssertEqual(completed, 2)
  }

  @MainActor
  func testReduceMotionDuringOpeningResolvesBothPositionAndOpacity() {
    let driver = Driver()
    let transitions = RadiusTabRowTransitions(driver: driver)
    let target = CGRect(x: 8, y: 40, width: 200, height: 32)
    let row = NSView(frame: target.offsetBy(dx: 0, dy: 12))
    transitions.apply([.insert(id: "a", from: row.frame, to: target)], rows: ["a": row],
      nextIDs: ["a"], freshIDs: ["a"], draggedID: nil, animated: true,
      durationMilliseconds: 200, configuration: .radiusDefaults, remove: { _, _ in XCTFail() })
    row.alphaValue = 0.37
    transitions.apply([.hold(id: "a", frame: target)], rows: ["a": row], nextIDs: ["a"],
      freshIDs: [], draggedID: nil, animated: true, durationMilliseconds: 200,
      configuration: RadiusNativeMotionConfiguration.radiusDefaults.respectingReducedMotion(true),
      remove: { _, _ in XCTFail() })
    XCTAssertEqual(row.frame, target)
    XCTAssertEqual(row.alphaValue, 1)
  }
}
