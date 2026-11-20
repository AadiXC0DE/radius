import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeModelOwnerTests: XCTestCase {
  private func window() -> NSWindow {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: 700),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    return window
  }

  func testPhysicalRehostPreservesTheIndependentLogicalModel() throws {
    let model = window(), first = window(), second = window()
    defer { model.close(); first.close(); second.close() }
    let modelView = try XCTUnwrap(model.contentView)
    let controller = RadiusNativeBrowserShellController(
      sourceView: try XCTUnwrap(first.contentView), modelSourceView: modelView,
      state: .init(shellId: "model-owner"), intentHandler: { _ in })
    controller.debugSetReducedMotion(true)
    XCTAssertTrue(controller.attach())
    defer { controller.detach() }
    for destination in [second, first, second, first] {
      XCTAssertTrue(controller.rehost(to: try XCTUnwrap(destination.contentView)))
      XCTAssertTrue(controller.modelSourceView === modelView)
      XCTAssertFalse(controller.modelSourceView?.window === destination)
      XCTAssertTrue(destination.contentView!.subviews.contains {
        $0.accessibilityIdentifier() == "radius.native-shell.root"
      })
    }
    XCTAssertFalse([model, first, second].contains { $0.isVisible })
  }

  func testLegacySingleWindowModelDoesNotRetargetWhenPresentationMoves() throws {
    let original = window(), destination = window()
    defer { original.close(); destination.close() }
    let source = try XCTUnwrap(original.contentView)
    let controller = RadiusNativeBrowserShellController(sourceView: source,
      state: .init(shellId: "legacy-owner"), intentHandler: { _ in })
    controller.debugSetReducedMotion(true)
    XCTAssertTrue(controller.attach())
    defer { controller.detach() }
    XCTAssertTrue(controller.rehost(to: try XCTUnwrap(destination.contentView)))
    XCTAssertTrue(controller.modelSourceView === source)
  }

  func testMissingLogicalWindowFailsClosedInsteadOfUsingThePhysicalHost() throws {
    let presentation = window()
    defer { presentation.close() }
    let orphan = NSView(frame: .init(x: 0, y: 0, width: 1000, height: 700))
    let controller = RadiusNativeBrowserShellController(
      sourceView: try XCTUnwrap(presentation.contentView), modelSourceView: orphan,
      state: .init(shellId: "missing-owner"), intentHandler: { _ in })
    XCTAssertFalse(controller.attach())
    XCTAssertTrue(controller.modelSourceView === orphan)
    XCTAssertFalse(presentation.isVisible)
  }
}
