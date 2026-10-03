import CoreGraphics
import XCTest
@testable import RadiusNativeTabs

final class RadiusNativeOmniboxPanelChromeTests: XCTestCase {
  typealias Layout = RadiusNativeOmniboxPanelLayout
  typealias Theme = RadiusNativeOmniboxPanelTheme
  private let accent = RadiusNativeRGBA(red: 0.6, green: 0.4, blue: 0.2, alpha: 0.5)

  func testPaletteHighlightUsesTranslucentAccentWithOpaqueAccessibilityFallbacks() {
    for dark in [false, true] {
      let theme = Theme(dark: dark, commandPalette: true)
      for reduced in [false, true] {
        for contrast in [false, true] {
          let selected = theme.paletteRowBackground(accent: accent, selected: true,
            reduceTransparency: reduced, increasedContrast: contrast)
          let hover = theme.paletteRowBackground(accent: accent, selected: false,
            reduceTransparency: reduced, increasedContrast: contrast)
          let glass = !reduced && !contrast
          XCTAssertEqual(selected.alpha, glass ? (dark ? 0.30 : 0.38) : 1)
          XCTAssertEqual(hover.alpha, glass ? 0.12 : 1)
          let whiteMix = dark ? 0.10 : 0.24
          XCTAssertEqual(selected.red, accent.red * (1 - whiteMix) + whiteMix, accuracy: 0.0001)
          XCTAssertEqual(selected.green, accent.green * (1 - whiteMix) + whiteMix, accuracy: 0.0001)
          XCTAssertEqual(selected.blue, accent.blue * (1 - whiteMix) + whiteMix, accuracy: 0.0001)
          XCTAssertEqual(theme.selectedRowForeground(increasedContrast: contrast).alpha, 1)
          XCTAssertEqual(theme.selectedRowDetail(increasedContrast: contrast).alpha, 1)
        }
      }
    }
  }

  func testSelectedRowGraySupportsStrongerAccessibilityContrast() {
    for dark in [false, true] {
      let theme = Theme(dark: dark, commandPalette: true)
      let normal = theme.selectedRowForeground()
      let strong = theme.selectedRowForeground(increasedContrast: true)
      XCTAssertEqual(normal.red, dark ? 0.82 : 0.24)
      XCTAssertEqual(strong.red, dark ? 0.95 : 0.08)
      XCTAssertEqual(theme.selectedRowDetail(increasedContrast: true), strong)
      for color in [normal, strong, theme.selectedRowDetail(), theme.selectedIconTile] {
        XCTAssertEqual(color.red, color.green)
        XCTAssertEqual(color.green, color.blue)
        XCTAssertLessThan(color.red, 1)
      }
    }
  }

  func testInputDividerKeepsNeutralGrayAndIncreasesAccessibilityContrast() {
    for dark in [false, true] {
      let theme = Theme(dark: dark, commandPalette: true)
      let normal = theme.inputDivider()
      let increased = theme.inputDivider(increasedContrast: true)
      for paint in [normal, increased] {
        XCTAssertEqual(paint.red, paint.green)
        XCTAssertEqual(paint.green, paint.blue)
        XCTAssertEqual(paint.alpha, 1)
      }
      XCTAssertGreaterThan(abs(increased.red - theme.surface.red),
                           abs(normal.red - theme.surface.red))
    }
  }

  func testLightPanelUsesProductionNativeColors() {
    let theme = Theme(dark: false)
    XCTAssertEqual(theme.surface, .white)
    XCTAssertEqual(theme.primary, .init(red: 0.09, green: 0.09, blue: 0.09))
    XCTAssertEqual(theme.lens, .init(red: 0.46, green: 0.46, blue: 0.46))
    XCTAssertEqual(theme.scopeSeparator, .init(red: 0.64, green: 0.64, blue: 0.64, alpha: 0.55))
    XCTAssertEqual(theme.shadow, .black.withAlpha(0.08))
  }
  func testDarkPanelUsesItsOwnPaletteNotBrowserPrivateChrome() {
    let theme = Theme(dark: true)
    XCTAssertEqual(theme.surface, .init(red: 0.12, green: 0.11, blue: 0.16))
    XCTAssertEqual(theme.primary, .init(red: 0.94, green: 0.91, blue: 0.99))
    XCTAssertEqual(theme.lens, .init(red: 0.70, green: 0.66, blue: 0.80))
    XCTAssertEqual(theme.scopeSeparator, .init(red: 0.55, green: 0.50, blue: 0.66, alpha: 0.62))
    XCTAssertEqual(theme.shadow, .black.withAlpha(0.30))
  }
  func testEnabledSubmitUsesStraightSRGBMixAndProductionOpacity() {
    for dark in [false, true] {
      let paint = Theme(dark: dark).submitPaint(accent: accent, enabled: true)
      equal(paint.background, .init(red: 0.492, green: 0.328, blue: 0.164, alpha: 0.59))
      XCTAssertEqual(paint.label, .white)
      XCTAssertEqual(paint.returnGlyph, .white.withAlpha(0.72))
    }
  }
  func testDisabledSubmitRetainsTintInLightAppearance() {
    let paint = Theme(dark: false).submitPaint(accent: accent, enabled: false)
    equal(paint.background, .init(red: 0.824, green: 0.736, blue: 0.648, alpha: 0.78))
    XCTAssertEqual(paint.label, .white.withAlpha(0.62))
    XCTAssertEqual(paint.returnGlyph, .white.withAlpha(0.46))
  }
  func testDisabledSubmitRetainsTintInDarkAppearance() {
    let paint = Theme(dark: true).submitPaint(accent: accent, enabled: false)
    equal(paint.background, .init(red: 0.3624, green: 0.265, blue: 0.2, alpha: 0.77))
    XCTAssertEqual(paint.label.alpha, 0.62)
    XCTAssertEqual(paint.returnGlyph.alpha, 0.46)
  }
  func testPaintGuttersDoNotMoveInteractiveCardOrTextAnchor() throws {
    let layout = try XCTUnwrap(Layout(anchor: .init(x: 120, y: 8, width: 620, height: 456), suggestionCount: 0))
    XCTAssertEqual(layout.cardInParent, .init(x: 120, y: 8, width: 620, height: 99))
    XCTAssertEqual(layout.paintInParent, .init(x: 96, y: 8, width: 668, height: 163))
    XCTAssertEqual(layout.cardInPaint, .init(x: 24, y: 0, width: 620, height: 99))
    let field = Layout.textField(cardWidth: layout.cardInParent.width, scopeWidth: 0)
    XCTAssertEqual(field.offsetBy(dx: layout.cardInParent.minX, dy: layout.cardInParent.minY),
      .init(x: 166, y: 28, width: 560, height: 26))
    XCTAssertFalse(layout.cardInParent.contains(CGPoint(x: 110, y: 20)))
    XCTAssertTrue(layout.paintInParent.contains(CGPoint(x: 110, y: 20)))
  }
  func testRowCountsAreBoundedWithoutOverflow() {
    XCTAssertEqual(Layout.height(suggestionCount: -1), 99)
    XCTAssertEqual(Layout.height(suggestionCount: 0), 99)
    XCTAssertEqual(Layout.height(suggestionCount: 1), 148)
    XCTAssertEqual(Layout.height(suggestionCount: 8), 435)
    XCTAssertEqual(Layout.height(suggestionCount: .max), 435)
    XCTAssertEqual(Layout.listHeight(suggestionCount: .min), 0)
    XCTAssertEqual(Layout.listHeight(suggestionCount: .max), 323)
  }
  func testNormalRowsFitAboveSubmitForEveryCount() throws {
    for count in 0...8 {
      let layout = try XCTUnwrap(Layout(anchor: .init(x: 0, y: 0, width: 600, height: 456), suggestionCount: count))
      let card = CGRect(origin: .zero, size: layout.cardInParent.size)
      let viewport = Layout.listViewport(cardBounds: card, suggestionCount: count)
      let button = Layout.submitButton(cardBounds: card)
      XCTAssertEqual(viewport.height, Layout.listHeight(suggestionCount: count))
      if count > 0 { XCTAssertLessThan(viewport.maxY, button.minY) }
      XCTAssertTrue(card.contains(button))
    }
  }
  func testShortPanelKeepsFullDocumentAndBoundsScrollViewport() throws {
    let layout = try XCTUnwrap(Layout(anchor: .init(x: 0, y: 0, width: 400, height: 250), suggestionCount: 8))
    let card = CGRect(origin: .zero, size: layout.cardInParent.size)
    let viewport = Layout.listViewport(cardBounds: card, suggestionCount: 8)
    XCTAssertEqual(card.height, 250)
    XCTAssertEqual(Layout.listHeight(suggestionCount: 8), 323)
    XCTAssertEqual(viewport, .init(x: 8, y: 58, width: 384, height: 138))
    XCTAssertLessThan(viewport.maxY, Layout.submitButton(cardBounds: card).minY)
  }
  func testScopeGeometryPreservesProductionInputReserve() {
    XCTAssertEqual(Layout.scopeWidth(measured: 1000, cardWidth: 320), 116)
    XCTAssertEqual(Layout.scopeWidth(measured: 1000, cardWidth: 620), 313)
    XCTAssertEqual(Layout.scopeWidth(measured: 1000, cardWidth: 1000), 340)
    XCTAssertEqual(Layout.scopeWidth(measured: 5, cardWidth: 620), 40)
    XCTAssertEqual(Layout.scopeWidth(measured: 0, cardWidth: 620), 0)
    XCTAssertEqual(Layout.scopeWidth(measured: CGFloat.nan, cardWidth: 620), 0)
    XCTAssertEqual(Layout.textField(cardWidth: 320, scopeWidth: 116), .init(x: 189, y: 20, width: 117, height: 26))
  }
  func testMalformedFramesAreRejectedAndTinyValidRequestsRemainBounded() throws {
    for frame in [CGRect(x: CGFloat.nan, y: 0, width: 600, height: 456),
      CGRect(x: 0, y: CGFloat.infinity, width: 600, height: 456),
      CGRect(x: 0, y: 0, width: -1, height: 456),
      CGRect(x: 0, y: 0, width: 600, height: -1)] {
      XCTAssertNil(Layout(anchor: frame, suggestionCount: 8))
    }
    let tiny = try XCTUnwrap(Layout(anchor: .init(x: 0, y: 0, width: 1, height: 1), suggestionCount: 8))
    XCTAssertEqual(tiny.cardInParent.size, .init(width: 320, height: 96))
    let automatic = try XCTUnwrap(Layout(anchor: .zero, suggestionCount: 8))
    XCTAssertEqual(automatic.cardInParent.size, .init(width: 320, height: 435))
  }
  func testGutterRoundTripAcrossFractionalAnchorsAndCounts() throws {
    for count in 0...8 { for width in [CGFloat(320), 519.5, 880.25] {
      let layout = try XCTUnwrap(Layout(anchor: .init(x: 113.25, y: 7.5, width: width, height: 456), suggestionCount: count))
      let local = Layout.card(inPaintBounds: CGRect(origin: .zero, size: layout.paintInParent.size))
      XCTAssertEqual(local, layout.cardInPaint)
      XCTAssertEqual(local.offsetBy(dx: layout.paintInParent.minX, dy: layout.paintInParent.minY), layout.cardInParent)
    } }
  }
  func testProductionShapeAndFiniteAnimationRecipe() {
    XCTAssertEqual(Theme.shadowOffset, .init(width: 0, height: -11))
    XCTAssertEqual(Theme.shadowBlur, 18)
    XCTAssertEqual(Theme.radius, 18)
    XCTAssertEqual(Theme.compactRadius, 12)
    XCTAssertEqual(Theme.revealDuration, 0.08)
    let frame = CGRect(x: 24, y: 0, width: 620, height: 99)
    let path = RadiusNativeOmniboxPanelPath.rounded(frame, radius: Theme.radius)
    XCTAssertEqual(path.boundingBoxOfPath, frame)
    XCTAssertTrue(path.contains(CGPoint(x: 50, y: 30)))
    XCTAssertFalse(path.contains(CGPoint(x: 24.5, y: 0.5)))
    XCTAssertTrue(RadiusNativeOmniboxPanelPath.rounded(.zero, radius: 18).isEmpty)
  }
  func testUnflippedHostRetainsInteractiveAnchorWhileGutterExtendsDown() throws {
    let anchor = CGRect(x: 120, y: 8, width: 620, height: 456)
    for count in 0...8 {
      let layout = try XCTUnwrap(Layout(anchor: anchor, suggestionCount: count, parentIsFlipped: false))
      XCTAssertEqual(layout.paintInParent.minY, -56)
      let actualParentCard = CGRect(x: layout.paintInParent.minX+layout.cardInPaint.minX,
        y: layout.paintInParent.maxY-layout.cardInPaint.maxY,
        width: layout.cardInPaint.width, height: layout.cardInPaint.height)
      XCTAssertEqual(actualParentCard, layout.cardInParent)
      XCTAssertEqual(actualParentCard.origin, anchor.origin)
    }
  }
  func testRevealCompletionIsExactlyOnce() {
    var fence = RadiusNativeOmniboxRevealFence()
    XCTAssertFalse(fence.isRevealing)
    let token = fence.begin()
    XCTAssertTrue(fence.isRevealing)
    XCTAssertTrue(fence.complete(token))
    XCTAssertFalse(fence.complete(token))
    XCTAssertFalse(fence.isRevealing)
  }
  func testOldRevealCannotCompleteReopenedPanel() {
    var fence = RadiusNativeOmniboxRevealFence()
    let first = fence.begin(), second = fence.begin()
    XCTAssertFalse(fence.complete(first))
    XCTAssertTrue(fence.isRevealing)
    XCTAssertTrue(fence.complete(second))
  }
  func testCancelReanchorOrReducedMotionRejectsPendingCompletion() {
    var fence = RadiusNativeOmniboxRevealFence()
    let token = fence.begin()
    fence.cancel()
    XCTAssertFalse(fence.complete(token))
    XCTAssertFalse(fence.isRevealing)
    let next = fence.begin()
    XCTAssertTrue(fence.complete(next))
  }
  private func equal(_ a: RadiusNativeRGBA, _ b: RadiusNativeRGBA, file: StaticString = #filePath, line: UInt = #line) {
    XCTAssertEqual(a.red, b.red, accuracy: 1e-12, file: file, line: line)
    XCTAssertEqual(a.green, b.green, accuracy: 1e-12, file: file, line: line)
    XCTAssertEqual(a.blue, b.blue, accuracy: 1e-12, file: file, line: line)
    XCTAssertEqual(a.alpha, b.alpha, accuracy: 1e-12, file: file, line: line)
  }
}
