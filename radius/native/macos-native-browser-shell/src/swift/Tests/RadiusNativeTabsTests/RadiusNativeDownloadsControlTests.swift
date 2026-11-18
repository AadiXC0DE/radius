import AppKit
import XCTest

@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeDownloadsControlTests: XCTestCase {
  func testIconIsCenteredWithinTheExistingGlassButton() throws {
    let control = RadiusNativeDownloadsControlView(frame: .init(x: 0, y: 0, width: 28, height: 28))
    control.update(presentation: .init(visible: true), dark: false, reducedMotion: true)
    let button = try XCTUnwrap(control.subviews.compactMap { $0 as? NSButton }.first)
    XCTAssertEqual(control.debugIconFrame, CGRect(x: 6, y: 6, width: 16, height: 16))
    XCTAssertEqual(button.frame, control.bounds)
    let glass = try XCTUnwrap(control.subviews.compactMap { $0 as? RadiusNativeGlassEffectView }.first)
    XCTAssertEqual(glass.frame, button.frame)
    XCTAssertEqual(glass.cornerRadius, RadiusNativeNavigationChromeGeometry.controlCornerRadius)
    XCTAssertNil(glass.hitTest(.init(x: 14, y: 14)))
  }

  func testFrostStaysInsideTheGlassAndBehindTheIcon() throws {
    let control = RadiusNativeDownloadsControlView(frame: .init(x: 0, y: 0, width: 28, height: 28))
    control.update(presentation: .init(visible: true, showProgress: true, progress: 0.5),
      dark: false, reducedMotion: true)
    let frost = control.subviews[1]
    XCTAssertEqual(frost.frame, control.bounds)
    XCTAssertEqual(frost.layer?.masksToBounds, true)
    XCTAssertEqual(control.debugProgressCornerRadius, RadiusNativeNavigationChromeGeometry.controlCornerRadius)
    XCTAssertNil(frost.hitTest(.init(x: 14, y: 14)))
    XCTAssertTrue(control.subviews.last is NSButton)
    XCTAssertEqual(control.debugIconFrame.midY, control.bounds.midY, accuracy: 0.5)
    control.update(presentation: .init(visible: true), dark: false)
    XCTAssertTrue(frost.isHidden)
  }

  func testVisibleIconArtworkIsCenteredAtStandardAndRetinaResolution() throws {
    let control = RadiusNativeDownloadsControlView(frame: .init(x: 0, y: 0, width: 28, height: 28))
    let button = try XCTUnwrap(control.subviews.compactMap { $0 as? NSButton }.first)
    for scale in [1, 2] { for dark in [false, true] {
      control.update(presentation: .init(visible: true), dark: dark, reducedMotion: true)
      let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil,
        pixelsWide: 28 * scale, pixelsHigh: 28 * scale, bitsPerSample: 8, samplesPerPixel: 4,
        hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
      bitmap.size = button.bounds.size
      bitmap.bitmapData?.initialize(repeating: 0, count: bitmap.bytesPerRow * bitmap.pixelsHigh)
      NSGraphicsContext.saveGraphicsState()
      // bitmap.size already establishes the backing scale; scaling the context
      // again would crop a magnified glyph and hide real alignment regressions.
      NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
      if button.isFlipped {
        NSGraphicsContext.current?.cgContext.translateBy(x: 0, y: button.bounds.height)
        NSGraphicsContext.current?.cgContext.scaleBy(x: 1, y: -1)
      }
      (button.cell as? NSButtonCell)?.drawImage(try XCTUnwrap(button.image),
        withFrame: button.bounds, in: button)
      NSGraphicsContext.restoreGraphicsState()
      var inkBounds = CGRect.null
      var solidPixels = 0
      for y in 0..<bitmap.pixelsHigh { for x in 0..<bitmap.pixelsWide {
        let alpha = bitmap.colorAt(x: x, y: y)?.alphaComponent ?? 0
        if alpha > 0.1 { inkBounds = inkBounds.union(CGRect(x: x, y: y, width: 1, height: 1)) }
        if alpha > 0.6 { solidPixels += 1 }
      } }
      XCTAssertFalse(inkBounds.isNull)
      XCTAssertEqual(inkBounds.midX, CGFloat(14 * scale), accuracy: 0.01)
      XCTAssertEqual(inkBounds.midY, CGFloat(14 * scale), accuracy: 0.01)
      XCTAssertEqual(inkBounds.width, CGFloat(16 * scale), accuracy: 1)
      XCTAssertEqual(inkBounds.height, inkBounds.width)
      XCTAssertGreaterThan(solidPixels, 20 * scale * scale, "Strokes must retain a crisp core")
      if let directory = ProcessInfo.processInfo.environment["RADIUS_DOWNLOAD_ICON_ARTIFACT_DIR"] {
        try bitmap.representation(using: .png, properties: [:])?.write(to:
          URL(fileURLWithPath: directory).appendingPathComponent("downloads-icon-\(scale)x-\(dark ? "dark" : "light").png"))
      }
    } }
  }

  func testFrostHasATranslucentBlueBodyAndGlowInBothThemes() throws {
    let control = RadiusNativeDownloadsControlView(frame: .init(x: 0, y: 0, width: 28, height: 28))
    for dark in [false, true] {
      control.update(presentation: .init(visible: true, showProgress: true, progress: 0.6),
        dark: dark, reducedMotion: true)
      let colors = try control.debugProgressGradientColors.map {
        try XCTUnwrap(NSColor(cgColor: $0)?.usingColorSpace(.sRGB))
      }
      XCTAssertEqual(colors.count, 4)
      let highlight = try XCTUnwrap(colors.first)
      let base = try XCTUnwrap(colors.last)
      XCTAssertGreaterThan(highlight.redComponent, base.redComponent)
      XCTAssertGreaterThan(highlight.greenComponent, base.greenComponent)
      for color in colors {
        XCTAssertGreaterThanOrEqual(color.blueComponent, color.greenComponent)
        XCTAssertLessThan(color.alphaComponent, 1)
        XCTAssertGreaterThan(color.alphaComponent, 0)
      }
      XCTAssertGreaterThan(control.debugProgressShadowOpacity, 0)
      XCTAssertEqual(control.debugProgressAnchorPoint.y, 1)
    }
  }

  func testPressMatchesToolbarButtonsWithoutChangingTheHitTarget() throws {
    let control = RadiusNativeDownloadsControlView(frame: .init(x: 0, y: 0, width: 28, height: 28))
    let button = try XCTUnwrap(control.subviews.compactMap { $0 as? NSButton }.first)

    for dark in [false, true] {
      control.update(presentation: .init(visible: true), dark: dark)
      let frame = button.frame
      XCTAssertEqual(button.layer?.backgroundColor?.alpha, 0)
      button.highlight(true)
      let color = try XCTUnwrap(button.layer?.backgroundColor.flatMap(NSColor.init(cgColor:))?
        .usingColorSpace(.sRGB))
      XCTAssertEqual(color.alphaComponent, dark ? 0.20 : 0.14, accuracy: 0.001)
      if dark { XCTAssertGreaterThan(color.redComponent, 0.9) }
      else { XCTAssertLessThan(color.redComponent, 0.15) }
      XCTAssertEqual(button.layer?.cornerRadius, RadiusNativeNavigationChromeGeometry.controlCornerRadius)
      XCTAssertEqual(button.frame, frame)
      button.highlight(false)
      XCTAssertEqual(button.layer?.backgroundColor?.alpha, 0)
      XCTAssertEqual(button.frame, frame)
    }
  }

  func testFrostFillsFromTheBottomAtEveryFractionAndAfterResize() {
    let control = RadiusNativeDownloadsControlView(frame: .init(x: 0, y: 0, width: 28, height: 28))
    for height: CGFloat in [28, 42] {
      control.frame.size.height = height
      for progress in [0.0, 0.2, 0.65, 1.0] {
        control.update(presentation: .init(visible: true, showProgress: true, progress: progress),
          dark: false, reducedMotion: true)
        XCTAssertEqual(control.debugProgressAnchorPoint, CGPoint(x: 0.5, y: 1))
        XCTAssertEqual(control.debugProgressFrame.maxY, control.debugProgressTrackFrame.maxY, accuracy: 0.001)
        XCTAssertEqual(control.debugProgressFrame.height,
          control.debugProgressTrackFrame.height * progress, accuracy: 0.001)
      }
    }
  }

  func testFirstProgressReportAnimatesFromEmpty() {
    let control = RadiusNativeDownloadsControlView(frame: .init(x: 0, y: 0, width: 28, height: 28))
    control.update(presentation: .init(visible: true), dark: false, reducedMotion: false)
    control.update(presentation: .init(visible: true, showProgress: true, progress: 0.2),
      dark: false, reducedMotion: false)
    XCTAssertEqual(control.debugProgressFrame.height, 0)
    control.debugAdvanceWater(by: 1.0 / 60)
    let firstFrame = control.debugProgressFrame.height
    XCTAssertGreaterThan(firstFrame, 0)
    XCTAssertLessThan(firstFrame, 28 * 0.2)
    control.debugAdvanceWater(by: 0.1)
    XCTAssertGreaterThan(control.debugProgressFrame.height, firstFrame)
    XCTAssertLessThan(control.debugProgressFrame.height, 28 * 0.2)
    control.debugAdvanceWater(by: 1)
    XCTAssertEqual(control.debugProgressFrame.height, 28 * 0.2, accuracy: 0.001)
  }

  func testWaterRetargetsWithoutResettingItsLevelOrVelocity() {
    let control = RadiusNativeDownloadsControlView(frame: .init(x: 0, y: 0, width: 28, height: 28))
    control.update(presentation: .init(visible: true, showProgress: true, progress: 0.2), dark: false, reducedMotion: false)
    control.update(presentation: .init(visible: true, showProgress: true, progress: 0.6), dark: false, reducedMotion: false)
    control.debugAdvanceWater(by: 0.1)
    let level = control.debugProgressFrame.height
    let velocity = control.debugWaterVelocity
    XCTAssertGreaterThan(velocity, 0)
    XCTAssertGreaterThan(level, 28 * 0.2)
    XCTAssertLessThan(level, 28 * 0.6)
    control.update(presentation: .init(visible: true, showProgress: true, progress: 0.8), dark: true, reducedMotion: false)
    XCTAssertEqual(control.debugProgressFrame.height, level)
    XCTAssertEqual(control.debugWaterVelocity, velocity)
    control.debugAdvanceWater(by: 0.1)
    XCTAssertGreaterThan(control.debugProgressFrame.height, level)
    let beforeCompletion = control.debugProgressFrame.height
    control.update(presentation: .init(visible: true, showProgress: true, progress: 0.1,
      progressCompletionMs: 120), dark: false, reducedMotion: false)
    XCTAssertEqual(control.debugProgressFrame.height, beforeCompletion,
      "Completion metadata must not reset the water to an earlier fraction")
    control.debugAdvanceWater(by: 0.1)
    XCTAssertGreaterThan(control.debugProgressFrame.height, beforeCompletion)
  }

  func testWaterMotionIsIndependentOfDisplayRefreshRate() {
    var slow = RadiusNativeDownloadWaterMotion()
    var fast = RadiusNativeDownloadWaterMotion()
    slow.target = 0.8; fast.target = 0.8
    for _ in 0..<30 { slow.advance(by: 1.0 / 60) }
    for _ in 0..<60 { fast.advance(by: 1.0 / 120) }
    XCTAssertEqual(slow.level, fast.level, accuracy: 0.000001)
    XCTAssertEqual(slow.velocity, fast.velocity, accuracy: 0.000001)
    XCTAssertLessThanOrEqual(slow.level, 0.8)
    XCTAssertGreaterThan(slow.level, 0.79)
  }

  func testWaterSurfaceMovesBetweenDownloadUpdates() throws {
    let control = RadiusNativeDownloadsControlView(frame: .init(x: 0, y: 0, width: 28, height: 28))
    control.update(presentation: .init(visible: true, showProgress: true, progress: 0.5), dark: false, reducedMotion: false)
    control.debugAdvanceWater(by: 1)
    let path = try XCTUnwrap(control.debugWavePath)
    let level = control.debugProgressFrame.height
    control.debugAdvanceWater(by: 0.2)
    XCTAssertNotEqual(control.debugWavePath, path)
    XCTAssertEqual(control.debugProgressFrame.height, level, accuracy: 0.001)
    XCTAssertFalse(control.debugDisplayDriverRunning, "Detached controls must not run a display link")
  }

  func testSloshConservesWaterAndReflectsAtTheCupWalls() {
    var slosh = RadiusNativeDownloadSloshMotion()
    slosh.begin()
    for _ in 0..<120 {
      slosh.advance(by: 1.0 / 60, depth: 0.5, inflow: 0.25)
      var area = 0.0
      for i in 0...100 {
        let weight = i == 0 || i == 100 ? 0.5 : 1.0
        area += weight * slosh.offset(at: Double(i) / 100) / 100
      }
      XCTAssertEqual(area, 0, accuracy: 0.000001, "Sloshing must not add or remove water")
      XCTAssertEqual(slosh.offset(at: 0.0001), slosh.offset(at: 0), accuracy: 0.000001)
      XCTAssertEqual(slosh.offset(at: 0.9999), slosh.offset(at: 1), accuracy: 0.000001)
    }
  }

  func testSloshSwingsBetweenWallsAndSettlesWithoutInflow() {
    var slosh = RadiusNativeDownloadSloshMotion()
    slosh.begin()
    let initialDifference = slosh.offset(at: 0) - slosh.offset(at: 1)
    XCTAssertGreaterThan(initialDifference, 0)
    XCTAssertGreaterThan(slosh.wallCurlStrength(at: 1), slosh.wallCurlStrength(at: 0))
    for _ in 0..<45 { slosh.advance(by: 1.0 / 60, depth: 0.5, inflow: 0) }
    XCTAssertLessThan(slosh.offset(at: 0) - slosh.offset(at: 1), 0,
      "The crest must travel to the opposite wall")
    XCTAssertGreaterThan(slosh.wallCurlStrength(at: 0), slosh.wallCurlStrength(at: 1),
      "The raised curl must follow the water to the opposite wall")
    for _ in 0..<1200 { slosh.advance(by: 1.0 / 60, depth: 0.5, inflow: 0) }
    XCTAssertEqual(slosh.offset(at: 0), 0, accuracy: 0.01)
    XCTAssertEqual(slosh.offset(at: 1), 0, accuracy: 0.01)
    XCTAssertEqual(slosh.wallCurlStrength(at: 0), 0, accuracy: 0.01)
    XCTAssertEqual(slosh.wallCurlStrength(at: 1), 0, accuracy: 0.01)
  }

  func testWallImpactsThrowDropletsAboveTheWaterAndReducedMotionClearsThem() {
    let control = RadiusNativeDownloadsControlView(frame: .init(x: 0, y: 0, width: 28, height: 28))
    let progress = RadiusNativeDownloadsPresentation(visible: true, showProgress: true, progress: 0.5)
    control.update(presentation: progress, dark: false, reducedMotion: false)
    var sawAirborneDroplet = false
    var sawDropletFall = false
    var previousY: CGFloat?
    for _ in 0..<240 {
      control.debugAdvanceWater(by: 1.0 / 120)
      let positions = control.debugSplashPositions
      for position in positions {
        XCTAssertTrue(control.bounds.contains(position), "Splash droplets must stay inside the cup")
        if position.y < control.debugProgressFrame.minY { sawAirborneDroplet = true }
      }
      if let y = positions.first?.y, let previousY, y > previousY { sawDropletFall = true }
      previousY = positions.first?.y
    }
    XCTAssertTrue(sawAirborneDroplet)
    XCTAssertTrue(sawDropletFall, "Gravity must return the splash toward the water")
    control.update(presentation: progress, dark: false, reducedMotion: true)
    XCTAssertTrue(control.debugSplashPositions.isEmpty)
    control.debugAdvanceWater(by: 1)
    XCTAssertTrue(control.debugSplashPositions.isEmpty)
  }

  func testCompletionDrainsContinuouslyAndANewTransferCancelsIt() {
    let control = RadiusNativeDownloadsControlView(frame: .init(x: 0, y: 0, width: 28, height: 28))
    control.update(presentation: .init(visible: true, showProgress: true, progress: 0.9), dark: false, reducedMotion: false)
    control.debugAdvanceWater(by: 1)
    control.update(presentation: .init(visible: true, shimmering: true), dark: false, reducedMotion: false)
    XCTAssertEqual(control.debugProgressFrame.height, 28 * 0.9, accuracy: 0.001)
    control.debugAdvanceWater(by: RadiusNativeDownloadIconTrace.duration)
    XCTAssertEqual(control.debugProgressFrame.height, 28, accuracy: 0.001)
    control.debugAdvanceWater(by: 0.12)
    XCTAssertEqual(control.debugProgressFrame.height, 28 * 0.75, accuracy: 0.001)
    control.update(presentation: .init(visible: true), dark: false, reducedMotion: false)
    XCTAssertFalse(control.subviews[1].isHidden, "An early completion flag must not cut off the drain")
    control.debugAdvanceWater(by: 0.12)
    XCTAssertEqual(control.debugProgressFrame.height, 28 * 0.5, accuracy: 0.001)
    control.update(presentation: .init(visible: true, shimmering: true), dark: true, reducedMotion: false)
    control.debugAdvanceWater(by: 0.24)
    XCTAssertEqual(control.debugProgressFrame.height, 0)
    control.update(presentation: .init(visible: true, showProgress: true, progress: 0.2), dark: false, reducedMotion: false)
    XCTAssertEqual(control.debugProgressFrame.height, 0, "The next download must also rise from empty")
    control.debugAdvanceWater(by: 0.2)
    XCTAssertGreaterThan(control.debugProgressFrame.height, 0)
    XCTAssertLessThan(control.debugProgressFrame.height, 28 * 0.2)
    control.debugAdvanceWater(by: 1)
    XCTAssertEqual(control.debugProgressFrame.height, 28 * 0.2, accuracy: 0.001)
  }

  func testReducedMotionStopsWavesAndHiddenControlsStopTheClock() {
    let control = RadiusNativeDownloadsControlView(frame: .init(x: 0, y: 0, width: 28, height: 28))
    let progress = RadiusNativeDownloadsPresentation(visible: true, showProgress: true, progress: 0.4)
    control.update(presentation: progress, dark: false, reducedMotion: true)
    let path = control.debugWavePath
    control.debugAdvanceWater(by: 0.2)
    XCTAssertEqual(control.debugWavePath, path)
    XCTAssertEqual(control.debugProgressFrame.height, 28 * 0.4, accuracy: 0.001)
    XCTAssertFalse(control.debugDisplayDriverRunning)
    control.update(presentation: .init(visible: true, shimmering: true), dark: false, reducedMotion: true)
    XCTAssertTrue(control.subviews[1].isHidden)
    control.update(presentation: .init(), dark: false, reducedMotion: false)
    XCTAssertTrue(control.isHidden)
    XCTAssertFalse(control.debugDisplayDriverRunning)
  }

  func testCompletionHoldsFullWaterUntilTheEntireIconTraceFinishes() {
    let control = RadiusNativeDownloadsControlView(frame: .init(x: 0, y: 0, width: 28, height: 28))
    let step = RadiusNativeDownloadIconTrace.step
    control.update(presentation: .init(visible: true, showProgress: true, progress: 1), dark: false, reducedMotion: false)
    control.update(presentation: .init(visible: true, shimmering: true), dark: false, reducedMotion: false)
    control.debugAdvanceWater(by: step * 0.5)
    XCTAssertEqual(control.debugIconTrace.glyph, .download)
    XCTAssertEqual(control.debugIconTrace.fraction, 0.5, accuracy: 0.001)
    control.debugAdvanceWater(by: step)
    XCTAssertEqual(control.debugIconTrace.glyph, .checkmark)
    XCTAssertEqual(control.debugIconTrace.fraction, 0.5, accuracy: 0.001)
    control.debugAdvanceWater(by: step)
    XCTAssertEqual(control.debugIconTrace.fraction, 1)
    control.update(presentation: .init(visible: true), dark: true, reducedMotion: false)
    XCTAssertEqual(control.debugIconTrace.glyph, .checkmark, "State/theme echoes must not reset the trace")
    XCTAssertEqual(control.debugProgressFrame.height, 28, accuracy: 0.001)
    control.debugAdvanceWater(by: step * 4)
    XCTAssertEqual(control.debugProgressFrame.height, 28, accuracy: 0.001)
    XCTAssertEqual(control.debugIconTrace.glyph, .download)
    XCTAssertEqual(control.debugIconTrace.fraction, 0.5, accuracy: 0.001)
    control.debugAdvanceWater(by: step * 0.5)
    XCTAssertEqual(control.debugIconTrace.fraction, 1, accuracy: 0.001)
    XCTAssertEqual(control.debugProgressFrame.height, 28, accuracy: 0.001)
    control.debugAdvanceWater(by: 0.24)
    XCTAssertEqual(control.debugProgressFrame.height, 14, accuracy: 0.001)
    control.debugAdvanceWater(by: 0.24)
    XCTAssertEqual(control.debugProgressFrame.height, 0, accuracy: 0.001)
  }

  func testNewDownloadCancelsCheckTraceAndReducedMotionUsesInstantGlyphs() {
    let control = RadiusNativeDownloadsControlView(frame: .init(x: 0, y: 0, width: 28, height: 28))
    let active = RadiusNativeDownloadsPresentation(visible: true, showProgress: true, progress: 0.5)
    let finished = RadiusNativeDownloadsPresentation(visible: true, shimmering: true)
    control.update(presentation: active, dark: false, reducedMotion: false)
    control.update(presentation: finished, dark: false, reducedMotion: false)
    control.debugAdvanceWater(by: RadiusNativeDownloadIconTrace.step * 3)
    XCTAssertEqual(control.debugIconTrace.glyph, .checkmark)
    control.update(presentation: active, dark: false, reducedMotion: false)
    XCTAssertEqual(control.debugIconTrace.glyph, .download)
    XCTAssertEqual(control.debugIconTrace.fraction, 1)
    control.update(presentation: finished, dark: false, reducedMotion: true)
    XCTAssertEqual(control.debugIconTrace.glyph, .checkmark)
    XCTAssertEqual(control.debugIconTrace.fraction, 1)
    control.update(presentation: .init(visible: true), dark: false, reducedMotion: true)
    XCTAssertEqual(control.debugIconTrace.glyph, .download)
  }

  func testDownloadsControlReflectsVisibilityProgressAndAccessibility() {
    let control = RadiusNativeDownloadsControlView(
      frame: CGRect(x: 0, y: 0, width: 42, height: 32)
    )
    control.update(
      presentation: RadiusNativeDownloadsPresentation(
        visible: true,
        showProgress: true,
        progress: 0.42,
        progressCompletionMs: 0,
        shimmering: false
      ),
      dark: false
    )

    XCTAssertFalse(control.isHidden)
    XCTAssertEqual(control.debugAccessibilityIdentifier, "radius.native-shell.downloads")
    XCTAssertEqual(control.debugAccessibilityValue, "42 percent")

    control.update(presentation: .init(), dark: true)
    XCTAssertTrue(control.isHidden)
  }

  func testDownloadsControlEmitsOpenOnlyWhileVisible() {
    let control = RadiusNativeDownloadsControlView(
      frame: CGRect(x: 0, y: 0, width: 42, height: 32)
    )
    var openCount = 0
    control.onOpen = { openCount += 1 }

    control.update(
      presentation: .init(visible: true),
      dark: false
    )
    control.debugPerformOpen()
    XCTAssertEqual(openCount, 1)

    control.update(presentation: .init(), dark: false)
    control.debugPerformOpen()
    XCTAssertEqual(openCount, 1)
  }

  func testDownloadsPresentationClampsUntrustedProgressValues() {
    XCTAssertEqual(RadiusNativeDownloadsPresentation(progress: -2).progress, 0)
    XCTAssertEqual(RadiusNativeDownloadsPresentation(progress: 4).progress, 1)
    XCTAssertEqual(
      RadiusNativeDownloadsPresentation(progressCompletionMs: 90_000).progressCompletionMs,
      60_000
    )
  }
}
