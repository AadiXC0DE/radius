import AppKit

/// Header-local presentation: never recolor the cached website image used by
/// the sidebar. Analyze once per source, not on hover or page-color updates.
struct RadiusNativePaneFavicon {
  let original: NSImage
  private let template: NSImage?
  private let luminance: Double?

  init(_ image: NSImage) {
    original = image
    luminance = Self.monochromeLuminance(image)
    template = luminance == nil ? nil : image.copy() as? NSImage
    template?.isTemplate = true
  }

  func image(backgroundLuminance: Double) -> NSImage {
    guard let luminance, let template else { return original }
    let contrast = (max(luminance, backgroundLuminance) + 0.05)
      / (min(luminance, backgroundLuminance) + 0.05)
    return contrast < 3 ? template : original
  }

  private static func monochromeLuminance(_ image: NSImage) -> Double? {
    // Only neutral, transparent glyphs are safe to tint. Preserve colored
    // brands, opaque tiles, and black/white artwork with internal detail.
    let side = 32
    guard image.size.width.isFinite, image.size.height.isFinite,
      image.size.width > 0, image.size.height > 0,
      let space = CGColorSpace(name: CGColorSpace.sRGB),
      let context = CGContext(data: nil, width: side, height: side,
        bitsPerComponent: 8, bytesPerRow: side * 4, space: space,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue)
    else { return nil }
    NSGraphicsContext.saveGraphicsState()
    defer { NSGraphicsContext.restoreGraphicsState() }
    NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
    image.draw(in: CGRect(x: 0, y: 0, width: side, height: side),
      from: .zero, operation: .copy, fraction: 1)
    guard let pixels = context.data?.assumingMemoryBound(to: UInt8.self) else { return nil }
    var transparent = 0
    var weight = 0.0, total = 0.0, darkest = 1.0, lightest = 0.0
    func linear(_ c: Double) -> Double {
      c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
    }
    for offset in stride(from: 0, to: side * side * 4, by: 4) {
      let alpha = Double(pixels[offset + 3]) / 255
      if alpha < 0.1 { transparent += 1; continue }
      // Unpremultiply before comparing colors; antialiased edges retain the
      // original glyph's alpha in the template image.
      let r = min(1, Double(pixels[offset]) / 255 / alpha)
      let g = min(1, Double(pixels[offset + 1]) / 255 / alpha)
      let b = min(1, Double(pixels[offset + 2]) / 255 / alpha)
      guard max(r, g, b) - min(r, g, b) <= 0.08 else { return nil }
      let value = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
      darkest = min(darkest, value); lightest = max(lightest, value)
      weight += alpha; total += value * alpha
    }
    guard transparent > side * side / 20, weight > 0,
      lightest - darkest < 0.1 else { return nil }
    return total / weight
  }
}
