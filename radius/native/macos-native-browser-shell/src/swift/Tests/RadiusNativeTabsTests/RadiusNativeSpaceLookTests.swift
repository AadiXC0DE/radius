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
    XCTAssertFalse(backdrop.glassView.isHidden, "Opaque artwork covers the stable glass backing")
    for transparency in [0.01, 0.5, 1.0] {
      opaque.transparency = transparency
      backdrop.updateSpaceLook(opaque, dark: false)
      XCTAssertFalse(backdrop.glassView.isHidden, "The transparency slider always reveals native glass")
      XCTAssertEqual(backdrop.glassView.alphaValue, 1, "Only the artwork changes opacity")
    }
    backdrop.applyEnvironment(active: true, reduceTransparency: true, increaseContrast: true)
    XCTAssertTrue(paint.reduceTransparency)
    XCTAssertTrue(paint.increaseContrast)
    backdrop.updateSpaceLook(nil, dark: false)
    XCTAssertFalse(backdrop.glassView.isHidden)
  }

  private func renderGrain(_ amount: Double, dark: Bool, glass: Bool = false,
    contrast: Bool = false, width: Int = 256, scale: Int = 2,
    grainOnly: Bool = false, cached: Bool = false, transparency: Double = 0.34,
    backing: Bool = true, reduceTransparency: Bool = false) throws -> NSBitmapImageRep {
    let height = 128
    let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil,
      pixelsWide: width * scale, pixelsHigh: height * scale, bitsPerSample: 8, samplesPerPixel: 4,
      hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
    let context = try XCTUnwrap(NSGraphicsContext(bitmapImageRep: bitmap))
    NSGraphicsContext.saveGraphicsState()
    defer { NSGraphicsContext.restoreGraphicsState() }
    let cg = context.cgContext
    cg.scaleBy(x: CGFloat(scale), y: CGFloat(scale))
    cg.translateBy(x: 0, y: CGFloat(height)); cg.scaleBy(x: 1, y: -1)
    NSGraphicsContext.current = NSGraphicsContext(cgContext: cg, flipped: true)
    // Stand in for the glass material so its texture is measured over a real
    // background, rather than comparing invisible RGB in transparent pixels.
    if backing {
      cg.setFillColor(gray: dark ? 0.16 : 0.9, alpha: 1)
      cg.fill(CGRect(x: 0, y: 0, width: width, height: height))
    }
    if grainOnly {
      RadiusNativeSpaceGrain.draw(in: CGRect(x: 0, y: 0, width: width, height: height), amount: amount, context: cg)
      return bitmap
    }
    let view = RadiusNativeSpaceLookView(frame: .init(x: 0, y: 0, width: width, height: height))
    var value = look(); value.colors = [.init(hex: "#CDA8C5", x: 0.5, y: 0.5)]
    value.drawings = "none"; value.grain = amount; value.glass = glass; value.transparency = transparency
    view.look = value; view.dark = dark; view.increaseContrast = contrast; view.reduceTransparency = reduceTransparency
    if cached {
      let presentation = RadiusNativeSpaceBackdropPresentationView(frame: view.frame)
      presentation.updateEnvironment(active: true, reduceTransparency: reduceTransparency, increaseContrast: contrast)
      let appearance = RadiusNativeSpaceBackdropAppearance(theme: .init(accentColor: .rgb255(100, 120, 200)),
        look: value, dark: dark)
      // The onscreen layer composites its cached artwork over the material.
      // draw(_:) is an export helper which deliberately clears that material.
      try XCTUnwrap(presentation.image(for: appearance)).draw(in: view.bounds, from: .zero,
        operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
    } else {
      view.draw(view.bounds)
    }
    return bitmap
  }

  private func grainDifference(_ a: NSBitmapImageRep, _ b: NSBitmapImageRep) throws -> (mean: Double, coverage: Double, maximum: Double) {
    var difference = 0.0, changed = 0.0, count = 0.0, maximum = 0.0
    for y in stride(from: 0, to: a.pixelsHigh, by: 3) {
      for x in stride(from: 0, to: a.pixelsWide, by: 3) {
        let left = try XCTUnwrap(a.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB))
        let right = try XCTUnwrap(b.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB))
        let delta = abs(left.redComponent - right.redComponent)
        difference += delta; changed += delta > 1.0 / 255 ? 1 : 0; count += 1; maximum = max(maximum, delta)
      }
    }
    return (difference / count, changed / count, maximum)
  }

  func testGrainIsVisibleAtLowValuesAndGrowsAcrossTheRange() throws {
    for dark in [false, true] {
      for glass in [false, true] {
        let clean = try renderGrain(0, dark: dark, glass: glass)
        let low = try renderGrain(0.05, dark: dark, glass: glass)
        let medium = try renderGrain(0.25, dark: dark, glass: glass)
        let high = try renderGrain(0.75, dark: dark, glass: glass)
        let maximum = try renderGrain(1, dark: dark, glass: glass)
        let lowDelta = try grainDifference(clean, low)
        if glass {
          // Glass has only a low-alpha tint. Its texture must be attenuated by
          // that tint instead of creating opaque specks to meet a coverage goal.
          XCTAssertGreaterThan(lowDelta.mean, 0.0001, "Glass retains a subtle texture within its tint")
        } else {
          XCTAssertGreaterThan(lowDelta.coverage, 0.3, "Even 5% should texture the surface, not leave isolated dots")
        }
        XCTAssertGreaterThan(try grainDifference(clean, medium).mean, lowDelta.mean * 1.4)
        XCTAssertGreaterThan(try grainDifference(clean, high).mean, try grainDifference(clean, medium).mean * 1.25)
        XCTAssertGreaterThan(try grainDifference(clean, maximum).mean, try grainDifference(clean, high).mean)
        XCTAssertLessThanOrEqual(try grainDifference(clean, maximum).maximum, 0.12 + 1.0 / 255,
          "Even maximum grain stays within the subtle opacity ceiling")
        XCTAssertEqual(try grainDifference(low, renderGrain(0.05, dark: dark, glass: glass)).mean, 0,
          "Repainting never regenerates or animates noise")
        if let folder = ProcessInfo.processInfo.environment["RADIUS_GRAIN_ARTIFACTS"], !glass {
          let url = URL(fileURLWithPath: folder, isDirectory: true)
          try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
          for (label, bitmap) in [("0", clean), ("5", low), ("25", medium), ("75", high), ("100", maximum)] {
            try bitmap.representation(using: .png, properties: [:])?.write(to:
              url.appendingPathComponent("grain-\(dark ? "dark" : "light")-\(label).png"))
          }
        }
      }
    }
  }

  func testGrainKeepsZeroCleanAndRespectsContrast() throws {
    XCTAssertEqual(RadiusNativeSpaceGrain.opacity(for: 0), 0)
    XCTAssertEqual(RadiusNativeSpaceGrain.opacity(for: .nan), 0)
    XCTAssertEqual(RadiusNativeSpaceGrain.opacity(for: 1), 0.12, accuracy: 0.00001)
    for amount in stride(from: 0.0, through: 1.0, by: 0.01) {
      XCTAssertLessThanOrEqual(RadiusNativeSpaceGrain.opacity(for: amount), 0.12)
    }
    XCTAssertEqual(RadiusNativeSpaceGrain.opacity(for: 2), RadiusNativeSpaceGrain.opacity(for: 1))
    XCTAssertTrue(RadiusNativeSpaceGrain.texture === RadiusNativeSpaceGrain.texture)
    for dark in [false, true] {
      XCTAssertEqual(try grainDifference(renderGrain(0, dark: dark, contrast: true),
        renderGrain(1, dark: dark, contrast: true)).mean, 0,
        "Increased Contrast continues to suppress decorative grain")
    }
  }

  func testGrainStaysAnchoredWhenResizingAtBothDisplayScales() throws {
    for scale in [1, 2] {
      let small = try renderGrain(0.25, dark: false, width: 128, scale: scale, grainOnly: true)
      let large = try renderGrain(0.25, dark: false, width: 512, scale: scale, grainOnly: true)
      XCTAssertLessThanOrEqual(try grainDifference(small, large).maximum, 1.0 / 255 + 0.00001,
        "The same corner retains its grain positions and density, within one level of bitmap rounding")
    }
  }

  func testCachedBackdropPreservesGrain() throws {
    for dark in [false, true] {
      let actual = try renderGrain(0.25, dark: dark)
      let cached = try renderGrain(0.25, dark: dark, cached: true)
      XCTAssertLessThan(try grainDifference(actual, cached).mean, 0.005,
        "The cached space presentation must retain the texture and its alignment")
    }
  }

  func testTransparencyOwnsOpacityWithAndWithoutGrain() throws {
    for dark in [false, true] {
      for cached in [false, true] {
        for transparency in [0.0, 0.25, 0.75, 1.0] {
          for grain in [0.0, 0.5, 1.0] {
            let bitmap = try renderGrain(grain, dark: dark, cached: cached,
              transparency: transparency, backing: false)
            for (x, y) in [(12, 20), (150, 100), (380, 220)] {
              let pixel = try XCTUnwrap(bitmap.colorAt(x: x, y: y))
              XCTAssertEqual(pixel.alphaComponent, 1-transparency, accuracy: 1.0/255,
                "Grain must not change theme opacity: t=\(transparency), g=\(grain), cached=\(cached)")
            }
          }
        }
      }
    }
  }

  func testGlassGrainPreservesTintAlphaAndReducedTransparencyStaysOpaque() throws {
    for dark in [false, true] {
      let clean = try renderGrain(0, dark: dark, glass: true, backing: false)
      let textured = try renderGrain(1, dark: dark, glass: true, backing: false)
      let accessible = try renderGrain(1, dark: dark, glass: true, transparency: 1,
        backing: false, reduceTransparency: true)
      for (x, y) in [(12, 20), (150, 100), (380, 220)] {
        XCTAssertEqual(try XCTUnwrap(clean.colorAt(x: x, y: y)).alphaComponent,
          try XCTUnwrap(textured.colorAt(x: x, y: y)).alphaComponent, accuracy: 1.0/255,
          "Grain must not add a veil over Glass")
        XCTAssertEqual(try XCTUnwrap(accessible.colorAt(x: x, y: y)).alphaComponent, 1, accuracy: 1.0/255)
      }
    }
  }

  func testGrainFadesWithTransparencyRatherThanRemainingAsAVeil() throws {
    for dark in [false, true] {
      let opaqueEffect = try grainDifference(renderGrain(0, dark: dark, transparency: 0),
        renderGrain(1, dark: dark, transparency: 0)).mean
      for transparency in [0.0, 0.25, 0.75, 1.0] {
        let clean = try renderGrain(0, dark: dark, transparency: transparency)
        let textured = try renderGrain(1, dark: dark, transparency: transparency)
        XCTAssertEqual(try grainDifference(clean, textured).mean, opaqueEffect * (1-transparency),
          accuracy: 1.0/255, "Grain follows the surface's opacity without an independent haze")
        if let folder = ProcessInfo.processInfo.environment["RADIUS_GRAIN_ARTIFACTS"] {
          let url = URL(fileURLWithPath: folder, isDirectory: true)
          try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
          try textured.representation(using: .png, properties: [:])?.write(to: url.appendingPathComponent(
            "transparency-\(dark ? "dark" : "light")-\(Int(transparency * 100))-grain-100.png"))
        }
      }
    }
  }
}
