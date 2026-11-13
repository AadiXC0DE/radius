import AppKit
import XCTest

@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeDownloadsControlTests: XCTestCase {
  func testLargerIconKeepsTheExistingButtonSize() throws {
    let control = RadiusNativeDownloadsControlView(frame: .init(x: 0, y: 0, width: 28, height: 28))
    control.update(presentation: .init(visible: true), dark: false, reducedMotion: true)
    let button = try XCTUnwrap(control.subviews.compactMap { $0 as? NSButton }.first)
    let original = try XCTUnwrap(NSImage(systemSymbolName: "arrow.down.circle",
      accessibilityDescription: nil)?.withSymbolConfiguration(.init(pointSize: 15, weight: .regular)))
    let enlargedImage = button.image
    let enlargedFrame = control.debugIconFrame
    button.image = original
    let originalFrame = control.debugIconFrame
    button.image = enlargedImage
    XCTAssertGreaterThan(enlargedFrame.width, originalFrame.width)
    XCTAssertGreaterThanOrEqual(enlargedFrame.height, originalFrame.height)
    XCTAssertEqual(control.debugIconFrame.midX, control.bounds.midX, accuracy: 0.5)
    XCTAssertEqual(button.frame, control.bounds)
    let glass = try XCTUnwrap(control.subviews.compactMap { $0 as? RadiusNativeGlassEffectView }.first)
    XCTAssertEqual(glass.frame, button.frame)
    XCTAssertEqual(glass.cornerRadius, RadiusNativeNavigationChromeGeometry.controlCornerRadius)
    XCTAssertNil(glass.hitTest(.init(x: 14, y: 14)))
  }

  func testThickerProgressKeepsAClearGapBelowTheCircle() {
    let control = RadiusNativeDownloadsControlView(frame: .zero)
    for size in [CGSize(width: 28, height: 28), CGSize(width: 42, height: 32)] {
      control.frame.size = size
      for progress in [0.1, 0.5, 1.0] {
        control.update(presentation: .init(visible: true, showProgress: true, progress: progress),
          dark: false, reducedMotion: true)
        XCTAssertEqual(control.debugProgressFrame.height, 3)
        XCTAssertEqual(control.debugProgressTrackFrame.height, 3)
        XCTAssertGreaterThanOrEqual(control.debugProgressFrame.minY - control.debugIconFrame.maxY, 2)
        XCTAssertEqual(control.debugProgressFrame.minY, control.bounds.maxY - 3)
        XCTAssertLessThanOrEqual(control.debugProgressFrame.maxY, control.bounds.maxY)
        XCTAssertEqual(control.debugProgressCornerRadius, 1.5)
      }
    }
  }

  func testLargerSymbolActuallyRendersLargerInBothThemes() throws {
    _ = NSApplication.shared
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 28, height: 28),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let control = RadiusNativeDownloadsControlView(frame: .init(x: 0, y: 0, width: 28, height: 28))
    window.contentView?.addSubview(control)
    let button = try XCTUnwrap(control.subviews.compactMap { $0 as? NSButton }.first)
    let enlargedImage = button.image
    let original = try XCTUnwrap(NSImage(systemSymbolName: "arrow.down.circle",
      accessibilityDescription: nil)?.withSymbolConfiguration(.init(pointSize: 15, weight: .regular)))
    original.isTemplate = true
    for dark in [false, true] {
      control.update(presentation: .init(visible: true), dark: dark, reducedMotion: true)
      var renderedBounds: [CGRect] = []
      for image in [original, try XCTUnwrap(enlargedImage)] {
        button.image = image
        let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil,
          pixelsWide: 56, pixelsHigh: 56, bitsPerSample: 8, samplesPerPixel: 4,
          hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
        bitmap.size = button.bounds.size
        bitmap.bitmapData?.initialize(repeating: 0, count: bitmap.bytesPerRow * bitmap.pixelsHigh)
        // Measure the symbol itself, excluding the glass material behind it.
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
        NSGraphicsContext.current?.cgContext.scaleBy(x: 2, y: 2)
        (button.cell as? NSButtonCell)?.drawImage(image, withFrame: button.bounds, in: button)
        NSGraphicsContext.restoreGraphicsState()
        var inkBounds = CGRect.null
        for y in 0..<bitmap.pixelsHigh { for x in 0..<bitmap.pixelsWide {
          if (bitmap.colorAt(x: x, y: y)?.alphaComponent ?? 0) > 0.1 {
            inkBounds = inkBounds.union(CGRect(x: x, y: y, width: 1, height: 1))
          }
        } }
        XCTAssertFalse(inkBounds.isNull)
        renderedBounds.append(inkBounds)
      }
      XCTAssertGreaterThan(renderedBounds[1].width, renderedBounds[0].width)
      XCTAssertGreaterThan(renderedBounds[1].height, renderedBounds[0].height)
    }
    XCTAssertFalse(window.isVisible)
  }

  func testGlassProgressHasABrightLipAndDeepBlueBaseWithoutAnOuterGlow() throws {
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
        XCTAssertEqual(color.alphaComponent, 1)
      }
      XCTAssertEqual(control.debugProgressShadowOpacity, 0)
      XCTAssertEqual(control.debugProgressAnchorPoint.x, 0)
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

  func testProgressGrowsFromTheLeftAtEveryFractionAndAfterResize() {
    let control = RadiusNativeDownloadsControlView(frame: .init(x: 0, y: 0, width: 28, height: 28))
    for width: CGFloat in [28, 42] {
      control.frame.size.width = width
      for progress in [0.0, 0.2, 0.65, 1.0] {
        control.update(presentation: .init(visible: true, showProgress: true, progress: progress),
          dark: false, reducedMotion: true)
        XCTAssertEqual(control.debugProgressAnchorPoint, CGPoint(x: 0, y: 0.5))
        XCTAssertEqual(control.debugProgressFrame.minX, control.debugProgressTrackFrame.minX, accuracy: 0.001)
        XCTAssertEqual(control.debugProgressFrame.width,
          control.debugProgressTrackFrame.width * progress, accuracy: 0.001)
      }
    }
  }

  func testProgressUpdatesUseTheSharedInteractionDurationAndKeepTheirLeftEdge() throws {
    let control = RadiusNativeDownloadsControlView(frame: .init(x: 0, y: 0, width: 28, height: 28))
    control.update(presentation: .init(visible: true, showProgress: true, progress: 0.2),
      dark: false, reducedMotion: false)
    let startWidth = control.debugProgressFrame.width
    let next = RadiusNativeDownloadsPresentation(visible: true, showProgress: true, progress: 0.6)
    control.update(presentation: next, dark: false, reducedMotion: false)
    let animation = try XCTUnwrap(control.debugProgressAnimation)
    XCTAssertEqual(animation.keyPath, "bounds.size.width")
    XCTAssertEqual(try XCTUnwrap(animation.fromValue as? NSNumber).doubleValue, startWidth, accuracy: 0.001)
    XCTAssertEqual(try XCTUnwrap(animation.toValue as? NSNumber).doubleValue,
      control.debugProgressTrackFrame.width * 0.6, accuracy: 0.001)
    XCTAssertEqual(animation.duration, RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000)
    XCTAssertEqual(control.debugProgressFrame.minX, control.debugProgressTrackFrame.minX)
    control.update(presentation: next, dark: true, reducedMotion: false)
    XCTAssertNotNil(control.debugProgressAnimation, "A theme/state echo must not interrupt the sweep")
  }

  func testCompletionUsesLeftAnchoredWidthAndStopsWhenANewTransferStarts() throws {
    let control = RadiusNativeDownloadsControlView(frame: .init(x: 0, y: 0, width: 28, height: 28))
    control.update(presentation: .init(visible: true, showProgress: true, progress: 0.25,
      progressCompletionMs: 700), dark: false, reducedMotion: false)
    let animation = try XCTUnwrap(control.debugCompletionAnimation)
    XCTAssertEqual(animation.keyPath, "bounds.size.width")
    XCTAssertEqual(try XCTUnwrap(animation.fromValue as? NSNumber).doubleValue,
      control.debugProgressTrackFrame.width * 0.25, accuracy: 0.001)
    XCTAssertEqual(try XCTUnwrap(animation.toValue as? NSNumber).doubleValue,
      control.debugProgressTrackFrame.width, accuracy: 0.001)
    XCTAssertEqual(control.debugProgressAnchorPoint.x, 0)
    XCTAssertEqual(control.debugProgressFrame.minX, control.debugProgressTrackFrame.minX)

    control.update(presentation: .init(visible: true, showProgress: true, progress: 0.1),
      dark: false, reducedMotion: false)
    XCTAssertNil(control.debugCompletionAnimation)
    XCTAssertNil(control.debugProgressAnimation)
    XCTAssertEqual(control.debugProgressFrame.width, control.debugProgressTrackFrame.width * 0.1, accuracy: 0.001)

    // A fast new transfer can already exceed the old completion's starting
    // fraction. It must reset, not animate backwards from the old full bar.
    control.update(presentation: .init(visible: true, showProgress: true, progress: 0.25,
      progressCompletionMs: 700), dark: false, reducedMotion: false)
    control.update(presentation: .init(visible: true, showProgress: true, progress: 0.5),
      dark: false, reducedMotion: false)
    XCTAssertNil(control.debugCompletionAnimation)
    XCTAssertNil(control.debugProgressAnimation)
    XCTAssertEqual(control.debugProgressFrame.width, control.debugProgressTrackFrame.width * 0.5, accuracy: 0.001)
  }

  func testCompletionShimmerSweepsLeftToRightOnlyInsideTheIcon() throws {
    let control = RadiusNativeDownloadsControlView(frame: .init(x: 0, y: 0, width: 28, height: 28))
    control.update(presentation: .init(visible: true, shimmering: true), dark: true, reducedMotion: false)
    let animation = try XCTUnwrap(control.debugShimmerAnimation)
    XCTAssertEqual(animation.keyPath, "position.x")
    XCTAssertLessThan(try XCTUnwrap(animation.fromValue as? NSNumber).doubleValue, 0)
    XCTAssertGreaterThan(try XCTUnwrap(animation.toValue as? NSNumber).doubleValue, 0)
    XCTAssertEqual(animation.duration, 0.52)
    XCTAssertTrue(control.debugShimmerMaskedToIcon)
    control.update(presentation: .init(visible: true), dark: true, reducedMotion: false)
    XCTAssertNil(control.debugShimmerAnimation)
  }

  func testReducedMotionAndHiddenControlsCancelAnimations() {
    let control = RadiusNativeDownloadsControlView(frame: .init(x: 0, y: 0, width: 28, height: 28))
    let completed = RadiusNativeDownloadsPresentation(visible: true, showProgress: true,
      progress: 0.4, progressCompletionMs: 700, shimmering: true)
    control.update(presentation: completed, dark: false, reducedMotion: false)
    control.update(presentation: completed, dark: false, reducedMotion: true)
    XCTAssertNil(control.debugCompletionAnimation)
    XCTAssertNil(control.debugProgressAnimation)
    XCTAssertNil(control.debugShimmerAnimation)
    XCTAssertEqual(control.debugProgressFrame.width, control.debugProgressTrackFrame.width)

    control.update(presentation: .init(), dark: false, reducedMotion: false)
    XCTAssertTrue(control.isHidden)
    XCTAssertNil(control.debugCompletionAnimation)
    XCTAssertNil(control.debugShimmerAnimation)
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
