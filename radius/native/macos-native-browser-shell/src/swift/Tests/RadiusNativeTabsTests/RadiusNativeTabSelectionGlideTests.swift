import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeTabSelectionGlideTests: XCTestCase {
  private final class Canvas: NSView { override var isFlipped: Bool { true } }
  private final class Time { var now: Double = 0 }

  private func fixture(_ body: (RadiusNativeTabSelectionGlide, Time, RadiusRowAnimationClock, NSView, NSScrollView) throws -> Void) rethrows {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 300, height: 700),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let sidebar = Canvas(frame: .init(x: 0, y: 0, width: 300, height: 700))
    sidebar.wantsLayer = true
    window.contentView = sidebar
    let scroll = NSScrollView(frame: .init(x: 0, y: 100, width: 300, height: 600))
    let document = Canvas(frame: .init(x: 0, y: 0, width: 300, height: 1400))
    document.wantsLayer = true
    scroll.documentView = document
    sidebar.addSubview(scroll)
    let time = Time()
    let clock = RadiusRowAnimationClock(now: { time.now }, automaticallyDriven: false)
    let glide = RadiusNativeTabSelectionGlide(clock: clock)
    glide.attach(sidebar: sidebar, document: document, scrollView: scroll)
    defer { glide.detach() }
    try body(glide, time, clock, sidebar, scroll)
    XCTAssertFalse(window.isVisible)
  }

  private func select(_ glide: RadiusNativeTabSelectionGlide, _ id: String, y: CGFloat,
    pinned: Bool = false, reduced: Bool = false) {
    glide.select(id: id, frame: .init(x: 10, y: y, width: pinned ? 56 : 280, height: 34),
      pinned: pinned, cornerRadius: pinned ? 10 : 12, dark: false, appearance: .radiusDefaults,
      animated: true, reducedMotion: reduced)
  }

  func testShortAndLongTripsHaveTheSameDeadlineAndProportionalSpeed() {
    for distance: CGFloat in [34, 340] {
      fixture { glide, time, clock, _, _ in
        select(glide, "first", y: 120)
        XCTAssertFalse(glide.isAnimating, "Initial selection snaps")
        select(glide, "second", y: 120 + distance)
        XCTAssertEqual(glide.frame.minY, 120, "Selection starts at the currently displayed glass")
        time.now = 0.04; clock.advance()
        XCTAssertEqual(glide.frame.minY, 120 + distance * 0.875, accuracy: 0.00001)
        time.now = 0.079; clock.advance()
        XCTAssertTrue(glide.isAnimating)
        time.now = 0.08; clock.advance()
        XCTAssertFalse(glide.isAnimating)
        XCTAssertEqual(glide.frame.minY, 120 + distance)
        XCTAssertEqual(clock.activeCount, 0)
      }
    }
  }

  func testRapidSwitchRetargetsWithoutJumpingAndRepeatedStateDoesNotRestart() {
    fixture { glide, time, clock, _, _ in
      select(glide, "first", y: 120)
      select(glide, "second", y: 460)
      time.now = 0.03; clock.advance()
      let interrupted = glide.frame
      select(glide, "third", y: 180)
      XCTAssertEqual(glide.frame, interrupted)
      time.now = 0.07; clock.advance()
      let midway = glide.frame
      select(glide, "third", y: 180)
      XCTAssertEqual(glide.frame, midway)
      glide.select(id: "third", frame: .init(x: 10, y: 180, width: 280, height: 34),
        pinned: false, cornerRadius: 12, dark: true, appearance: .radiusDefaults,
        animated: false, reducedMotion: false)
      XCTAssertTrue(glide.isAnimating, "Unanimated metadata updates must not cut a switch short")
      time.now = 0.11; clock.advance()
      XCTAssertFalse(glide.isAnimating)
      XCTAssertEqual(glide.frame.minY, 180)
    }
  }

  func testPinnedCrossingUsesComplementaryClipsAndNoHitTargets() throws {
    try fixture { glide, time, clock, sidebar, scroll in
      select(glide, "pinned", y: 54, pinned: true)
      XCTAssertTrue(glide.documentSurface.isHidden)
      XCTAssertFalse(glide.pinnedSurface.superview!.isHidden)
      select(glide, "normal", y: 150)
      XCTAssertFalse(glide.documentSurface.isHidden)
      XCTAssertFalse(glide.pinnedSurface.superview!.isHidden)
      time.now = 0.02; clock.advance()
      let pinnedFrame = glide.pinnedSurface.convert(glide.pinnedSurface.bounds, to: sidebar)
      let normalFrame = glide.documentSurface.convert(glide.documentSurface.bounds, to: sidebar)
      XCTAssertEqual(pinnedFrame, normalFrame, "Two clip spaces, one logical rectangle")
      XCTAssertEqual(glide.pinnedSurface.superview!.frame.maxY, scroll.frame.minY)
      XCTAssertNil(glide.pinnedSurface.hitTest(.zero))
      XCTAssertNil(glide.documentSurface.hitTest(.zero))
      XCTAssertNil(glide.pinnedSurface.superview!.hitTest(.zero))
      XCTAssertFalse(glide.documentSurface.isAccessibilityElement())
      time.now = 0.08; clock.advance()
      XCTAssertTrue(glide.pinnedSurface.superview!.isHidden)
      XCTAssertEqual(glide.documentSurface.layer?.zPosition, 0.5)
      XCTAssertEqual(try XCTUnwrap(glide.documentSurface.layer?.sublayers?.compactMap { $0 as? CAGradientLayer }.first).cornerRadius, 12)
    }
  }

  func testScrollingAndResizeTrackWithoutStartingAnotherAnimation() {
    fixture { glide, time, clock, sidebar, scroll in
      select(glide, "normal", y: 320)
      scroll.contentView.scroll(to: .init(x: 0, y: 180))
      glide.track(frame: .init(x: 10, y: 140, width: 220, height: 34))
      XCTAssertEqual(glide.frame.minY, 140)
      XCTAssertEqual(glide.frame.width, 220)
      XCTAssertFalse(glide.isAnimating)
      XCTAssertEqual(glide.documentSurface.convert(glide.documentSurface.bounds, to: sidebar), glide.frame)
      XCTAssertTrue(glide.pinnedSurface.superview!.isHidden)
      select(glide, "next", y: 340)
      time.now = 0.04; clock.advance()
      let midway = glide.frame
      glide.track(frame: .init(x: 10, y: 320, width: 280, height: 34))
      XCTAssertEqual(glide.frame.minY, midway.minY - 20)
      time.now = 0.08; clock.advance()
      XCTAssertEqual(glide.frame.minY, 320)
      XCTAssertFalse(glide.isAnimating)
    }
  }

  func testInterruptingACrossClipTripKeepsBothProjectionsUntilLanding() {
    fixture { glide, time, clock, _, _ in
      select(glide, "pin", y: 54, pinned: true)
      select(glide, "normal", y: 460)
      time.now = 0.01; clock.advance()
      let frame = glide.frame
      select(glide, "other-normal", y: 150)
      XCTAssertEqual(glide.frame, frame)
      XCTAssertFalse(glide.pinnedSurface.superview!.isHidden)
      XCTAssertFalse(glide.documentSurface.isHidden)
      time.now = 0.09; clock.advance()
      XCTAssertTrue(glide.pinnedSurface.superview!.isHidden)
      XCTAssertFalse(glide.documentSurface.isHidden)
    }
  }

  func testPinningTheSelectedSlotUpdatesItsClipWithoutChangingIdentity() {
    fixture { glide, _, _, _, _ in
      select(glide, "same-slot", y: 320)
      select(glide, "same-slot", y: 54, pinned: true, reduced: true)
      XCTAssertTrue(glide.documentSurface.isHidden)
      XCTAssertFalse(glide.pinnedSurface.superview!.isHidden)
      XCTAssertEqual(glide.frame.width, 56)
      select(glide, "same-slot", y: 320, reduced: true)
      XCTAssertFalse(glide.documentSurface.isHidden)
      XCTAssertTrue(glide.pinnedSurface.superview!.isHidden)
      XCTAssertEqual(glide.frame.width, 280)
    }
  }

  func testReducedMotionClearAndDetachLeaveNoAnimationBehind() {
    fixture { glide, time, clock, _, _ in
      select(glide, "first", y: 120)
      select(glide, "second", y: 460)
      time.now = 0.02; clock.advance()
      select(glide, "second", y: 460, reduced: true)
      XCTAssertEqual(glide.frame.minY, 460)
      XCTAssertEqual(clock.activeCount, 0)
      select(glide, "third", y: 120)
      glide.clear()
      XCTAssertNil(glide.selectedID)
      XCTAssertTrue(glide.documentSurface.isHidden)
      XCTAssertTrue(glide.pinnedSurface.superview!.isHidden)
      XCTAssertEqual(clock.activeCount, 0)
      select(glide, "fourth", y: 300)
      XCTAssertFalse(glide.isAnimating)
      select(glide, "fifth", y: 180)
      glide.detach()
      XCTAssertEqual(clock.activeCount, 0)
      XCTAssertNil(glide.documentSurface.superview)
      XCTAssertNil(glide.pinnedSurface.superview?.superview)
    }
  }

  func testProductionRowBackgroundStaysBelowGlassAndIsRemovedWithItsRow() throws {
    try fixture { _, _, _, sidebar, _ in
      let row = RadiusNativeTabRowView(item: .init(id: "pinned", kind: .pinnedTab,
        tabIds: [1], groupId: nil, title: "Pin", active: true, pinned: true, collapsed: false,
        frame: .init(x: 10, y: 40, width: 56, height: 34)))
      row.motionConfiguration = .radiusDefaults.respectingReducedMotion(true)
      let background = try XCTUnwrap(row.subviews.first { $0 is RadiusNativeTabSelectionSurface })
      sidebar.addSubview(row)
      row.selectionManagedExternally = true
      row.layoutSubtreeIfNeeded()
      XCTAssertTrue(background.superview === sidebar)
      XCTAssertEqual(background.frame, row.frame)
      XCTAssertEqual(background.layer?.zPosition, 0.25)
      XCTAssertTrue(try XCTUnwrap(background.layer?.sublayers).allSatisfy(\.isHidden), "No duplicate selected glass")
      XCTAssertTrue(row.isAccessibilitySelected(), "Semantic selection does not wait for animation")
      row.frame.origin.y += 40
      XCTAssertEqual(background.frame, row.frame)
      row.alphaValue = 0.5
      XCTAssertEqual(background.alphaValue, 0.5)
      row.isHidden = true
      XCTAssertTrue(background.isHidden)
      row.isHidden = false
      row.selectionManagedExternally = false
      XCTAssertTrue(background.superview === row, "Drag replicas/owners recover self-contained paint")
      XCTAssertFalse(background.isHidden)
      row.selectionManagedExternally = true
      row.removeFromSuperview()
      XCTAssertTrue(background.superview === row)
      XCTAssertFalse(sidebar.subviews.contains(background))
    }
  }

  func testControllerSwitchesSelectionImmediatelyAndGlidesWithoutMovingRows() throws {
    let time = Time()
    let clock = RadiusRowAnimationClock(now: { time.now }, automaticallyDriven: false)
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 760),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let root = try XCTUnwrap(window.contentView)
    let source = NSView(frame: root.bounds)
    root.addSubview(source)
    let suite = "SelectionGlideTests.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    func state(_ active: Int, revision: Int) -> RadiusNativeBrowserShellState {
      .init(revision: revision, shellId: "selection-glide", activeTabId: active,
        tabs: (1...10).map { .init(tabId: $0, title: "Tab \($0)", url: "https://example.test/\($0)", active: $0 == active) })
    }
    let controller = RadiusNativeBrowserShellController(sourceView: source,
      state: state(1, revision: 1), intentDelivery: .legacyJSON { _ in },
      sidebarPreferenceStore: .init(defaults: defaults), selectionAnimationClock: clock)
    controller.debugSetReducedMotion(false)
    XCTAssertTrue(controller.attach())
    defer { controller.detach() }
    root.layoutSubtreeIfNeeded()
    let original = try XCTUnwrap(controller.debugSelectionGlideFrame)
    let scene = RadiusSidebarSceneBuilder.build(state: state(10, revision: 2), style: .sidebarBrowser)
    let last = try XCTUnwrap(scene.rows.first { $0.tabIds == [10] })
    let lastFrame = controller.debugRowFrameInRoot(for: last.id)
    controller.update(state: state(10, revision: 2), animated: true)
    root.layoutSubtreeIfNeeded()
    XCTAssertEqual(controller.state.activeTabId, 10)
    XCTAssertEqual(controller.debugSelectionGlideFrame, original)
    XCTAssertTrue(controller.debugSelectionGlideAnimating)
    XCTAssertEqual(controller.debugRowFrameInRoot(for: last.id), lastFrame)
    time.now = 0.04; clock.advance()
    XCTAssertNotEqual(controller.debugSelectionGlideFrame, original)
    time.now = 0.08; clock.advance()
    XCTAssertFalse(controller.debugSelectionGlideAnimating)
    XCTAssertEqual(controller.debugRowFrameInRoot(for: last.id), lastFrame)
    controller.detach()
    XCTAssertEqual(clock.activeCount, 0)
  }
}
