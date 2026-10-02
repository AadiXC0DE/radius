import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeGlassEffectTests: XCTestCase {
  func testProductionChoosesOneVersionAppropriateMaterialForEveryPlacement() {
    for placement in RadiusNativeGlassEffectView.Placement.allCases {
      let backdrop = RadiusNativeGlassEffectView(placement: placement, cornerRadius: 12)
      if #available(macOS 26.0, *) {
        XCTAssertTrue(backdrop.usesLiquidGlass)
        XCTAssertTrue(backdrop.effectView is NSGlassEffectView)
        XCTAssertFalse(backdrop.subviews.contains { $0 is NSVisualEffectView })
      } else {
        XCTAssertFalse(backdrop.usesLiquidGlass)
        XCTAssertTrue(backdrop.effectView is NSVisualEffectView)
      }
      XCTAssertTrue(backdrop.effectView.superview === backdrop)
      XCTAssertNil(backdrop.hitTest(.zero), "Paint must never intercept shell input")
      XCTAssertEqual(backdrop.subviews.count, 2, "One effect plus an opaque accessibility fallback")
    }
  }

  func testRealLiquidGlassUsesPublicStyleTintAndCornerAPIs() throws {
    guard #available(macOS 26.0, *) else {
      throw XCTSkip("Real Liquid Glass requires a macOS 26+ runtime; this host only validates the fallback")
    }
    for placement in RadiusNativeGlassEffectView.Placement.allCases {
      let backdrop = RadiusNativeGlassEffectView(placement: placement, cornerRadius: 12)
      let glass = try XCTUnwrap(backdrop.effectView as? NSGlassEffectView)
      XCTAssertEqual(glass.style, .regular)
      XCTAssertEqual(glass.cornerRadius, 12)
      XCTAssertNotNil(glass.contentView)
      let tint = NSColor.systemPurple.withAlphaComponent(0.12)
      backdrop.setTintColor(tint)
      XCTAssertEqual(glass.tintColor, tint)
      backdrop.setCornerRadius(18)
      XCTAssertEqual(glass.cornerRadius, 18)
      backdrop.setTintColor(nil)
      XCTAssertNil(glass.tintColor)
    }
  }

  func testCompatibilityMaterialsRetainTheirSamplingAndActiveState() throws {
    for placement in RadiusNativeGlassEffectView.Placement.allCases {
      let backdrop = RadiusNativeGlassEffectView(placement: placement, cornerRadius: 12,
        preferLiquidGlass: false)
      let material = try XCTUnwrap(backdrop.effectView as? NSVisualEffectView)
      XCTAssertFalse(backdrop.usesLiquidGlass)
      XCTAssertEqual(material.material, placement == .window ? .sidebar : .popover)
      XCTAssertEqual(material.blendingMode, placement == .overlay ? .withinWindow : .behindWindow)
      XCTAssertEqual(material.state, placement == .window ? .followsWindowActiveState : .active)
      let mask = try XCTUnwrap(material.maskImage)
      backdrop.setCornerRadius(12)
      XCTAssertTrue(material.maskImage === mask, "Repeated paints must reuse the stretchable mask")
      backdrop.setCornerRadius(18)
      XCTAssertEqual(material.maskImage?.size, CGSize(width: 37, height: 37))
      backdrop.setCornerRadius(0)
      XCTAssertNil(material.maskImage)
    }
  }

  func testAccessibilityChangesReuseTheEffectAndProduceAnOpaqueSurface() throws {
    for placement in RadiusNativeGlassEffectView.Placement.allCases {
      for preferGlass in [false, true] {
        let backdrop = RadiusNativeGlassEffectView(placement: placement, cornerRadius: 12,
          preferLiquidGlass: preferGlass)
        let effect = backdrop.effectView
        let solid = try XCTUnwrap(backdrop.subviews.last)
        for dark in [false, true] {
          backdrop.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
          for reduced in [false, true] { for contrast in [false, true] {
            backdrop.applyEnvironment(reduceTransparency: reduced, increaseContrast: contrast)
            XCTAssertEqual(effect.isHidden, reduced || contrast)
            XCTAssertEqual(solid.isHidden, !reduced && !contrast)
            XCTAssertEqual(solid.layer?.backgroundColor?.alpha, 1)
            XCTAssertEqual(solid.layer?.cornerRadius, 12)
            XCTAssertTrue(backdrop.effectView === effect)
          }}
        }
        backdrop.applyEnvironment(reduceTransparency: false, increaseContrast: false)
        XCTAssertFalse(effect.isHidden)
        XCTAssertTrue(solid.isHidden)
      }
    }
  }

  func testResizingKeepsTheEffectAndFallbackInTheSameBounds() {
    let backdrop = RadiusNativeGlassEffectView(placement: .overlay, cornerRadius: 12)
    let effect = backdrop.effectView
    for size in [CGSize(width: 186, height: 96), CGSize(width: 320, height: 216),
                 CGSize(width: 720, height: 480)] {
      backdrop.frame = CGRect(origin: .zero, size: size)
      backdrop.layout()
      XCTAssertEqual(effect.frame, backdrop.bounds)
      XCTAssertEqual(backdrop.subviews.last?.frame, backdrop.bounds)
      XCTAssertTrue(backdrop.effectView === effect)
    }
  }

  func testHoverCardRebuildPreservesItsSingleGlassAndAccessibleControls() throws {
    let data = Data("""
      {"anchorRect":{"x":0,"y":0,"width":180,"height":32},
       "title":"Source","url":"https://source.test","host":"source.test"}
      """.utf8)
    let request = try JSONDecoder().decode(RadiusNativeTabHoverCardRequest.self, from: data)
    let content = RadiusNativeTabHoverCardContentView(request: request)
    let glass = try XCTUnwrap(content.subviews.first as? RadiusNativeGlassEffectView)
    let actions = content.debugActionButtonIDs
    for _ in 0..<3 {
      content.apply(request)
      XCTAssertTrue(content.subviews.first === glass)
      XCTAssertEqual(content.subviews.filter { $0 is RadiusNativeGlassEffectView }.count, 1)
      XCTAssertEqual(content.debugActionButtonIDs, actions)
      XCTAssertFalse((content.accessibilityChildren() as? [NSView] ?? []).contains { $0 === glass })
      XCTAssertNil(glass.hitTest(.zero))
    }
    content.prepareForRemoval()
  }
}
