import AppKit

/// Resolves names only. No file access, Quick Look, font registration, or network work on hover.
public struct RadiusNativeFileIcon: Equatable, Sendable {
  let glyph: String
  let tone: String
  let badge: String?

  init(catalogValue: String) {
    let parts = catalogValue.split(separator: "|", maxSplits: 1).map(String.init)
    let symbol = parts.first ?? "default"
    glyph = symbol.hasPrefix("@") ? "default" : symbol
    tone = parts.count > 1 ? parts[1] : "grey"
    badge = symbol.hasPrefix("@") ? String(symbol.dropFirst()) : nil
  }

  public static func resolve(path: String) -> Self {
    let name = path.split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init)?.lowercased() ?? ""
    if let exact = RadiusNativeFileIconCatalog.filenames[name] { return .init(catalogValue: exact) }
    // Longest, boundary-aware name wins: Dockerfile.dev matches; myDockerfile.txt does not.
    if let prefix = namePrefixes.first(where: { name == $0 || name.hasPrefix($0 + ".") }) {
      return .init(catalogValue: RadiusNativeFileIconCatalog.prefixes[prefix]!)
    }
    let components = name.split(separator: ".", omittingEmptySubsequences: false)
    // Try compound suffixes first (spec.ts, tar.gz, css.map), then the last extension.
    for index in components.indices.dropFirst() {
      let suffix = components[index...].joined(separator: ".")
      if let value = RadiusNativeFileIconCatalog.extensions[suffix] { return .init(catalogValue: value) }
    }
    let suffix = components.count > 1 ? String(components.last ?? "") : ""
    let letters = suffix.unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) }
    let badge = String(String.UnicodeScalarView(letters.prefix(3))).uppercased()
    return .init(catalogValue: badge.isEmpty ? "default|grey" : "@\(badge)|blue")
  }

  private static let namePrefixes = RadiusNativeFileIconCatalog.prefixes.keys.sorted {
    $0.count == $1.count ? $0 < $1 : $0.count > $1.count
  }
}

/// One passive 24pt accessory. Its 16pt ink square is independent of the font's
/// wildly differing em-space padding. Selection never turns a language logo into a template.
@MainActor
final class RadiusNativeFileIconView: NSView {
  static let tileSize: CGFloat = 24
  static let glyphSize: CGFloat = 16
  private(set) var descriptor = RadiusNativeFileIcon.resolve(path: "")
  private(set) var dark = false
  private(set) var increasedContrast = false

  override init(frame: NSRect) {
    super.init(frame: frame)
    setAccessibilityElement(false)
    setAccessibilityIdentifier("radius.omnibar.file-type-icon")
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  func configure(_ descriptor: RadiusNativeFileIcon, dark: Bool, increasedContrast: Bool) {
    self.descriptor = descriptor
    self.dark = dark
    self.increasedContrast = increasedContrast
    needsDisplay = true
  }

  static func color(tone: String, dark: Bool, increasedContrast: Bool = false) -> NSColor {
    // Same Seti hue families, adjusted for a minimum 3:1 contrast against both
    // tile gradient endpoints. Neutral outlines are darker, never white-on-white.
    let palette: [String: (UInt32, UInt32)] = [
      "blue": (0x17688B, 0x77BBDF), "green": (0x3B731D, 0xA4D270),
      "orange": (0xAD490F, 0xF5B274), "pink": (0xAD2F68, 0xEEA0C4),
      "purple": (0x7547A3, 0xC3A4ED), "red": (0xAA2E40, 0xEE919C),
      "yellow": (0x806400, 0xE7CD69), "seti-primary": (0x17688B, 0x77BBDF),
    ]
    let pair = palette[tone] ?? (0x58626C, 0xC3C8D1)
    let color = rgb(dark ? pair.1 : pair.0)
    return increasedContrast
      ? color.blended(withFraction: 0.3, of: dark ? .white : .black) ?? color : color
  }

  static func tileColors(dark: Bool) -> (NSColor, NSColor) {
    dark ? (rgb(0x30323A), rgb(0x41444D)) : (rgb(0xE9EBEE), rgb(0xFAFBFC))
  }

  private static func rgb(_ hex: UInt32) -> NSColor {
    NSColor(srgbRed: CGFloat((hex >> 16) & 255) / 255,
      green: CGFloat((hex >> 8) & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: 1)
  }

  override func draw(_ dirtyRect: NSRect) {
    guard let context = NSGraphicsContext.current?.cgContext else { return }
    let scale = window?.backingScaleFactor ?? 2
    let pixel = 1 / scale
    let rect = bounds.insetBy(dx: pixel / 2, dy: pixel / 2)
    let tile = NSBezierPath(roundedRect: rect,
      xRadius: RadiusNativeOmniboxRowMetrics.accessoryCornerRadius,
      yRadius: RadiusNativeOmniboxRowMetrics.accessoryCornerRadius)
    let colors = Self.tileColors(dark: dark)
    if increasedContrast {
      colors.0.setFill()
      tile.fill()
    } else {
      NSGradient(starting: colors.0, ending: colors.1)?.draw(in: tile, angle: 90)
    }
    (dark ? NSColor.white : NSColor.black).withAlphaComponent(increasedContrast ? 0.42 : 0.12).setStroke()
    tile.lineWidth = pixel
    tile.stroke()

    let color = Self.color(tone: descriptor.tone, dark: dark, increasedContrast: increasedContrast)
    if let badge = descriptor.badge {
      let attributes: [NSAttributedString.Key: Any] = [
        .font: NSFont.monospacedSystemFont(ofSize: 8, weight: .bold), .foregroundColor: color,
      ]
      let text = badge as NSString
      let size = text.size(withAttributes: attributes)
      // Bound even unusual uppercase expansions to the same ink square.
      context.saveGState()
      context.translateBy(x: bounds.midX, y: bounds.midY)
      let fit = min(1, Self.glyphSize / max(size.width, size.height))
      context.scaleBy(x: fit, y: fit)
      text.draw(at: CGPoint(x: -size.width / 2, y: -size.height / 2), withAttributes: attributes)
      context.restoreGState()
    } else if let path = Self.outline(for: descriptor.glyph) {
      context.saveGState()
      context.translateBy(x: bounds.midX - Self.glyphSize / 2, y: bounds.midY - Self.glyphSize / 2)
      // Sub-pixel relief on the tile, not a large extruded or animated logo.
      if !increasedContrast {
        context.setShadow(offset: CGSize(width: 0, height: -0.5), blur: 0.5,
          color: NSColor.black.withAlphaComponent(dark ? 0.25 : 0.12).cgColor)
      }
      context.addPath(path)
      context.setFillColor(color.cgColor)
      context.fillPath()
      context.restoreGState()
    }
  }

  // Cache is bounded by the 161 bundled outlines, never by user filenames.
  private static var outlines: [String: CGPath] = [:]
  static func outline(for glyph: String) -> CGPath? {
    if let cached = outlines[glyph] { return cached }
    guard let encoded = RadiusNativeFileIconCatalog.paths[glyph] else { return nil }
    let path = CGMutablePath()
    for operation in encoded.split(separator: " ") {
      let values = operation.dropFirst().split(separator: ",").compactMap { Double($0).map { CGFloat($0) } }
      switch operation.first {
      case "M" where values.count == 2: path.move(to: CGPoint(x: values[0], y: values[1]))
      case "L" where values.count == 2: path.addLine(to: CGPoint(x: values[0], y: values[1]))
      case "Q" where values.count == 4:
        path.addQuadCurve(to: CGPoint(x: values[2], y: values[3]), control: CGPoint(x: values[0], y: values[1]))
      case "C" where values.count == 6:
        path.addCurve(to: CGPoint(x: values[4], y: values[5]),
          control1: CGPoint(x: values[0], y: values[1]), control2: CGPoint(x: values[2], y: values[3]))
      case "Z": path.closeSubpath()
      default: return nil
      }
    }
    outlines[glyph] = path
    return path
  }
}
