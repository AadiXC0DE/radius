import AppKit

/// Adjust only as far toward black or white as needed. Both blends preserve
/// the accent's hue; a color that already reads against the chrome is unchanged.
enum RadiusNativeSpaceDotColor {
  static func luminance(_ color: NSColor) -> Double {
    let rgb = color.usingColorSpace(.sRGB) ?? .black
    return RadiusNativeActionColor.luminance(.init(red: rgb.redComponent,
      green: rgb.greenComponent, blue: rgb.blueComponent))
  }

  static func contrast(_ color: NSColor, on background: NSColor) -> Double {
    let a = luminance(color), b = luminance(background)
    return (max(a, b) + 0.05) / (min(a, b) + 0.05)
  }

  static func mix(_ a: NSColor, _ b: NSColor, fraction: CGFloat) -> NSColor {
    let a = a.usingColorSpace(.sRGB) ?? .black
    let b = b.usingColorSpace(.sRGB) ?? .black
    let t = min(1, max(0, fraction))
    return NSColor(srgbRed: a.redComponent + (b.redComponent - a.redComponent) * t,
      green: a.greenComponent + (b.greenComponent - a.greenComponent) * t,
      blue: a.blueComponent + (b.blueComponent - a.blueComponent) * t, alpha: 1)
  }

  static func resolve(_ color: NSColor, on background: NSColor, increasedContrast: Bool = false) -> NSColor {
    let target = increasedContrast ? 4.5 : 3.0
    let backgroundLuminance = luminance(background)
    func ratio(_ candidate: NSColor) -> Double {
      let value = luminance(candidate)
      return (max(value, backgroundLuminance) + 0.05) / (min(value, backgroundLuminance) + 0.05)
    }
    guard ratio(color) < target else { return color }
    let ink: NSColor = (backgroundLuminance + 0.05) / 0.05 >= 1.05 / (backgroundLuminance + 0.05) ? .black : .white
    var lower: CGFloat = 0, upper: CGFloat = 1
    for _ in 0..<16 {
      let fraction = (lower + upper) / 2
      if ratio(mix(color, ink, fraction: fraction)) < target { lower = fraction }
      else { upper = fraction }
    }
    return mix(color, ink, fraction: upper)
  }

  /// Evaluate the theme at the control's position, using the same ground,
  /// radial falloff and opacity as the artwork. Live glass has no stable pixel
  /// color, so use its appearance's solid fallback as the underlying material.
  /// Fine grain and decorative drawings intentionally do not modulate the dots.
  static func background(_ appearance: RadiusNativeSpaceBackdropAppearance,
    at point: CGPoint, size: CGSize, active: Bool, reduceTransparency: Bool,
    increaseContrast: Bool) -> NSColor {
    let material = appearance.dark
      ? NSColor(srgbRed: 30/255, green: 30/255, blue: 32/255, alpha: 1)
      : NSColor(srgbRed: 246/255, green: 246/255, blue: 248/255, alpha: 1)
    guard size.width > 0, size.height > 0 else { return material }
    if let look = appearance.look, look.valid {
      var color = reduceTransparency || !look.glass
        ? RadiusNativeSpaceLook.groundColor(dark: appearance.dark) : material
      let radius = max(size.width, size.height) * 0.95
      for stop in look.colors {
        let distance = hypot(point.x - size.width * stop.x, point.y - size.height * stop.y)
        let alpha = look.tintStrength(increaseContrast: increaseContrast) * max(0, 1 - distance / radius)
        color = mix(color, .radiusHex(stop.hex, fallback: material), fraction: alpha)
      }
      return mix(material, color, fraction: reduceTransparency || look.glass ? 1 : 1 - look.transparency)
    }
    let paint = appearance.theme.paint(dark: appearance.dark, active: active,
      reduceTransparency: reduceTransparency, increaseContrast: increaseContrast)
    let top = paint.tintStops[0], bottom = paint.tintStops[1]
    let fraction = min(1, max(0, point.y / size.height))
    let alpha = top.alpha + (bottom.alpha - top.alpha) * fraction
    let tint = NSColor(cgColor: top.withAlpha(1).chromeCGColor) ?? material
    return mix(material, tint, fraction: alpha)
  }
}
