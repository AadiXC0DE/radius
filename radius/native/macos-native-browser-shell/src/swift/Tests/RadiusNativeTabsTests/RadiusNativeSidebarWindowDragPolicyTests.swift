import XCTest
@testable import RadiusNativeTabs

/// View-free policy coverage only. Actual hit testing, inactive window ordering,
/// Window Server motion/Spaces and cancellation still require isolated UI runs.
final class RadiusNativeSidebarWindowDragPolicyTests: XCTestCase {
  private var eligible: RadiusNativeSidebarWindowDragPolicy.Context {
    .init(isPrimaryMouseDown: true, isControlClick: false, hasFiniteLocation: true,
      eventMatchesWindow: true, ownsBackgroundHit: true, ownerEnabled: true,
      viewVisible: true, windowVisible: true, windowMovable: true,
      windowMiniaturized: false, windowFullscreen: false, hasModalOrSheet: false)
  }

  func testDefaultContextFailsClosed() {
    XCTAssertFalse(RadiusNativeSidebarWindowDragPolicy.allows(.init()))
  }

  func testEligibleBackgroundHandsOffToAppKit() {
    XCTAssertTrue(RadiusNativeSidebarWindowDragPolicy.allows(eligible))
  }

  func testDragMoveUpScrollAndNonPrimaryEventsCannotStart() {
    var context = eligible
    context.isPrimaryMouseDown = false
    XCTAssertFalse(RadiusNativeSidebarWindowDragPolicy.allows(context))
  }

  func testControlClickRemainsAvailableForContextMenus() {
    var context = eligible
    context.isControlClick = true
    XCTAssertFalse(RadiusNativeSidebarWindowDragPolicy.allows(context))
  }

  func testNonFiniteEventCoordinatesCannotStart() {
    var context = eligible
    context.hasFiniteLocation = false
    XCTAssertFalse(RadiusNativeSidebarWindowDragPolicy.allows(context))
  }

  func testDifferentOrMissingEventWindowCannotStart() {
    var context = eligible
    context.eventMatchesWindow = false
    XCTAssertFalse(RadiusNativeSidebarWindowDragPolicy.allows(context))
  }

  func testForwardedRowControlTextOrScrollbarHitsCannotStart() {
    var context = eligible
    context.ownsBackgroundHit = false
    XCTAssertFalse(RadiusNativeSidebarWindowDragPolicy.allows(context))
  }

  func testDetachedFullscreenOrTabDraggingOwnerCannotStart() {
    var context = eligible
    context.ownerEnabled = false
    XCTAssertFalse(RadiusNativeSidebarWindowDragPolicy.allows(context))
  }

  func testHiddenOrTransparentAncestorsCannotStart() {
    var context = eligible
    context.viewVisible = false
    XCTAssertFalse(RadiusNativeSidebarWindowDragPolicy.allows(context))
  }

  func testHiddenWindowCannotStart() {
    var context = eligible
    context.windowVisible = false
    XCTAssertFalse(RadiusNativeSidebarWindowDragPolicy.allows(context))
  }

  func testHostImmovablePolicyIsNeverOverridden() {
    var context = eligible
    context.windowMovable = false
    XCTAssertFalse(RadiusNativeSidebarWindowDragPolicy.allows(context))
  }

  func testMiniaturizedWindowCannotStart() {
    var context = eligible
    context.windowMiniaturized = true
    XCTAssertFalse(RadiusNativeSidebarWindowDragPolicy.allows(context))
  }

  func testNativeFullscreenCannotStart() {
    var context = eligible
    context.windowFullscreen = true
    XCTAssertFalse(RadiusNativeSidebarWindowDragPolicy.allows(context))
  }

  func testSheetOrApplicationModalCannotStart() {
    var context = eligible
    context.hasModalOrSheet = true
    XCTAssertFalse(RadiusNativeSidebarWindowDragPolicy.allows(context))
  }

  func testRestoredEligibilityDoesNotNeedMouseUpOrAReset() {
    var context = eligible
    XCTAssertTrue(RadiusNativeSidebarWindowDragPolicy.allows(context))
    context.ownerEnabled = false
    XCTAssertFalse(RadiusNativeSidebarWindowDragPolicy.allows(context))
    context = eligible
    XCTAssertTrue(RadiusNativeSidebarWindowDragPolicy.allows(context))
  }

  func testRepeatedHandoffsRetainNoWindowOrGestureState() {
    let context = eligible
    for _ in 0..<100 { XCTAssertTrue(RadiusNativeSidebarWindowDragPolicy.allows(context)) }
    XCTAssertEqual(context, eligible)
  }
}
