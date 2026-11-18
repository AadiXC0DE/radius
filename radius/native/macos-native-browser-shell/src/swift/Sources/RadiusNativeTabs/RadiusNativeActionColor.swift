import Foundation

/// Derive an action color from the palette rather than using a pale background
/// color as button ink. Resolution is pure and bounded.
enum RadiusNativeActionColor {
  static func luminance(_ color: RadiusNativeRGBA) -> Double {
    func linear(_ value: Double) -> Double {
      value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * linear(color.red) + 0.7152 * linear(color.green) + 0.0722 * linear(color.blue)
  }

  static func resolve(_ accent: RadiusNativeRGBA, increasedContrast: Bool = false) -> RadiusNativeRGBA {
    let components = [accent.red, accent.green, accent.blue]
    guard components.allSatisfy({ $0.isFinite && (0...1).contains($0) }) else {
      return resolve(.init(red: 0.38, green: 0.36, blue: 0.66), increasedContrast: increasedContrast)
    }
    let high = components.max()!, low = components.min()!
    let saturation = high > 0 ? (high - low) / high : 0
    let base: RadiusNativeRGBA
    if saturation < 0.18 {
      // Warm neutrals pair with slate blue; cool and balanced grays with iris.
      base = accent.red - accent.blue > 0.025
        ? .init(red: 0.28, green: 0.43, blue: 0.62)
        : .init(red: 0.38, green: 0.36, blue: 0.66)
    } else {
      // Preserve hue while giving washed-out pastels enough color to read.
      let targetSaturation = max(0.42, saturation)
      let factor = targetSaturation / saturation
      base = .init(red: high - (high - accent.red) * factor,
        green: high - (high - accent.green) * factor,
        blue: high - (high - accent.blue) * factor)
    }
    let maximumLuminance = 1.05 / (increasedContrast ? 7 : 4.5) - 0.05
    guard luminance(base) > maximumLuminance else { return base.withAlpha(1) }
    var lower = 0.0, upper = 1.0
    for _ in 0..<16 {
      let scale = (lower + upper) / 2
      let candidate = RadiusNativeRGBA(red: base.red * scale, green: base.green * scale, blue: base.blue * scale)
      if luminance(candidate) > maximumLuminance { upper = scale } else { lower = scale }
    }
    return .init(red: base.red * lower, green: base.green * lower, blue: base.blue * lower)
  }
}

