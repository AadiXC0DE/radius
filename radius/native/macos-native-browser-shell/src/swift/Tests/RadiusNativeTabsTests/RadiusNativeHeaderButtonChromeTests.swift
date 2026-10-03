import CoreGraphics
import XCTest
@testable import RadiusNativeTabs

/// View-free source contract, not an AppKit hover or product acceptance test.
final class RadiusNativeHeaderButtonChromeTests: XCTestCase {
  private func paint(_ kind: RadiusNativeHeaderButtonKind, dark: Bool = false,
                     hovered: Bool = false, pressed: Bool = false, focused: Bool = false,
                     menu: Bool = false, active: Bool = true, visible: Bool = true,
                     enabled: Bool = true) -> RadiusNativeHeaderButtonPaint {
    .resolve(kind: kind, dark: dark, interaction: .init(hovered: hovered, pressed: pressed,
      keyboardFocused: focused, windowActive: active, visible: visible, enabled: enabled, menuOpen: menu))
  }
  func testNormalProfileIdleUsesProductionMutedTokens() {
    XCTAssertEqual(paint(.profile).foreground, .rgb255(115, 115, 115))
    XCTAssertEqual(paint(.profile, dark: true).foreground, .rgb255(163, 163, 163))
    XCTAssertEqual(paint(.profile).background, .clear)
    XCTAssertEqual(paint(.profile, dark: true).background, .clear)
  }
  func testTabSearchIdleUsesItsOwnTintRatherThanProfileTint() {
    XCTAssertEqual(paint(.tabSearch).foreground, .rgb255(126, 119, 124))
    XCTAssertEqual(paint(.tabSearch, dark: true).foreground, .white.withAlpha(0.7))
    XCTAssertEqual(paint(.tabSearch).background, .clear)
  }
  func testBothHoverPalettesMatchProduction() {
    for kind in RadiusNativeHeaderButtonKind.allCases {
      XCTAssertEqual(paint(kind, hovered: true).background, .white.withAlpha(0.5))
      XCTAssertEqual(paint(kind, hovered: true).foreground, .rgb255(23, 23, 23))
      XCTAssertEqual(paint(kind, dark: true, hovered: true).background, .white.withAlpha(0.08))
      XCTAssertEqual(paint(kind, dark: true, hovered: true).foreground, .rgb255(245, 245, 245))
    }
  }
  func testRepeatedEntryAndLeaveReturnToExactIdleValues() {
    for kind in RadiusNativeHeaderButtonKind.allCases { for dark in [false, true] {
      let idle = paint(kind, dark: dark)
      for _ in 0..<100 {
        XCTAssertNotEqual(paint(kind, dark: dark, hovered: true), idle)
        XCTAssertEqual(paint(kind, dark: dark, hovered: false), idle)
      }
    }}
  }
  func testProfilePressOverridesHoverAndKeepsForeground() {
    for dark in [false, true] {
      let pressed = paint(.profile, dark: dark, hovered: true, pressed: true)
      XCTAssertEqual(pressed.background, .white.withAlpha(dark ? 0.04 : 0.25))
      XCTAssertEqual(pressed.foreground, paint(.profile, dark: dark, hovered: true).foreground)
      XCTAssertEqual(paint(.profile, dark: dark, pressed: true).foreground, paint(.profile, dark: dark).foreground)
    }
  }
  func testTabSearchDoesNotInventSeparatePressedCSS() {
    for dark in [false, true] { for hover in [false, true] {
      XCTAssertEqual(paint(.tabSearch, dark: dark, hovered: hover, pressed: true),
        paint(.tabSearch, dark: dark, hovered: hover))
    }}
  }
  func testTabSearchExpandedOverridesHoverUntilDismissal() {
    for dark in [false, true] { for hover in [false, true] {
      let expanded = paint(.tabSearch, dark: dark, hovered: hover, menu: true)
      XCTAssertEqual(expanded.background, .white.withAlpha(dark ? 0.04 : 0.25))
      XCTAssertEqual(expanded.foreground, paint(.tabSearch, dark: dark, hovered: true).foreground)
      XCTAssertNotEqual(expanded.background, paint(.tabSearch, dark: dark, hovered: hover).background)
    }}
  }
  func testProfileMenuDoesNotInventAnExpandedBackground() {
    for dark in [false, true] { for hover in [false, true] {
      XCTAssertEqual(paint(.profile, dark: dark, hovered: hover, menu: true), paint(.profile, dark: dark, hovered: hover))
    }}
  }
  func testKeyboardFocusUsesProfileExceptionOnly() {
    for dark in [false, true] {
      XCTAssertEqual(paint(.profile, dark: dark, focused: true), paint(.profile, dark: dark, hovered: true))
      XCTAssertEqual(paint(.tabSearch, dark: dark, focused: true), paint(.tabSearch, dark: dark))
    }
  }
  func testInactiveWindowsCannotRetainHoverPressOrFocusPaint() {
    for kind in RadiusNativeHeaderButtonKind.allCases { for dark in [false, true] {
      XCTAssertEqual(paint(kind, dark: dark, hovered: true, pressed: true, focused: true, active: false), paint(kind, dark: dark))
    }}
    // Expansion belongs to the still-owned menu, not to pointer/key activity.
    XCTAssertEqual(paint(.tabSearch, menu: true, active: false), paint(.tabSearch, menu: true))
  }
  func testHiddenAndDisabledControlsSuppressAllInteractivePaint() {
    for kind in RadiusNativeHeaderButtonKind.allCases { for dark in [false, true] {
      for bits in 0..<16 {
        let state = RadiusNativeHeaderButtonInteraction(hovered: bits & 1 != 0, pressed: bits & 2 != 0,
          keyboardFocused: bits & 4 != 0, windowActive: true, visible: false, enabled: true, menuOpen: bits & 8 != 0)
        XCTAssertEqual(RadiusNativeHeaderButtonPaint.resolve(kind: kind, dark: dark, interaction: state), paint(kind, dark: dark))
        var disabled = state; disabled.visible = true; disabled.enabled = false
        XCTAssertEqual(RadiusNativeHeaderButtonPaint.resolve(kind: kind, dark: dark, interaction: disabled), paint(kind, dark: dark))
      }
    }}
  }
  func testExactGlyphAndUnchangingGeometryContracts() {
    XCTAssertEqual(RadiusNativeHeaderButtonKind.controlSize, CGSize(width: 42, height: 32))
    XCTAssertEqual(RadiusNativeHeaderButtonKind.cornerRadius, 10)
    XCTAssertEqual(RadiusNativeHeaderButtonKind.transitionDuration, 0.15)
    XCTAssertEqual(RadiusNativeHeaderButtonKind.profile.glyph, .profileUserRound)
    XCTAssertEqual(RadiusNativeHeaderButtonKind.tabSearch.glyph, .chevronDown)
    XCTAssertEqual(RadiusNativeHeaderButtonKind.profile.strokeWidth, 1.75)
    XCTAssertEqual(RadiusNativeHeaderButtonKind.tabSearch.strokeWidth, 2)
    XCTAssertFalse(RadiusNativeHeaderButtonKind.profile.continuousCorners)
    XCTAssertTrue(RadiusNativeHeaderButtonKind.tabSearch.continuousCorners)
    let bounds = CGRect(x: 3.5, y: 7.25, width: 42, height: 32)
    XCTAssertEqual(RadiusNativeHeaderButtonKind.profile.glyphFrame(in: bounds), CGRect(x: 16.5, y: 15.25, width: 16, height: 16))
    XCTAssertEqual(RadiusNativeHeaderButtonKind.tabSearch.glyphFrame(in: bounds), CGRect(x: 15.5, y: 14.25, width: 18, height: 18))
  }
  func testProfileGlyphContainsFullHeadAndOpenShoulderArc() {
    let path = RadiusNativeTabChromeGlyph.profileUserRound.path()
    XCTAssertEqual(path.boundingBoxOfPath.minX, 4, accuracy: 1e-9)
    XCTAssertEqual(path.boundingBoxOfPath.maxX, 20, accuracy: 1e-9)
    XCTAssertEqual(path.boundingBoxOfPath.minY, 3, accuracy: 1e-9)
    XCTAssertEqual(path.boundingBoxOfPath.maxY, 21, accuracy: 1e-9)
    XCTAssertFalse(RadiusNativeTabChromeGlyph.profileUserRound.filled)
  }
  func testLateMenuCompletionCannotClearReplacement() {
    var life = RadiusNativeHeaderMenuLifetime()
    XCTAssertFalse(life.isOpen)
    let first = life.begin(), second = life.begin()
    XCTAssertNotEqual(first, second)
    XCTAssertFalse(life.finish(first)); XCTAssertTrue(life.isOpen)
    XCTAssertTrue(life.finish(second)); XCTAssertFalse(life.isOpen)
    XCTAssertFalse(life.finish(second))
  }
  func testTeardownInvalidatesOpenAndLateMenuCallbacks() {
    var life = RadiusNativeHeaderMenuLifetime()
    let first = life.begin(); life.invalidate()
    XCTAssertFalse(life.isOpen); XCTAssertFalse(life.finish(first))
    let reattached = life.begin()
    XCTAssertFalse(life.finish(first)); XCTAssertTrue(life.isOpen)
    XCTAssertTrue(life.finish(reattached)); XCTAssertFalse(life.isOpen)
  }
}
