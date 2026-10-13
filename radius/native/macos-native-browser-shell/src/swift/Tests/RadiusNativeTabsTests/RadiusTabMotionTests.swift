import AppKit
import XCTest
@testable import RadiusNativeTabs

final class RadiusTabMotionTests: XCTestCase {
  @MainActor
  func testNativeRowIDChangePreservesInFlightFrameAndOpacityClocks() {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 400, height: 600),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let view = NSView(frame: .init(x: 8, y: 80, width: 280, height: 40))
    window.contentView?.addSubview(view)
    view.alphaValue = 0
    var time = 0.0
    let clock = RadiusRowAnimationClock(now: { time }, automaticallyDriven: false)
    let motion = RadiusTabMotionCoordinator(rowClock: clock)
    let duration = RadiusNativeMotionConfiguration.interactionDurationMilliseconds
    let target = view.frame.offsetBy(dx: 0, dy: 40)
    var completions = 0
    motion.setFrameEased(target, for: view, key: "old", animated: true,
      durationMilliseconds: duration, configuration: .radiusDefaults) { completions += 1 }
    motion.setOpacityEased(1, for: view, key: "opacity:old", animated: true,
      durationMilliseconds: duration, configuration: .radiusDefaults) { completions += 1 }
    time = duration / 2000; clock.advance()
    let frame = view.frame
    let alpha = view.alphaValue
    XCTAssertNotEqual(frame, target)
    XCTAssertGreaterThan(alpha, 0); XCTAssertLessThan(alpha, 1)
    motion.renameKey(from: "old", to: "new")
    motion.renameKey(from: "opacity:old", to: "opacity:new")
    motion.setFrameEased(target, for: view, key: "new", animated: false,
      durationMilliseconds: duration, configuration: .radiusDefaults, preserveActiveAnimation: true)
    motion.setOpacityEased(1, for: view, key: "opacity:new", animated: false,
      durationMilliseconds: duration, configuration: .radiusDefaults, preserveActiveAnimation: true)
    XCTAssertFalse(motion.hasFrameAnimation(key: "old"))
    XCTAssertTrue(motion.hasFrameAnimation(key: "new"))
    XCTAssertEqual(clock.activeCount, 2)
    XCTAssertEqual(view.frame, frame); XCTAssertEqual(view.alphaValue, alpha)
    time = duration / 1000 + 0.001; clock.advance()
    XCTAssertEqual(view.frame, target); XCTAssertEqual(view.alphaValue, 1)
    XCTAssertEqual(completions, 2)
    XCTAssertEqual(clock.activeCount, 0, "Renaming must not restart or extend the interaction")
  }

  @MainActor
  func testGroupShapeMorphNeverLagsVerticalPointerOrRestartsForEachMove() {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 400, height: 600),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let view = NSView(frame: .init(x: 8, y: 80, width: 280, height: 34))
    window.contentView?.addSubview(view)
    var time = 0.0
    let clock = RadiusRowAnimationClock(now: { time }, automaticallyDriven: false)
    let motion = RadiusTabMotionCoordinator(rowClock: clock)
    func move(y: CGFloat, grouped: Bool) {
      view.frame.origin.y = y
      motion.setFrameEased(.init(x: grouped ? 32 : 8, y: y, width: grouped ? 250 : 280, height: 34),
        for: view, key: "shape", animated: true, durationMilliseconds: 150,
        configuration: .radiusDefaults, tracksVerticalPointer: true)
    }
    move(y: 120, grouped: true)
    XCTAssertEqual(view.frame.minX, 8)
    XCTAssertEqual(view.frame.minY, 120)
    time = 0.04; clock.advance()
    XCTAssertGreaterThan(view.frame.minX, 8); XCTAssertLessThan(view.frame.minX, 32)
    let x = view.frame.minX
    for y in stride(from: 121, through: 200, by: 1) { move(y: CGFloat(y), grouped: true) }
    XCTAssertEqual(view.frame.minX, x)
    XCTAssertEqual(view.frame.minY, 200)
    time = 0.151; clock.advance()
    XCTAssertEqual(view.frame, CGRect(x: 32, y: 200, width: 250, height: 34))
    XCTAssertEqual(clock.activeCount, 0, "Pointer events must not prolong the 150ms morph")
    move(y: 210, grouped: false)
    time += 0.04; clock.advance()
    let reversal = view.frame
    move(y: 230, grouped: true)
    XCTAssertEqual(view.frame.minX, reversal.minX)
    XCTAssertEqual(view.frame.width, reversal.width)
    XCTAssertEqual(view.frame.minY, 230)
    motion.remove(key: "shape")
    let frozen = view.frame
    time += 1; clock.advance()
    XCTAssertEqual(view.frame, frozen, "A tear-out/landing cannot retain a competing group animation")
    XCTAssertEqual(clock.activeCount, 0)
    XCTAssertFalse(window.isVisible)
  }

  @MainActor
  func testFrameEaseAcceptsAFrameThatDecreasesAlongEveryComponent() {
    let window = NSWindow(
      contentRect: CGRect(x: 0, y: 0, width: 800, height: 600),
      styleMask: [.borderless],
      backing: .buffered,
      defer: false
    )
    let view = NSView(frame: CGRect(x: 180, y: 220, width: 240, height: 64))
    window.contentView?.addSubview(view)

    let target = CGRect(x: 24, y: 36, width: 180, height: 34)
    let easing = RadiusFrameEase(view: view)
    easing.retarget(to: target, durationMilliseconds: 150, reducedMotion: false)
    easing.stop(at: target)

    XCTAssertEqual(view.frame, target)
  }
}
