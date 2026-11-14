import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeSpaceBackdropPresentationTests: XCTestCase {
  private func appearance(_ hex: String, glass: Bool = true) -> RadiusNativeSpaceBackdropAppearance {
    .init(theme: .init(accentColor: .rgb255(100, 120, 200)),
      look: .init(appearance: "inherit", colors: [.init(hex: hex, x: 0.5, y: 0.5)],
        glass: glass, transparency: 0, grain: 0, shiftWithTabs: false, takeSiteColor: false, drawings: "none"),
      dark: false)
  }

  private func pixel(_ view: NSView, x: Int = 50, y: Int = 50) throws -> NSColor {
    let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil,
      pixelsWide: 100, pixelsHigh: 100, bitsPerSample: 8, samplesPerPixel: 4,
      hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
    let context = try XCTUnwrap(NSGraphicsContext(bitmapImageRep: bitmap))
    NSGraphicsContext.saveGraphicsState()
    context.cgContext.translateBy(x: 0, y: 100)
    context.cgContext.scaleBy(x: 1, y: -1)
    NSGraphicsContext.current = NSGraphicsContext(cgContext: context.cgContext, flipped: true)
    view.draw(view.bounds)
    NSGraphicsContext.restoreGraphicsState()
    return try XCTUnwrap(bitmap.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB))
  }

  func testBlendPreservesTintAlphaAndCachesEndpointsAcrossFingerSamples() throws {
    let view = RadiusNativeSpaceBackdropPresentationView(frame: .init(x: 0, y: 0, width: 100, height: 100))
    let red = appearance("#FF0000"), blue = appearance("#0000FF")
    view.samples = [.init(appearance: red, weight: 1)]
    let start = try pixel(view)
    view.samples = [.init(appearance: blue, weight: 1)]
    let end = try pixel(view)
    XCTAssertGreaterThan(start.alphaComponent, 0.1)
    XCTAssertGreaterThan(start.redComponent, 0.9)
    XCTAssertGreaterThan(end.blueComponent, 0.9)
    for weight: CGFloat in [0.1, 0.5, 0.9, 0.3, 0] {
      view.samples = [.init(appearance: red, weight: 1-weight), .init(appearance: blue, weight: weight)]
      let mixed = try pixel(view)
      XCTAssertEqual(mixed.alphaComponent, start.alphaComponent, accuracy: 0.015)
      XCTAssertEqual(mixed.redComponent, 1-weight, accuracy: 0.035)
      XCTAssertEqual(mixed.blueComponent, weight, accuracy: 0.035)
    }
    XCTAssertEqual(view.rasterizationCount, 2, "No procedural gradients or grain redraw during tracking")
    XCTAssertNil(view.layer?.animationKeys(), "The page host supplies the only animation clock")
    view.updateEnvironment(active: true, reduceTransparency: true, increaseContrast: true)
    XCTAssertEqual(try pixel(view).alphaComponent, 1, accuracy: 0.01)
    XCTAssertEqual(view.rasterizationCount, 3, "Accessibility changes invalidate the cached artwork")
  }

  func testCachedArtworkMatchesTheActualLookAtAsymmetricPositions() throws {
    var look = try XCTUnwrap(appearance("#FF0000").look)
    look.colors = [.init(hex: "#FF0000", x: 0.15, y: 0.2), .init(hex: "#0044FF", x: 0.7, y: 0.9)]
    let endpoint = RadiusNativeSpaceBackdropAppearance(theme: appearance("#FF0000").theme,
      look: look, dark: false)
    let actual = RadiusNativeSpaceLookView(frame: .init(x: 0, y: 0, width: 100, height: 100))
    actual.look = look
    let presentation = RadiusNativeSpaceBackdropPresentationView(frame: actual.bounds)
    presentation.samples = [.init(appearance: endpoint, weight: 1)]
    for (x, y) in [(15, 20), (70, 90), (5, 85), (80, 10)] {
      let a = try pixel(actual, x: x, y: y), b = try pixel(presentation, x: x, y: y)
      XCTAssertEqual(a.redComponent, b.redComponent, accuracy: 0.035)
      XCTAssertEqual(a.blueComponent, b.blueComponent, accuracy: 0.035)
      XCTAssertEqual(a.alphaComponent, b.alphaComponent, accuracy: 0.015)
    }
  }

  func testCompositorReusesTexturesAcrossTrackingResetAndReversal() throws {
    let view = RadiusNativeSpaceBackdropPresentationView(frame: .init(x: 0, y: 0, width: 100, height: 100))
    let red = appearance("#FF0000"), blue = appearance("#0000FF")
    view.samples = [.init(appearance: red, weight: 0.75), .init(appearance: blue, weight: 0.25)]
    view.updateLayer()
    let layers = try XCTUnwrap(view.layer?.sublayers)
    XCTAssertEqual(layers.count, 2)
    let texture = layers[0].contents as AnyObject?
    for weight: CGFloat in [0.4, 0.6, 0.9, 0.5, 0.2] {
      view.samples = [.init(appearance: red, weight: 1-weight), .init(appearance: blue, weight: weight)]
      view.updateLayer()
      XCTAssertTrue(view.layer?.sublayers?[0] === layers[0])
      XCTAssertTrue(layers[0].contents as AnyObject? === texture)
      XCTAssertEqual(layers[1].opacity, Float(weight))
      XCTAssertNil(layers[0].animationKeys(), "Finger samples never introduce another animation clock")
    }
    view.samples = []; view.updateLayer()
    XCTAssertTrue(layers.allSatisfy { $0.contents == nil && $0.isHidden })
    view.samples = [.init(appearance: blue, weight: 0.6), .init(appearance: red, weight: 0.4)]
    view.updateLayer()
    XCTAssertEqual(view.rasterizationCount, 2, "Returning to a warm Space must not regenerate artwork")
    view.setFrameSize(.init(width: 110, height: 100)); view.updateLayer()
    XCTAssertEqual(view.rasterizationCount, 4, "A resize requires correctly sized textures")
  }

  func testRetainedShellsShareWindowArtworkCache() throws {
    _ = NSApplication.shared
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 100, height: 100),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let a = RadiusNativeSpaceBackdropPresentationView(frame: window.contentView!.bounds)
    let b = RadiusNativeSpaceBackdropPresentationView(frame: a.bounds)
    window.contentView!.addSubview(a); window.contentView!.addSubview(b)
    let paint = appearance("#4455FF")
    XCTAssertTrue(a.image(for: paint) === b.image(for: paint))
    XCTAssertEqual(a.rasterizationCount, 1)
    XCTAssertEqual(b.rasterizationCount, 0)
    b.updateEnvironment(active: true, reduceTransparency: true, increaseContrast: false)
    XCTAssertFalse(a.image(for: paint) === b.image(for: paint))
    XCTAssertEqual(b.rasterizationCount, 1)
  }

  func testWindowServerBlendMatchesReferenceOnVirtualDisplay() throws {
    try verifyWindowServerBlend(grain: false)
  }

  func testWindowServerGrainBlendMatchesReferenceOnVirtualDisplay() throws {
    try verifyWindowServerBlend(grain: true)
  }

  private func verifyWindowServerBlend(grain: Bool) throws {
    let env = ProcessInfo.processInfo.environment
    guard let output = env["RADIUS_SPACE_BLEND_CAPTURE"],
      let display = env["CODEX_VIRTUAL_DISPLAY_ID"],
      let screen = NSScreen.screens.first(where: {
        ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.stringValue == display
      }) else { throw XCTSkip("Requires an explicitly leased virtual display and capture path") }
    final class Reference: NSView {
      let paint = RadiusNativeSpaceBackdropPresentationView(frame: .init(x: 0, y: 0, width: 300, height: 100))
      override var isFlipped: Bool { true }
      override func draw(_ dirtyRect: NSRect) { paint.draw(dirtyRect) }
    }
    let window = NSWindow(contentRect: .init(x: screen.frame.minX + 50, y: screen.frame.minY + 50,
      width: 600, height: 500), styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false; window.backgroundColor = .white
    defer { window.close() }
    var look = try XCTUnwrap(appearance("#FF0000").look)
    look.colors = [.init(hex: "#FF4422", x: 0.1, y: 0.2), .init(hex: "#7733DD", x: 0.8, y: 0.9)]
    if grain { look.grain = 0.65; look.glass = false; look.transparency = 0.35 }
    let a = RadiusNativeSpaceBackdropAppearance(theme: appearance("#FF0000").theme, look: look, dark: false)
    look.colors = [.init(hex: "#0055FF", x: 0.8, y: 0.1), .init(hex: "#22BB55", x: 0.2, y: 0.8)]
    if grain { look.transparency = 0.8 }
    let b = RadiusNativeSpaceBackdropAppearance(theme: a.theme, look: look, dark: false)
    for (row, weight) in [CGFloat(0), 0.25, 0.5, 0.75, 1].enumerated() {
      let samples: [RadiusNativeSpaceBackdropSample] = [.init(appearance: a, weight: 1-weight), .init(appearance: b, weight: weight)]
      let reference = Reference(frame: .init(x: 0, y: row * 100, width: 300, height: 100))
      reference.paint.samples = samples
      let actual = RadiusNativeSpaceBackdropPresentationView(frame: .init(x: 300, y: row * 100, width: 300, height: 100))
      actual.samples = samples
      window.contentView!.addSubview(reference); window.contentView!.addSubview(actual)
    }
    window.orderFrontRegardless()
    RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.25))
    let capture = Process(); capture.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
    let capturePath = grain ? output + "-grain.png" : output
    capture.arguments = ["-x", "-o", "-l", String(window.windowNumber), capturePath]
    try capture.run(); capture.waitUntilExit()
    XCTAssertEqual(capture.terminationStatus, 0)
    let bitmap = try XCTUnwrap(NSBitmapImageRep(data: Data(contentsOf: URL(fileURLWithPath: capturePath))))
    let scale = CGFloat(bitmap.pixelsWide) / 600
    for y in stride(from: 15, to: 500, by: 20) {
      for x in stride(from: 15, to: 285, by: 30) {
        let left = try XCTUnwrap(bitmap.colorAt(x: Int(CGFloat(x) * scale), y: Int(CGFloat(y) * scale))?.usingColorSpace(.deviceRGB))
        let right = try XCTUnwrap(bitmap.colorAt(x: Int(CGFloat(x + 300) * scale), y: Int(CGFloat(y) * scale))?.usingColorSpace(.deviceRGB))
        // Quartz's bitmap blend and WindowServer's color-managed layer blend
        // differ slightly at intermediate weights. Keep endpoint checks tighter
        // and catch flipped gradients, tint loss and dark crossfade seams.
        let tolerance = y < 100 || y >= 400 ? 0.025 : 0.04
        XCTAssertEqual(left.redComponent, right.redComponent, accuracy: tolerance, "x=\(x), y=\(y)")
        XCTAssertEqual(left.greenComponent, right.greenComponent, accuracy: tolerance, "x=\(x), y=\(y)")
        XCTAssertEqual(left.blueComponent, right.blueComponent, accuracy: tolerance, "x=\(x), y=\(y)")
      }
    }
  }

  func testPresentationSurvivesModelUpdatesAndRestoresMaterialOnCancel() throws {
    let backdrop = RadiusNativeWindowBackdropView(frame: .init(x: 0, y: 0, width: 100, height: 100))
    backdrop.update(path: CGPath(rect: backdrop.bounds, transform: nil))
    let source = appearance("#FF0000"), destination = appearance("#0000FF", glass: false)
    backdrop.updateSpaceLook(source.look, dark: false)
    let glass = backdrop.glassView.effectView
    let samples: [RadiusNativeSpaceBackdropSample] = [
      .init(appearance: source, weight: 0.6), .init(appearance: destination, weight: 0.4)]
    backdrop.setSpacePresentation(samples)
    backdrop.updateTheme(source.theme, dark: false)
    backdrop.updateSpaceLook(source.look, dark: false)
    XCTAssertEqual(backdrop.spacePresentationView.samples, samples)
    XCTAssertFalse(backdrop.spacePresentationView.isHidden)
    XCTAssertEqual(backdrop.glassView.alphaValue, 1, "Artwork opacity must not fade the underlying material a second time")
    XCTAssertTrue(backdrop.glassView.effectView === glass)
    backdrop.applyEnvironment(active: true, reduceTransparency: true, increaseContrast: false)
    XCTAssertEqual(backdrop.glassView.alphaValue, 1)
    backdrop.setSpacePresentation(nil)
    XCTAssertTrue(backdrop.spacePresentationView.isHidden)
    XCTAssertEqual(backdrop.glassView.alphaValue, 1)
    XCTAssertEqual(backdrop.spaceAppearance, source, "Presentation never mutates the saved theme")
  }
}
