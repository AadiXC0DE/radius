import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor final class RadiusNativePanePresentationRecoveryTests: XCTestCase {
  func testVisibilityLeaseRestoresOnlyControlsItHidAndDoesNotChangeGeometry() {
    let root = NSView(), header = NSView(frame: .init(x: 3, y: 4, width: 50, height: 30))
    let divider = NSView(), intentionallyHidden = NSView()
    for view in [header, divider, intentionallyHidden] { root.addSubview(view) }
    intentionallyHidden.isHidden = true
    let lease = RadiusNativePaneControlVisibility(), original = header.frame
    for _ in 0..<3 {
      lease.hide([header, divider, intentionallyHidden])
      lease.hide([header, divider]) // Repeated layout must not lose the restore state.
      XCTAssertTrue(header.isHidden); XCTAssertTrue(divider.isHidden)
      lease.restore(); lease.restore()
      XCTAssertFalse(header.isHidden); XCTAssertFalse(divider.isHidden)
      XCTAssertTrue(intentionallyHidden.isHidden)
      XCTAssertEqual(header.frame, original)
    }
  }

  func testCleanupDoesNotUnhideRemovedOrReparentedControls() {
    let root = NSView(), other = NSView(), removed = NSView(), moved = NSView()
    root.addSubview(removed); root.addSubview(moved)
    let lease = RadiusNativePaneControlVisibility()
    lease.hide([removed, moved])
    removed.removeFromSuperview(); other.addSubview(moved)
    lease.restore()
    XCTAssertTrue(removed.isHidden); XCTAssertTrue(moved.isHidden)
  }

  func testHandoffDeadlineCannotBeExtendedByRetargetsAndResetsForNextDrag() {
    var wait = RadiusNativePaneHandoffDeadline()
    XCTAssertFalse(wait.hasExpired(at: 100))
    wait.begin(at: 100)
    for time in [100.08, 100.5, 101.9, 102.5] { wait.begin(at: time) }
    XCTAssertEqual(wait.expiresAt, 102)
    XCTAssertFalse(wait.hasExpired(at: 101.999))
    XCTAssertTrue(wait.hasExpired(at: 102))
    wait.reset()
    XCTAssertFalse(wait.hasExpired(at: 200))
    wait.begin(at: 200)
    XCTAssertEqual(wait.expiresAt, 202)
  }
}
