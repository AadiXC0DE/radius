import AppKit
import XCTest
@testable import RadiusNativeTabs

final class RadiusRowAnimationClockTests: XCTestCase {
  @MainActor func testSelectionRevealNeverRelabelsOldViewportWithNewRevision() throws {
    let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 900, height: 450),
      styleMask: [.borderless], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let content = try XCTUnwrap(window.contentView)
    let suite = "radius.motion.geometry-test." + UUID().uuidString
    let preferences = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { preferences.removePersistentDomain(forName: suite) }
    func state(_ active: Int, _ revision: Int) -> RadiusNativeBrowserShellState {
      .init(revision: revision, nativeRevision: revision, nativeLayoutRevision: revision,
        shellId: "clock-test", activeTabId: active, sidebarWidth: 248,
        singlePaneLayout: .init(layoutRevision: revision, enabled: true, targetWebContentsId: active),
        tabs: (1...30).map { .init(tabId: $0, title: "Tab \($0)", active: $0 == active) },
        splitLayout: .init(slots: (1...30).map { .init(id: "slot-\($0)", root: .leaf(id: "cell-\($0)", tabId: $0)) },
          activeSlotId: "slot-\(active)", focusedCellId: "cell-\(active)"))
    }
    var geometries: [RadiusNativeBrowserGeometry] = []
    let controller = RadiusNativeBrowserShellController(sourceView: content, state: state(30, 1),
      intentDelivery: .native { _, _ in }, geometryHandler: { geometries.append($0) },
      sidebarPreferenceStore: .init(defaults: preferences), chatPanelPreferenceStore: .init(defaults: preferences))
    XCTAssertTrue(controller.attach())
    defer { controller.detach() }
    controller.update(state: state(1, 2))
    let newer = geometries.filter { $0.layoutRevision == 2 }
    XCTAssertFalse(newer.isEmpty)
    XCTAssertTrue(newer.allSatisfy { $0.targetWebContentsId == 1 }, "A scroll callback must not reuse tab 30 geometry with revision 2")
  }

  @MainActor func testElapsedTimeDoesNotConsumePredictedOutputLead() {
    var now = 100.0
    let clock = RadiusRowAnimationClock(now: { now }, automaticallyDriven: false)
    let owner = NSObject(), view = NSView()
    var deltas: [Double] = []
    clock.start(owner, view: view) { deltas.append($0) }
    for _ in 0..<7 { now += 0.010; clock.advance() }
    XCTAssertEqual(deltas.count, 7)
    XCTAssertEqual(deltas.reduce(0,+), 0.070, accuracy: 1e-10)
    now -= 1; clock.advance()
    XCTAssertEqual(deltas.count, 7)
    clock.stop(owner)
    XCTAssertEqual(clock.activeCount, 0)
  }

  @MainActor func testClockRegistersAtCurrentTimeNotPreviousDisplayTick() {
    var now = 1.0
    let clock = RadiusRowAnimationClock(now: { now }, automaticallyDriven: false)
    let a = NSObject(), b = NSObject(), view = NSView()
    var first = 0.0, second = 0.0
    clock.start(a, view: view) { first += $0 }
    now += 0.009
    clock.start(b, view: view) { second += $0 }
    now += 0.001; clock.advance()
    XCTAssertEqual(first, 0.010, accuracy: 1e-10)
    XCTAssertEqual(second, 0.001, accuracy: 1e-10)
    clock.stop(a); clock.stop(b)
  }

  @MainActor func testRealEaseAndFadeUse75MillisecondsAndFinishTogether() {
    let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 300, height: 300),
      styleMask: [.borderless], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let row = NSView(frame: CGRect(x: 8, y: 100, width: 200, height: 34))
    window.contentView!.addSubview(row)
    var now = 0.0
    let clock = RadiusRowAnimationClock(now: { now }, automaticallyDriven: false)
    let frame = RadiusFrameEase(view: row, clock: clock)
    let fade = RadiusRowOpacityEase(view: row, clock: clock)
    var frameCompletions = 0, fadeCompletions = 0
    let destination = row.frame.offsetBy(dx: 0, dy: -38)
    frame.retarget(to: destination, durationMilliseconds: 75, reducedMotion: false) { frameCompletions += 1 }
    fade.retarget(to: 0, durationMilliseconds: 75, animated: true) { fadeCompletions += 1 }
    for t in [0.010, 0.020, 0.030, 0.040, 0.050, 0.060, 0.070] {
      now = t; clock.advance()
      XCTAssertEqual(frameCompletions, 0)
      XCTAssertEqual(fadeCompletions, 0)
      XCTAssertTrue((0...1).contains(row.alphaValue))
      XCTAssertEqual((row.frame.minY - destination.minY) / 38, row.alphaValue, accuracy: 0.000001)
    }
    now = 0.075; clock.advance()
    XCTAssertEqual(row.frame, destination); XCTAssertEqual(row.alphaValue, 0)
    XCTAssertEqual(frameCompletions, 1); XCTAssertEqual(fadeCompletions, 1)
    XCTAssertEqual(clock.activeCount, 0)
  }

  @MainActor func testCancellationAndRetargetDoNotAdvanceOldGeneration() {
    var now = 0.0
    let clock = RadiusRowAnimationClock(now: { now }, automaticallyDriven: false)
    let owner = NSObject(), view = NSView()
    var calls = 0
    clock.start(owner, view: view) { _ in
      calls += 1
      clock.stop(owner)
      clock.start(owner, view: view) { _ in calls += 10 }
    }
    now = 0.01; clock.advance(); XCTAssertEqual(calls, 1)
    now = 0.02; clock.advance(); XCTAssertEqual(calls, 11)
    clock.stop(owner); now = 0.03; clock.advance(); XCTAssertEqual(calls, 11)
  }
}
