import AppKit
import QuartzCore
import XCTest
@testable import RadiusNativeTabs

/// Unattached views only; these tests do not move the user's pointer or open windows.
final class RadiusNativeSidebarResizeHandleTests: XCTestCase {
  @MainActor private func mouse(_ type: NSEvent.EventType, x: CGFloat = 3) throws -> NSEvent {
    try XCTUnwrap(NSEvent.mouseEvent(with: type, location: .init(x: x, y: 100),
      modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil,
      eventNumber: 1, clickCount: 1, pressure: 1))
  }

  @MainActor private func hover(_ type: NSEvent.EventType) throws -> NSEvent {
    try XCTUnwrap(NSEvent.enterExitEvent(with: type, location: .init(x: 3, y: 100),
      modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil,
      eventNumber: 1, trackingNumber: 1, userData: nil))
  }

  @MainActor func testBarAppearsOnHoverAndStaysVisibleWhenDraggingOutside() throws {
    let handle = RadiusNativeSidebarResizeHandle(frame: .init(x: 0, y: 0, width: 6, height: 800))
    let indicator = try XCTUnwrap(handle.layer?.sublayers?.first)
    XCTAssertEqual(indicator.opacity, 0)
    handle.mouseEntered(with: try hover(.mouseEntered))
    XCTAssertEqual(indicator.opacity, 0.55)
    if !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
      let fade = try XCTUnwrap(indicator.animation(forKey: "sidebar-resize-opacity"))
      XCTAssertEqual(fade.duration, RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000)
    }
    handle.mouseDown(with: try mouse(.leftMouseDown))
    XCTAssertEqual(indicator.opacity, 1)
    handle.mouseExited(with: try hover(.mouseExited))
    XCTAssertEqual(indicator.opacity, 1)
    handle.mouseDragged(with: try mouse(.leftMouseDragged, x: 90))
    XCTAssertEqual(indicator.opacity, 1)
    handle.mouseUp(with: try mouse(.leftMouseUp, x: 90))
    XCTAssertEqual(indicator.opacity, 0)
  }

  @MainActor func testReleaseOverHandleKeepsHoverUntilExit() throws {
    let handle = RadiusNativeSidebarResizeHandle(frame: .init(x: 0, y: 0, width: 6, height: 800))
    let indicator = try XCTUnwrap(handle.layer?.sublayers?.first)
    handle.mouseDown(with: try mouse(.leftMouseDown))
    handle.mouseUp(with: try mouse(.leftMouseUp))
    XCTAssertEqual(indicator.opacity, 0.55)
    handle.mouseExited(with: try hover(.mouseExited))
    XCTAssertEqual(indicator.opacity, 0)
  }

  @MainActor func testBarIsRightAlignedAndTracksBoundsWithoutGeometryAnimation() throws {
    let handle = RadiusNativeSidebarResizeHandle(frame: .init(x: 0, y: 0, width: 10, height: 800))
    let indicator = try XCTUnwrap(handle.layer?.sublayers?.first)
    handle.layout()
    XCTAssertEqual(indicator.frame, CGRect(x: 5, y: 16, width: 3, height: 768))
    XCTAssertEqual(indicator.frame.maxX, handle.bounds.maxX - 2)
    handle.setFrameSize(.init(width: 12, height: 600))
    handle.layout()
    XCTAssertEqual(indicator.frame, CGRect(x: 7, y: 16, width: 3, height: 568))
    XCTAssertTrue(handle.bounds.contains(indicator.frame))
    XCTAssertNil(indicator.animation(forKey: "bounds"))
    XCTAssertNil(indicator.animation(forKey: "position"))
    XCTAssertTrue(handle.hitTest(.init(x: 4, y: 100)) === handle)
    XCTAssertEqual(handle.accessibilityRole(), .splitter)
    XCTAssertEqual(handle.accessibilityLabel(), "Resize tabs sidebar")
  }

  @MainActor func testIndicatorDoesNotChangeHandleFrameOrRequestResize() throws {
    let originalFrame = RadiusNativeSidebarResizeHandle.hitFrame(sidebarWidth: 248, height: 800)
    let handle = RadiusNativeSidebarResizeHandle(frame: originalFrame)
    var resizeRequests = 0
    handle.onResize = { _ in resizeRequests += 1 }
    handle.layout()
    handle.mouseEntered(with: try hover(.mouseEntered))
    handle.mouseDown(with: try mouse(.leftMouseDown, x: 248))
    handle.mouseUp(with: try mouse(.leftMouseUp, x: 248))
    handle.mouseExited(with: try hover(.mouseExited))
    XCTAssertEqual(handle.frame, originalFrame)
    XCTAssertEqual(handle.sidebarWidth, 220)
    XCTAssertEqual(resizeRequests, 0)
  }

  @MainActor func testHitboxAddsTwoPointsPerSideWithoutMovingOrResizingBar() throws {
    let parent = NSView(frame: CGRect(x: 0, y: 0, width: 1200, height: 800))
    let frame = RadiusNativeSidebarResizeHandle.hitFrame(sidebarWidth: 248, height: 800)
    XCTAssertEqual(frame, CGRect(x: 243, y: 0, width: 10, height: 800))
    let handle = RadiusNativeSidebarResizeHandle(frame: frame)
    parent.addSubview(handle)
    handle.layout()
    let indicator = try XCTUnwrap(handle.layer?.sublayers?.first)
    // These are the exact painted bounds before expanding the hit target.
    XCTAssertEqual(handle.convert(indicator.frame, to: parent),
      CGRect(x: 248, y: 16, width: 3, height: 768))
    for x: CGFloat in [243.5, 244.5, 251.5, 252.5] {
      XCTAssertTrue(parent.hitTest(CGPoint(x: x, y: 100)) === handle)
    }
    for x: CGFloat in [242.5, 253.5] {
      XCTAssertFalse(parent.hitTest(CGPoint(x: x, y: 100)) === handle)
    }
  }

  @MainActor func testDetachingClearsDragAndHoverWithoutAnimation() throws {
    let handle = RadiusNativeSidebarResizeHandle(frame: .init(x: 0, y: 0, width: 6, height: 800))
    let indicator = try XCTUnwrap(handle.layer?.sublayers?.first)
    handle.mouseDown(with: try mouse(.leftMouseDown))
    handle.viewDidMoveToWindow()
    XCTAssertEqual(indicator.opacity, 0)
    XCTAssertNil(indicator.animation(forKey: "sidebar-resize-opacity"))
  }
}
