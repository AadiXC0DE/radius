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

/// One small, deterministic film-grain tile shared by all windows. Unlike a
/// fixed number of scattered dots, its density does not fall on larger windows
/// and its positions do not swim when the window is resized.
@MainActor
enum RadiusNativeSpaceGrain {
  static let maximumOpacity: CGFloat = 0.12

  static func opacity(for amount: Double) -> CGFloat {
    guard amount.isFinite, amount > 0 else { return 0 }
    // Keep fine texture at low settings, but compress the range so even 100%
    // stays subtle. Stored values and the completely clean zero are unchanged.
    return maximumOpacity * pow(min(1, amount), 0.35)
  }

  static let texture: CGImage? = {
    let side = 128
    var bytes = [UInt8](repeating: 0, count: side * side * 4)
    var seed: UInt32 = 0x52414449
    for pixel in 0..<(side * side) {
      seed = 1664525 &* seed &+ 1013904223
      let noise = Double(seed >> 8) / 16777215 * 2 - 1
      let alpha = UInt8(abs(noise) * 255)
      let ink: UInt8 = noise > 0 ? alpha : 0
      let offset = pixel * 4
      bytes[offset] = ink; bytes[offset + 1] = ink; bytes[offset + 2] = ink
      bytes[offset + 3] = alpha
    }
    guard let provider = CGDataProvider(data: Data(bytes) as CFData) else { return nil }
    return CGImage(width: side, height: side, bitsPerComponent: 8, bitsPerPixel: 32,
      bytesPerRow: side * 4, space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
      provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
  }()

  static func draw(in bounds: CGRect, amount: Double, context: CGContext) {
    let alpha = opacity(for: amount)
    guard alpha > 0, let texture else { return }
    context.saveGState()
    defer { context.restoreGState() }
    context.clip(to: bounds)
    context.setAlpha(alpha)
    // Texture the existing material without adding coverage. Source-over
    // would make a transparent theme more opaque as grain increases.
    context.setBlendMode(.sourceAtop)
    context.interpolationQuality = .none
    let scale = max(1, hypot(context.ctm.a, context.ctm.b))
    let size = CGFloat(texture.width) / scale
    context.draw(texture, in: CGRect(x: 0, y: 0, width: size, height: size), byTiling: true)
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
    guard let look, look.valid, !bounds.isEmpty,
      let context = NSGraphicsContext.current?.cgContext else { return }
    let opacity = reduceTransparency || look.glass ? 1 : 1-look.transparency
    guard opacity > 0 else { return }
    // Compose ground, tint, texture and drawings as one surface, then apply
    // transparency once. Fading just the ground left tint/grain visible at
    // 100% and made the slider's effective opacity depend on the grain value.
    context.saveGState()
    context.clip(to: bounds.intersection(dirtyRect))
    context.setAlpha(opacity)
    context.beginTransparencyLayer(auxiliaryInfo: nil)
    defer { context.endTransparencyLayer(); context.restoreGState() }
    let ground = dark ? NSColor(srgbRed: 0.08, green: 0.08, blue: 0.09, alpha: 1)
      : NSColor(srgbRed: 0.96, green: 0.96, blue: 0.97, alpha: 1)
    if reduceTransparency || !look.glass { ground.setFill(); bounds.fill() }
    let strength = increaseContrast ? 0.08 : look.glass ? 0.20 : 0.75
    for stop in look.colors {
      let color = NSColor.radiusHex(stop.hex, fallback: ground)
      let center = CGPoint(x: bounds.width*stop.x, y: bounds.height*stop.y)
      let radius = max(bounds.width, bounds.height)*0.95
      let gradient = NSGradient(colors: [color.withAlphaComponent(strength), color.withAlphaComponent(0)])
      gradient?.draw(fromCenter: center, radius: 0, toCenter: center, radius: radius,
        options: [.drawsBeforeStartingLocation, .drawsAfterEndingLocation])
    }
    if look.grain > 0 && !increaseContrast {
      RadiusNativeSpaceGrain.draw(in: bounds.intersection(dirtyRect), amount: look.grain, context: context)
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
