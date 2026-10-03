import AppKit
import QuartzCore
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeOmniboxGlassTests: XCTestCase {
  private let card = CGRect(x: 24, y: 0, width: 720, height: 216)

  func testNativeGlassCoversBothPresentersWithAccessibleOpaqueFallbacks() {
    for dark in [false, true] {
      for palette in [false, true] {
        for reduced in [false, true] {
          for contrast in [false, true] {
            let theme = RadiusNativeOmniboxPanelTheme(dark: dark, commandPalette: palette)
            let paint = RadiusNativeOmniboxPanelPaintView(frame: CGRect(x: 0, y: 0, width: 768, height: 280))
            paint.update(card: card, theme: theme, increasedContrast: contrast, reduceTransparency: reduced)
            let glass = paint.subviews.compactMap { $0 as? RadiusNativeGlassEffectView }.first
            let shouldUseGlass = (palette || glass?.usesLiquidGlass == true) && !reduced && !contrast
            XCTAssertEqual(glass?.isHidden, !shouldUseGlass)
            XCTAssertEqual(glass?.frame, card)
            XCTAssertEqual(glass?.cornerRadius, theme.cornerRadius)
            if let fallback = glass?.effectView as? NSVisualEffectView {
              XCTAssertEqual(fallback.blendingMode, .withinWindow)
              XCTAssertEqual(fallback.material, .popover)
              XCTAssertEqual(fallback.state, .active)
              XCTAssertNotNil(fallback.maskImage)
            } else if #available(macOS 26.0, *) {
              XCTAssertNotNil(glass?.effectView as? NSGlassEffectView)
            }
            XCTAssertNil(glass?.hitTest(CGPoint(x: card.midX, y: card.midY)))
            XCTAssertNil(paint.hitTest(CGPoint(x: card.midX, y: card.midY)))
            let fill = paint.layer?.sublayers?.compactMap { $0 as? CAShapeLayer }.first
            let glassAlpha: CGFloat = glass?.usesLiquidGlass == true ? 0 : CGFloat(theme.glassTint.alpha)
            XCTAssertEqual(fill?.fillColor?.alpha, shouldUseGlass ? glassAlpha : 1)
            XCTAssertEqual(fill?.path?.boundingBoxOfPath, card)
            XCTAssertEqual(fill?.lineWidth, palette ? 0 : contrast ? 1.5 : 0)
          }
        }
      }
    }
  }

  func testChangingAccessibilityAndAppearanceRetargetsTheExistingMaterial() throws {
    let paint = RadiusNativeOmniboxPanelPaintView(frame: CGRect(x: 0, y: 0, width: 768, height: 280))
    let light = RadiusNativeOmniboxPanelTheme(dark: false, commandPalette: true)
    let dark = RadiusNativeOmniboxPanelTheme(dark: true, commandPalette: true)
    paint.update(card: card, theme: light, increasedContrast: false)
    let glass = try XCTUnwrap(paint.subviews.compactMap { $0 as? RadiusNativeGlassEffectView }.first)
    XCTAssertFalse(glass.isHidden)
    paint.update(card: card, theme: light, increasedContrast: false, reduceTransparency: true)
    XCTAssertTrue(glass.isHidden)
    paint.update(card: card, theme: dark, increasedContrast: false)
    XCTAssertFalse(glass.isHidden)
    XCTAssertEqual(glass.appearance?.name, .darkAqua)
    let smaller = CGRect(x: 24, y: 0, width: 320, height: 120)
    paint.update(card: smaller, theme: dark, increasedContrast: false)
    XCTAssertEqual(glass.frame, smaller)
    XCTAssertEqual(paint.subviews.compactMap { $0 as? RadiusNativeGlassEffectView }.count, 1)
    paint.reset()
    XCTAssertTrue(glass.isHidden)
    paint.update(card: smaller, theme: dark, increasedContrast: false)
    XCTAssertFalse(glass.isHidden)
  }

  func testShadowHasNoOpaqueFillBehindGlass() throws {
    let paint = RadiusNativeOmniboxPanelPaintView(frame: CGRect(x: 0, y: 0, width: 768, height: 280))
    paint.update(card: card, theme: .init(dark: false, commandPalette: true), increasedContrast: false)
    let shadow = try XCTUnwrap(paint.subviews.first)
    let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 768, pixelsHigh: 280,
      bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
      bytesPerRow: 0, bitsPerPixel: 0))
    bitmap.size = paint.bounds.size
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = try XCTUnwrap(NSGraphicsContext(bitmapImageRep: bitmap))
    NSColor.clear.setFill()
    paint.bounds.fill(using: .copy)
    shadow.draw(shadow.bounds)
    NSGraphicsContext.restoreGraphicsState()
    // The center must be transparent regardless of bitmap coordinate orientation.
    XCTAssertEqual(try XCTUnwrap(bitmap.colorAt(x: 384, y: 140)).alphaComponent, 0)
  }

  func testGlassRevealUses80msAndReducedMotionSettlesBothLayers() throws {
    let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 800, height: 400),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let root = NSView(frame: CGRect(x: 0, y: 0, width: 800, height: 400))
    window.contentView = root
    let paint = RadiusNativeOmniboxPanelPaintView(frame: CGRect(x: 0, y: 0, width: 768, height: 280))
    root.addSubview(paint)
    paint.update(card: card, theme: .init(dark: false, commandPalette: true), increasedContrast: false)
    let glass = try XCTUnwrap(paint.subviews.compactMap { $0 as? RadiusNativeGlassEffectView }.first)
    glass.layer?.speed = 0
    paint.reveal(reducedMotion: false)
    let fade = try XCTUnwrap(glass.layer?.animation(forKey: "radius.omnibox.reveal") as? CABasicAnimation)
    XCTAssertEqual(fade.keyPath, "opacity")
    XCTAssertEqual(fade.duration, RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000)
    paint.reveal(reducedMotion: true)
    XCTAssertNil(glass.layer?.animation(forKey: "radius.omnibox.reveal"))
    XCTAssertFalse(window.isVisible)
  }
}
