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

  private func awaitArtwork(_ view: RadiusNativeSpaceBackdropPresentationView) async throws {
    for _ in 0..<500 {
      if view.isReady { return }
      try await Task.sleep(for: .milliseconds(5))
    }
    XCTFail("Artwork did not prepare")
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

  func testCompositorReusesTexturesAcrossTrackingResetAndReversal() async throws {
    let view = RadiusNativeSpaceBackdropPresentationView(frame: .init(x: 0, y: 0, width: 100, height: 100))
    let red = appearance("#FF0000"), blue = appearance("#0000FF")
    view.samples = [.init(appearance: red, weight: 0.75), .init(appearance: blue, weight: 0.25)]
    view.updateLayer()
    try await awaitArtwork(view)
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
    try await awaitArtwork(view)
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

  func testColdSwipeKeepsLiveThemeAndNeverRasterizesSynchronously() async throws {
    let backdrop = RadiusNativeWindowBackdropView(frame: .init(x: 0, y: 0, width: 1000, height: 700))
    backdrop.update(path: CGPath(rect: backdrop.bounds, transform: nil))
    let source = appearance("#FF0000"), destination = appearance("#0000FF")
    backdrop.updateTheme(source.theme, dark: false)
    backdrop.updateSpaceLook(source.look, dark: false)
    let view = backdrop.spacePresentationView
    backdrop.setSpacePresentation([.init(appearance: source, weight: 0.7), .init(appearance: destination, weight: 0.3)])
    XCTAssertFalse(view.isReady)
    XCTAssertTrue(view.isHidden, "Keep the live theme until both endpoints are available")
    XCTAssertEqual(view.synchronousRasterizationCount, 0)
    try await awaitArtwork(view)
    XCTAssertFalse(view.isHidden)
    XCTAssertEqual(view.synchronousRasterizationCount, 0)
    XCTAssertEqual(view.rasterizationCount, 2)
    XCTAssertEqual(view.layer?.sublayers?.map(\.opacity), [0.7, 0.3])
    backdrop.setSpacePresentation(nil)
    XCTAssertTrue(view.isHidden)
    XCTAssertEqual(backdrop.spaceAppearance, source)
  }

  func testPrewarmingMakesTheFirstFingerSampleReadyImmediately() async throws {
    let view = RadiusNativeSpaceBackdropPresentationView(frame: .init(x: 0, y: 0, width: 300, height: 200))
    let source = appearance("#FF0000"), destination = appearance("#0000FF")
    view.prepare([source, destination])
    for _ in 0..<500 {
      if view.hasPreparedArtwork { break }
      try await Task.sleep(for: .milliseconds(5))
    }
    XCTAssertTrue(view.hasPreparedArtwork)
    XCTAssertFalse(view.isReady, "Preparing artwork does not start a presentation")
    view.samples = [.init(appearance: source, weight: 0.95), .init(appearance: destination, weight: 0.05)]
    XCTAssertTrue(view.isReady, "No run-loop turn or worker wait in the first sample")
    XCTAssertEqual(view.rasterizationCount, 2)
    XCTAssertEqual(view.synchronousRasterizationCount, 0)
  }

  func testTextureLargerThanCacheBudgetStillReachesTheActiveSwipe() async throws {
    // 2100² points at 2x is larger than the 64 MiB shared cache budget.
    let view = RadiusNativeSpaceBackdropPresentationView(frame: .init(x: 0, y: 0, width: 2100, height: 2100))
    let paint = appearance("#4455FF")
    view.samples = [.init(appearance: paint, weight: 1)]
    try await awaitArtwork(view)
    XCTAssertEqual(view.rasterizationCount, 1)
    XCTAssertEqual(view.synchronousRasterizationCount, 0)
    let texture = try XCTUnwrap(view.layer?.sublayers?.first?.contents) as! CGImage
    XCTAssertEqual(texture.width, 4200)
    for _ in 0..<10 { view.updateLayer() }
    XCTAssertTrue(view.isReady)
    XCTAssertEqual(view.rasterizationCount, 1)
  }

  func testLatePreparationCannotRestoreOldThemeSizeOrCancelledSwipe() async throws {
    let view = RadiusNativeSpaceBackdropPresentationView(frame: .init(x: 0, y: 0, width: 1000, height: 700))
    view.samples = [.init(appearance: appearance("#FF0000"), weight: 1)]
    view.setFrameSize(.init(width: 120, height: 80))
    view.updateEnvironment(active: true, reduceTransparency: true, increaseContrast: true)
    let final = appearance("#0000FF")
    view.samples = [.init(appearance: final, weight: 1)]
    try await awaitArtwork(view)
    let texture = try XCTUnwrap(view.layer?.sublayers?.first?.contents) as! CGImage
    XCTAssertEqual(texture.width, 240)
    XCTAssertEqual(texture.height, 160)
    XCTAssertEqual(view.samples.map(\.appearance), [final])
    XCTAssertEqual(view.synchronousRasterizationCount, 0)
    view.setFrameSize(.init(width: 1500, height: 1000))
    XCTAssertFalse(view.isReady)
    view.samples = []
    try await Task.sleep(for: .milliseconds(250))
    XCTAssertFalse(view.isReady)
    XCTAssertTrue(view.samples.isEmpty)
    XCTAssertTrue(view.layer?.sublayers?.allSatisfy { $0.contents == nil } == true)
  }

  func testConcurrentRetainedShellRequestsShareOneRasterization() async throws {
    _ = NSApplication.shared
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 300, height: 200),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let a = RadiusNativeSpaceBackdropPresentationView(frame: window.contentView!.bounds)
    let b = RadiusNativeSpaceBackdropPresentationView(frame: a.bounds)
    window.contentView!.addSubview(a); window.contentView!.addSubview(b)
    let samples = [RadiusNativeSpaceBackdropSample(appearance: appearance("#4455FF"), weight: 1)]
    a.samples = samples; b.samples = samples
    try await awaitArtwork(a); try await awaitArtwork(b)
    XCTAssertEqual(a.rasterizationCount + b.rasterizationCount, 1)
    XCTAssertEqual(a.synchronousRasterizationCount + b.synchronousRasterizationCount, 0)
    XCTAssertTrue(a.layer?.sublayers?.first?.contents as AnyObject? === b.layer?.sublayers?.first?.contents as AnyObject?)
  }

  func testPreparedDrawingsMatchNativeSymbolPaintAtRetinaResolution() async throws {
    let bounds = CGRect(x: 0, y: 0, width: 100, height: 100)
    func render(_ body: () -> Void) throws -> NSBitmapImageRep {
      let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil,
        pixelsWide: 200, pixelsHigh: 200, bitsPerSample: 8, samplesPerPixel: 4,
        hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
      let context = try XCTUnwrap(NSGraphicsContext(bitmapImageRep: bitmap))
      NSGraphicsContext.saveGraphicsState()
      defer { NSGraphicsContext.restoreGraphicsState() }
      context.cgContext.scaleBy(x: 2, y: 2)
      context.cgContext.translateBy(x: 0, y: 100); context.cgContext.scaleBy(x: 1, y: -1)
      NSGraphicsContext.current = NSGraphicsContext(cgContext: context.cgContext, flipped: true)
      body()
      return bitmap
    }
    for dark in [false, true] {
      for (drawing, name) in [("browser", "globe"), ("life", "leaf"), ("halloween", "moon.stars")] {
        var look = try XCTUnwrap(appearance("#FF0000").look)
        let clean = RadiusNativeSpaceLookView(frame: bounds)
        clean.look = look; clean.dark = dark
        let symbol = try XCTUnwrap(NSImage(systemSymbolName: name, accessibilityDescription: nil)?
          .withSymbolConfiguration(.init(paletteColors: [dark ? .white : .black])))
        symbol.isTemplate = false
        // Match the original direct NSImage paint, independently of the new
        // background snapshot's pre-resolved CGImage and symbol drawing code.
        let reference = try render {
          clean.draw(bounds)
          symbol.draw(in: .init(x: 12, y: 14, width: 28, height: 28), from: .zero,
            operation: .sourceOver, fraction: dark ? 0.06 : 0.07, respectFlipped: true, hints: nil)
        }
        look.drawings = drawing
        let paint = RadiusNativeSpaceBackdropAppearance(theme: appearance("#FF0000").theme, look: look, dark: dark)
        let view = RadiusNativeSpaceBackdropPresentationView(frame: bounds)
        view.samples = [.init(appearance: paint, weight: 1)]
        try await awaitArtwork(view)
        let cached = try XCTUnwrap(view.image(for: paint))
        XCTAssertEqual(view.synchronousRasterizationCount, 0)
        let actual = try render {
          cached.draw(in: bounds, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
        }
        var maximumError: CGFloat = 0
        for y in 26..<86 {
          for x in 22..<82 {
            let a = try XCTUnwrap(reference.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB))
            let b = try XCTUnwrap(actual.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB))
            maximumError = max(maximumError, abs(a.alphaComponent - b.alphaComponent),
              abs(a.redComponent * a.alphaComponent - b.redComponent * b.alphaComponent),
              abs(a.greenComponent * a.alphaComponent - b.greenComponent * b.alphaComponent),
              abs(a.blueComponent * a.alphaComponent - b.blueComponent * b.alphaComponent))
          }
        }
        XCTAssertLessThan(maximumError, 0.012, "\(drawing), dark=\(dark)")
      }
    }
  }

  func testWindowServerBlendMatchesReferenceOnVirtualDisplay() async throws {
    try await verifyWindowServerBlend(grain: false)
  }

  func testWindowServerGrainBlendMatchesReferenceOnVirtualDisplay() async throws {
    try await verifyWindowServerBlend(grain: true)
  }

  private func verifyWindowServerBlend(grain: Bool) async throws {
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
    var presentations: [RadiusNativeSpaceBackdropPresentationView] = []
    for (row, weight) in [CGFloat(0), 0.25, 0.5, 0.75, 1].enumerated() {
      let samples: [RadiusNativeSpaceBackdropSample] = [.init(appearance: a, weight: 1-weight), .init(appearance: b, weight: weight)]
      let reference = Reference(frame: .init(x: 0, y: row * 100, width: 300, height: 100))
      reference.paint.samples = samples
      let actual = RadiusNativeSpaceBackdropPresentationView(frame: .init(x: 300, y: row * 100, width: 300, height: 100))
      actual.samples = samples
      presentations.append(actual)
      window.contentView!.addSubview(reference); window.contentView!.addSubview(actual)
    }
    for view in presentations { try await awaitArtwork(view) }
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

  func testPresentationSurvivesModelUpdatesAndRestoresMaterialOnCancel() async throws {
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
    try await awaitArtwork(backdrop.spacePresentationView)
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
