import CoreGraphics
import Foundation

/// Normal-profile icon variants from the pinned production Radius header.
/// Profile-pill/private-window presentation requires an explicit host projection;
/// neither a profile name nor the active tab is a safe substitute for that state.
enum RadiusNativeHeaderButtonKind: CaseIterable, Sendable {
  case profile, tabSearch

  var glyph: RadiusNativeTabChromeGlyph { self == .profile ? .profileUserRound : .chevronDown }
  var glyphSize: CGFloat { self == .profile ? 16 : 18 }
  var strokeWidth: CGFloat { self == .profile ? 1.75 : 2 }
  var continuousCorners: Bool { self == .tabSearch }
  static let controlSize = CGSize(width: 42, height: 32)
  static let cornerRadius: CGFloat = 10
  static let transitionDuration: Double = 0.15

  func glyphFrame(in bounds: CGRect) -> CGRect {
    CGRect(x: bounds.midX-glyphSize/2, y: bounds.midY-glyphSize/2,
      width: glyphSize, height: glyphSize)
  }
}

struct RadiusNativeHeaderButtonInteraction: Equatable, Sendable {
  var hovered = false
  var pressed = false
  var keyboardFocused = false
  var windowActive = false
  var visible = false
  var enabled = true
  var menuOpen = false
}

struct RadiusNativeHeaderButtonPaint: Equatable, Sendable {
  let background: RadiusNativeRGBA
  let foreground: RadiusNativeRGBA

  static func resolve(kind: RadiusNativeHeaderButtonKind, dark: Bool,
                      interaction state: RadiusNativeHeaderButtonInteraction) -> Self {
    let primary: RadiusNativeRGBA = .rgb255(dark ? 245 : 23, dark ? 245 : 23, dark ? 245 : 23)
    let idle: RadiusNativeRGBA = kind == .profile
      ? .rgb255(dark ? 163 : 115, dark ? 163 : 115, dark ? 163 : 115)
      : dark ? .white.withAlpha(0.7) : .rgb255(126, 119, 124)
    let available = state.enabled && state.visible
    let hovered = available && state.windowActive && state.hovered
    // Production profile :focus-visible is a background exception. Tab search
    // retains the native keyboard focus ring, not an invented CSS hover state.
    let focused = available && state.windowActive && state.keyboardFocused && kind == .profile
    let expanded = available && kind == .tabSearch && state.menuOpen
    let pressed = available && state.windowActive && kind == .profile && state.pressed
    let background: RadiusNativeRGBA = pressed || expanded
      ? .white.withAlpha(dark ? 0.04 : 0.25)
      : hovered || focused ? .white.withAlpha(dark ? 0.08 : 0.5) : .clear
    return .init(background: background,
      foreground: hovered || focused || expanded ? primary : idle)
  }
}

/// A UI presentation lifetime, not a tab/profile model. Reusing a prompt ID or
/// receiving a late dismissal cannot clear a newer button's open-menu paint.
struct RadiusNativeHeaderMenuLifetime: Sendable {
  private var generation: UInt64 = 0
  private(set) var token: UInt64?
  var isOpen: Bool { token != nil }
  mutating func begin() -> UInt64 {
    generation &+= 1; token = generation; return generation
  }
  @discardableResult mutating func finish(_ token: UInt64) -> Bool {
    guard self.token == token else { return false }
    self.token = nil; return true
  }
  mutating func invalidate() { generation &+= 1; token = nil }
}
