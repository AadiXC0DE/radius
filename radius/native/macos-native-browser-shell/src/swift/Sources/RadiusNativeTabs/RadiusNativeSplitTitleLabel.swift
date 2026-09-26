import AppKit
import CoreText

/// A passive native title label with no NSTextFieldCell padding. Center the
/// font's cap height, not its ascender/descender box, so glyphs and the favicon
/// share an optical centerline and the baseline stays stable across titles.
final class RadiusNativeSplitTitleLabel: RadiusNativeTextField {
  override var isFlipped: Bool { true }

  override func draw(_ dirtyRect: NSRect) {
    guard !stringValue.isEmpty, !bounds.isEmpty,
      let font, let context = NSGraphicsContext.current?.cgContext else { return }
    let attributes: [NSAttributedString.Key: Any] = [
      NSAttributedString.Key(kCTFontAttributeName as String): font,
      NSAttributedString.Key(kCTForegroundColorAttributeName as String): (textColor ?? .labelColor).cgColor
    ]
    let line = CTLineCreateWithAttributedString(NSAttributedString(string: stringValue, attributes: attributes))
    let visibleLine: CTLine
    if CTLineGetTypographicBounds(line, nil, nil, nil) > bounds.width {
      let ellipsis = CTLineCreateWithAttributedString(NSAttributedString(string: "…", attributes: attributes))
      guard let truncated = CTLineCreateTruncatedLine(line, bounds.width, .end, ellipsis) else { return }
      visibleLine = truncated
    } else { visibleLine = line }

    context.saveGState()
    defer { context.restoreGState() }
    context.clip(to: bounds)
    let baseline = RadiusNativeTextRendering.alignedPoint(
      CGPoint(x: 0, y: (bounds.height + font.capHeight) / 2), in: self)
    context.translateBy(x: 0, y: bounds.height)
    context.scaleBy(x: 1, y: -1)
    context.textMatrix = .identity
    context.textPosition = CGPoint(x: baseline.x, y: bounds.height - baseline.y)
    CTLineDraw(visibleLine, context)
  }
}
