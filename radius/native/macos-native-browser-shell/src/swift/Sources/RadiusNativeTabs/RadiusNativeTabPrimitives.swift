import AppKit

/// A cell-free single-line label. NSTextFieldCell carries private horizontal
/// and vertical padding that makes frame math look correct while the glyphs
/// remain visibly off-center. This primitive paints directly into the exact
/// box supplied by RadiusTabChromeLayoutEngine.
@MainActor
class RadiusNativeTabLabel: RadiusNativeTextView {
  var stringValue = "" { didSet { needsDisplay = true } }
  var font = NSFont.systemFont(ofSize: CGFloat(RadiusNativeTabAppearance.radiusDefaults.tabTitleFontSize)) {
    didSet { needsDisplay = true }
  }
  var textColor = NSColor.labelColor { didSet { needsDisplay = true } }
  var lineBreakMode: NSLineBreakMode = .byClipping { didSet { needsDisplay = true } }
  var lineHeight: CGFloat = 18 { didSet { needsDisplay = true } }

  override var isFlipped: Bool { true }
  override var isOpaque: Bool { false }

  var titleParagraphStyle: NSParagraphStyle {
    let paragraph = NSMutableParagraphStyle()
    paragraph.alignment = .left
    paragraph.lineBreakMode = lineBreakMode
    paragraph.minimumLineHeight = lineHeight
    paragraph.maximumLineHeight = lineHeight
    return paragraph
  }

  override func draw(_ dirtyRect: NSRect) {
    guard !stringValue.isEmpty, !bounds.isEmpty else { return }
    let lineRect = CGRect(
      x: 0,
      y: floor((bounds.height - lineHeight) / 2),
      width: bounds.width,
      height: lineHeight
    )
    let value = NSAttributedString(
      string: stringValue,
      attributes: [
        .font: font,
        .foregroundColor: textColor,
        .paragraphStyle: titleParagraphStyle,
      ]
    )
    value.draw(
      with: lineRect,
      options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine],
      context: nil
    )
  }
}
