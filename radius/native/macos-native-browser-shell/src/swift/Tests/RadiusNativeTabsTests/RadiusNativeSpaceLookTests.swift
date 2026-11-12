import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeSpaceLookTests: XCTestCase {
  private func look() -> RadiusNativeSpaceLook {
    .init(appearance: "dark", colors: [.init(hex: "#44AADD", x: 0.2, y: 0.3), .init(hex: "#DD6655", x: 0.8, y: 0.7)],
      glass: true, transparency: 1, grain: 0.05, shiftWithTabs: true, takeSiteColor: true, drawings: "life")
  }
  func testWireRoundtripAndValidation() throws {
    let value = look()
    let state = RadiusNativeBrowserShellState(shellId: "look", spaceLook: value)
    let decoded = try JSONDecoder().decode(RadiusNativeBrowserShellState.self, from: JSONEncoder().encode(state))
    XCTAssertEqual(decoded.spaceLook, value)
    var invalid = value; invalid.colors[0].x = 2
    XCTAssertFalse(invalid.valid)
    let data = try JSONEncoder().encode(RadiusNativeBrowserShellState(shellId: "invalid", spaceLook: invalid))
    XCTAssertNil(try JSONDecoder().decode(RadiusNativeBrowserShellState.self, from: data).spaceLook)
    let space = RadiusNativeSpace(id: "a", name: "Research", color: "#44AADD", active: true, icon: "🧪")
    XCTAssertEqual(try JSONDecoder().decode(RadiusNativeSpace.self, from: JSONEncoder().encode(space)).icon, "🧪")
    XCTAssertEqual(RadiusNativeSpace.normalized([space]).first?.icon, "🧪")
  }
  func testLookPaintRespectsNativeGlassAndAccessibilityModes() throws {
    let backdrop = RadiusNativeWindowBackdropView(frame: .init(x: 0, y: 0, width: 400, height: 400))
    backdrop.update(path: CGPath(rect: backdrop.bounds, transform: nil))
    let value = look()
    backdrop.updateSpaceLook(value, dark: true)
    backdrop.applyEnvironment(active: true, reduceTransparency: false, increaseContrast: false)
    let paint = try XCTUnwrap(backdrop.subviews.compactMap { $0 as? RadiusNativeSpaceLookView }.first)
    XCTAssertEqual(paint.look, value)
    XCTAssertFalse(backdrop.glassView.isHidden)
    XCTAssertTrue(paint.dark)
    XCTAssertNil(paint.hitTest(.init(x: 20, y: 20)))
    var opaque = value; opaque.glass = false; opaque.transparency = 0
    backdrop.updateSpaceLook(opaque, dark: false)
    backdrop.applyEnvironment(active: true, reduceTransparency: false, increaseContrast: false)
    XCTAssertTrue(backdrop.glassView.isHidden)
    backdrop.applyEnvironment(active: true, reduceTransparency: true, increaseContrast: true)
    XCTAssertTrue(paint.reduceTransparency)
    XCTAssertTrue(paint.increaseContrast)
    backdrop.updateSpaceLook(nil, dark: false)
    XCTAssertFalse(backdrop.glassView.isHidden)
  }
}
