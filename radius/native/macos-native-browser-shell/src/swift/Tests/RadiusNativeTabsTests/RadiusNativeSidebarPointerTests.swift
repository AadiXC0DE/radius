import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeSidebarPointerTests: XCTestCase {
  private final class PointerWindow: NSWindow {
    var pointer = NSPoint(x: -100, y: -100)
    override var mouseLocationOutsideOfEventStream: NSPoint { pointer }
  }
  private final class Target: NSView, RadiusNativeSidebarPointerTarget {
    var hovered = false { didSet { RadiusNativeSidebarPointer.record(self, hovered: hovered) } }
    func reconcileSidebarPointerHover(at point: NSPoint?) {
      hovered = RadiusNativeSidebarPointer.contains(point, in: self)
    }
  }

  func testOneHitChainClearsStaleNativeHoverAndRejectsOcclusionAndMovingPages() throws {
    let window = PointerWindow(contentRect: .init(x: -12000, y: -12000, width: 400, height: 500),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let root = try XCTUnwrap(window.contentView)
    let page = RadiusNativeSpacePageView(frame: root.bounds)
    root.addSubview(page)
    let parent = Target(frame: .init(x: 10, y: 120, width: 200, height: 100))
    let child = Target(frame: .init(x: 20, y: 20, width: 40, height: 40))
    let neighbor = Target(frame: .init(x: 10, y: 250, width: 200, height: 50))
    page.addSubview(parent); parent.addSubview(child); page.addSubview(neighbor)
    neighbor.hovered = true // A native enter whose exit was never delivered.
    window.pointer = child.convert(.init(x: 10, y: 10), to: nil)
    RadiusNativeSidebarPointer.reconcile(in: window)
    XCTAssertTrue(parent.hovered); XCTAssertTrue(child.hovered); XCTAssertFalse(neighbor.hovered)

    let cover = NSView(frame: child.convert(child.bounds, to: root))
    root.addSubview(cover)
    RadiusNativeSidebarPointer.reconcile(in: window)
    XCTAssertFalse(parent.hovered); XCTAssertFalse(child.hovered)
    cover.removeFromSuperview()
    RadiusNativeSidebarPointer.reconcile(in: window)
    XCTAssertTrue(parent.hovered); XCTAssertTrue(child.hovered)

    // Eligibility changes reconcile without any pointer movement.
    page.acceptsSpaceInput = false
    XCTAssertFalse(parent.hovered); XCTAssertFalse(child.hovered)
    page.acceptsSpaceInput = true
    XCTAssertTrue(parent.hovered); XCTAssertTrue(child.hovered)
    window.pointer = .init(x: -100, y: -100)
    RadiusNativeSidebarPointer.reconcile(in: window)
    XCTAssertFalse(parent.hovered); XCTAssertFalse(child.hovered)
    XCTAssertFalse(window.isVisible)
  }

  func testHoveredTargetsAreNotRetainedAfterRemoval() throws {
    let window = PointerWindow(contentRect: .init(x: -12000, y: -12000, width: 300, height: 300),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    weak var removed: Target?
    autoreleasepool {
      let target = Target(frame: .init(x: 10, y: 10, width: 100, height: 100))
      window.contentView?.addSubview(target)
      target.hovered = true
      removed = target
      target.removeFromSuperview()
    }
    XCTAssertNil(removed)
    RadiusNativeSidebarPointer.reconcile(in: window)
  }
}
