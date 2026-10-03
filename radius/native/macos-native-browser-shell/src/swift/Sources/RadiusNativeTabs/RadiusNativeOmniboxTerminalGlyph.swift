import AppKit

/// Radius-owned drawing of the rounded-square prompt used by Codex's terminal
/// command. Measured on its 20-point canvas: 1⅓-point round strokes, a compact
/// chevron, and a short baseline. No application bundle or SVG parser is needed.
enum RadiusNativeOmniboxTerminalGlyph {
  static let size = CGSize(width: 20, height: 20)
  static let strokeWidth: CGFloat = 4.0 / 3

  static func outline() -> CGPath {
    CGPath(roundedRect: CGRect(x: 10.0 / 3, y: 10.0 / 3, width: 40.0 / 3, height: 40.0 / 3),
           cornerWidth: 8.0 / 3, cornerHeight: 8.0 / 3, transform: nil)
  }

  static func prompt() -> CGPath {
    let path = CGMutablePath()
    path.move(to: CGPoint(x: 20.0 / 3, y: 25.0 / 3))
    path.addLine(to: CGPoint(x: 25.0 / 3, y: 10))
    path.addLine(to: CGPoint(x: 20.0 / 3, y: 35.0 / 3))
    path.move(to: CGPoint(x: 65.0 / 6, y: 35.0 / 3))
    path.addLine(to: CGPoint(x: 40.0 / 3, y: 35.0 / 3))
    return path
  }

  @MainActor
  static let image: NSImage = {
    let image = NSImage(size: size, flipped: true) { _ in
      guard let context = NSGraphicsContext.current?.cgContext else { return false }
      context.saveGState()
      defer { context.restoreGState() }
      context.setStrokeColor(NSColor.black.cgColor)
      context.setLineWidth(strokeWidth)
      context.setLineCap(.round)
      context.setLineJoin(.round)
      context.addPath(outline())
      context.addPath(prompt())
      context.strokePath()
      return true
    }
    image.isTemplate = true
    return image
  }()
}
