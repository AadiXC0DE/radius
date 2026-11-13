import AppKit

public struct RadiusNativeSpaceLook: Codable, Equatable, Sendable {
  public struct Color: Codable, Equatable, Sendable {
    public var hex: String
    public var x: Double
    public var y: Double
  }
  public var appearance: String
  public var colors: [Color]
  public var glass: Bool
  public var transparency: Double
  public var grain: Double
  public var shiftWithTabs: Bool
  public var takeSiteColor: Bool
  public var drawings: String

  var valid: Bool {
    ["inherit", "light", "dark"].contains(appearance) && (1...3).contains(colors.count)
      && transparency.isFinite && (0...1).contains(transparency)
      && grain.isFinite && (0...1).contains(grain)
      && ["none", "browser", "life", "halloween"].contains(drawings)
      && colors.allSatisfy { color in
        color.hex.range(of: "^#[0-9a-fA-F]{6}$", options: .regularExpression) != nil
          && color.x.isFinite && color.y.isFinite && (0...1).contains(color.x) && (0...1).contains(color.y)
      }
  }
}

/// Independent procedural artwork on the native backdrop. The parent applies
/// the existing guest/card exclusion mask, so no theme paint covers web content.
@MainActor
final class RadiusNativeSpaceLookView: NSView {
  var look: RadiusNativeSpaceLook? { didSet { if oldValue != look { needsDisplay = true } } }
  var dark = false { didSet { if oldValue != dark { needsDisplay = true } } }
  var reduceTransparency = false { didSet { if oldValue != reduceTransparency { needsDisplay = true } } }
  var increaseContrast = false { didSet { if oldValue != increaseContrast { needsDisplay = true } } }
  override var isFlipped: Bool { true }
  override var allowsVibrancy: Bool { false }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
  override func draw(_ dirtyRect: NSRect) {
    guard let look, look.valid, !bounds.isEmpty else { return }
    let ground = dark ? NSColor(srgbRed: 0.08, green: 0.08, blue: 0.09, alpha: 1)
      : NSColor(srgbRed: 0.96, green: 0.96, blue: 0.97, alpha: 1)
    let opacity = reduceTransparency ? 1 : look.glass ? 0 : 1-look.transparency
    ground.withAlphaComponent(opacity).setFill(); bounds.fill()
    let strength = increaseContrast ? 0.08 : look.glass ? 0.20 : 0.15+0.60*(1-look.transparency)
    for stop in look.colors {
      let color = NSColor.radiusHex(stop.hex, fallback: ground)
      let center = CGPoint(x: bounds.width*stop.x, y: bounds.height*stop.y)
      let radius = max(bounds.width, bounds.height)*0.95
      let gradient = NSGradient(colors: [color.withAlphaComponent(strength), color.withAlphaComponent(0)])
      gradient?.draw(fromCenter: center, radius: 0, toCenter: center, radius: radius,
        options: [.drawsBeforeStartingLocation, .drawsAfterEndingLocation])
    }
    if look.grain > 0 && !increaseContrast {
      let count = min(6000, Int(bounds.width*bounds.height/70))
      for i in 0..<count {
        let x = CGFloat((i*7919+31)%10007)/10007*bounds.width
        let y = CGFloat((i*3571+17)%9973)/9973*bounds.height
        (i%2 == 0 ? NSColor.white : NSColor.black).withAlphaComponent(look.grain*0.14).setFill()
        CGRect(x: x, y: y, width: 0.7+Double(i%3)*0.3, height: 0.7+Double(i%3)*0.3).fill()
      }
    }
    guard look.drawings != "none", !increaseContrast else { return }
    let symbol = look.drawings == "browser" ? "globe" : look.drawings == "life" ? "leaf" : "moon.stars"
    guard let image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(paletteColors: [dark ? .white : .black])) else { return }
    image.isTemplate = false
    for row in 0...Int(bounds.height/96) {
      for column in 0...Int(bounds.width/96) {
        image.draw(in: CGRect(x: column*96 + (row%2)*36+12, y: row*96+14, width: 28, height: 28),
          from: .zero, operation: .sourceOver, fraction: dark ? 0.06 : 0.07, respectFlipped: true, hints: nil)
      }
    }
  }
}
