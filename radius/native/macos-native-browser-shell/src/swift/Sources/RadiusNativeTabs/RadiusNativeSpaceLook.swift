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

  static func groundColor(dark: Bool) -> NSColor {
    dark ? NSColor(srgbRed: 0.08, green: 0.08, blue: 0.09, alpha: 1)
      : NSColor(srgbRed: 0.96, green: 0.96, blue: 0.97, alpha: 1)
  }

  func tintStrength(increaseContrast: Bool) -> CGFloat {
    increaseContrast ? 0.08 : glass ? 0.20 : 0.75
  }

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
    RadiusNativeSpaceArtwork(look: look, dark: dark,
      reduceTransparency: reduceTransparency, increaseContrast: increaseContrast,
      scale: window?.backingScaleFactor ?? 2)
      .draw(in: bounds, context: context)
  }
}

/// Immutable drawing inputs resolved on the main actor. Background rasterization
/// owns its bitmap, graphics context and symbol image; it never touches an NSView.
/// NSColor/NSGradient are immutable, and the symbol is resolved to CGImage first.
struct RadiusNativeSpaceArtwork: @unchecked Sendable {
  let look: RadiusNativeSpaceLook
  let dark: Bool
  let reduceTransparency: Bool
  let increaseContrast: Bool
  let ground: NSColor
  let gradients: [NSGradient]
  let symbol: CGImage?
  let symbolSize: CGSize

  @MainActor init(look: RadiusNativeSpaceLook, dark: Bool,
    reduceTransparency: Bool, increaseContrast: Bool, scale: CGFloat = 2) {
    self.look = look; self.dark = dark
    self.reduceTransparency = reduceTransparency; self.increaseContrast = increaseContrast
    let ground = RadiusNativeSpaceLook.groundColor(dark: dark)
    self.ground = ground
    let strength = look.tintStrength(increaseContrast: increaseContrast)
    gradients = look.colors.compactMap { stop in
      let color = NSColor.radiusHex(stop.hex, fallback: ground)
      return NSGradient(colors: [color.withAlphaComponent(strength), color.withAlphaComponent(0)])
    }
    if look.drawings != "none", !increaseContrast {
      let name = look.drawings == "browser" ? "globe" : look.drawings == "life" ? "leaf" : "moon.stars"
      let image = NSImage(systemSymbolName: name, accessibilityDescription: nil)?
        .withSymbolConfiguration(.init(paletteColors: [dark ? .white : .black]))
      image?.isTemplate = false
      symbolSize = .init(width: 28, height: 28)
      symbol = image.flatMap { Self.renderSymbol($0, scale: scale) }
    } else { symbol = nil; symbolSize = .zero }
  }

  @MainActor private static func renderSymbol(_ image: NSImage, scale: CGFloat) -> CGImage? {
    guard let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil,
      pixelsWide: Int(ceil(28 * scale)), pixelsHigh: Int(ceil(28 * scale)),
      bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
      colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
      let context = NSGraphicsContext(bitmapImageRep: bitmap) else { return nil }
    bitmap.size = .init(width: 28, height: 28)
    NSGraphicsContext.saveGraphicsState()
    defer { NSGraphicsContext.restoreGraphicsState() }
    context.cgContext.scaleBy(x: scale, y: scale)
    context.cgContext.translateBy(x: 0, y: 28); context.cgContext.scaleBy(x: 1, y: -1)
    NSGraphicsContext.current = NSGraphicsContext(cgContext: context.cgContext, flipped: true)
    image.draw(in: .init(x: 0, y: 0, width: 28, height: 28), from: .zero,
      operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
    return bitmap.cgImage
  }

  func draw(in bounds: CGRect, context: CGContext) {
    guard look.valid, !bounds.isEmpty else { return }
    let opacity = reduceTransparency || look.glass ? 1 : 1-look.transparency
    guard opacity > 0 else { return }
    // Compose ground, tint, texture and drawings as one surface, then apply
    // transparency once. Fading just the ground left tint/grain visible at
    // 100% and made the slider's effective opacity depend on the grain value.
    context.saveGState()
    context.clip(to: bounds)
    context.setAlpha(opacity)
    context.beginTransparencyLayer(auxiliaryInfo: nil)
    defer { context.endTransparencyLayer(); context.restoreGState() }
    if reduceTransparency || !look.glass { ground.setFill(); bounds.fill() }
    for (stop, gradient) in zip(look.colors, gradients) {
      let center = CGPoint(x: bounds.width*stop.x, y: bounds.height*stop.y)
      let radius = max(bounds.width, bounds.height)*0.95
      gradient.draw(fromCenter: center, radius: 0, toCenter: center, radius: radius,
        options: [.drawsBeforeStartingLocation, .drawsAfterEndingLocation])
    }
    if look.grain > 0 && !increaseContrast {
      RadiusNativeSpaceGrain.draw(in: bounds, amount: look.grain, context: context)
    }
    guard let symbol else { return }
    let image = NSImage(cgImage: symbol, size: symbolSize)
    for row in 0...Int(bounds.height/96) {
      for column in 0...Int(bounds.width/96) {
        image.draw(in: CGRect(x: column*96 + (row%2)*36+12, y: row*96+14, width: 28, height: 28),
          from: .zero, operation: .sourceOver, fraction: dark ? 0.06 : 0.07, respectFlipped: true, hints: nil)
      }
    }
  }
}
