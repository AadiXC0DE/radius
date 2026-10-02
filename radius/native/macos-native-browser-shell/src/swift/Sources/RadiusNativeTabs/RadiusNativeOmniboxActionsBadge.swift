import AppKit

/// A passive mode indicator, not a button or an editable scope token. Keeping
/// the capsule separate from NSTextField gives the text real padding and avoids
/// the field cell's background/clipping affecting the rounded silhouette.
@MainActor
final class RadiusNativeOmniboxActionsBadge: NSView {
  static let height: CGFloat = 24
  // NSTextFieldCell adds four more points on each side of the glyphs.
  static let horizontalPadding: CGFloat = 6
  private let label = RadiusNativeTextField(labelWithString: "Actions")

  override var isFlipped: Bool { true }
  override var intrinsicContentSize: NSSize {
    // The field's intrinsic width can be rounded down or cached at its current
    // clipped width. The cell measures the complete title, including its insets.
    NSSize(width: ceil(label.cell?.cellSize.width ?? label.intrinsicContentSize.width)
      + Self.horizontalPadding * 2, height: Self.height)
  }

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    wantsLayer = true
    clipsToBounds = false
    layer?.masksToBounds = false
    layer?.cornerRadius = Self.height / 2
    label.font = .systemFont(ofSize: 13, weight: .semibold)
    label.alignment = .center
    label.lineBreakMode = .byTruncatingTail
    label.drawsBackground = false
    label.setAccessibilityElement(false)
    addSubview(label)
    setAccessibilityElement(true)
    setAccessibilityRole(.staticText)
    setAccessibilityLabel("Actions mode")
    setAccessibilityIdentifier("radius.omnibar.actions-badge")
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  func update(title: String, accent: RadiusNativeRGBA,
    accessibility: RadiusNativeOmniboxAccessibilityAppearance) {
    label.stringValue = title
    setAccessibilityLabel("\(title) mode")
    // The profile's accent is authoritative, including after a live reanchor.
    let fill = accent.withAlpha(1)
    func linear(_ channel: Double) -> Double {
      channel <= 0.04045 ? channel / 12.92 : pow((channel + 0.055) / 1.055, 2.4)
    }
    let luminance = 0.2126 * linear(fill.red) + 0.7152 * linear(fill.green) + 0.0722 * linear(fill.blue)
    // Preserve the reference's white label on colored themes; very pale themes
    // and Increase Contrast need a dark label instead of white-on-yellow/white.
    label.textColor = luminance > (accessibility.increasedContrast ? 0.179 : 0.55) ? .black : .white
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    layer?.backgroundColor = fill.chromeCGColor
    layer?.shadowColor = fill.chromeCGColor
    layer?.shadowOpacity = accessibility.reduceTransparency || accessibility.increasedContrast ? 0 : 0.20
    layer?.shadowRadius = 7
    layer?.shadowOffset = CGSize(width: 0, height: 2)
    CATransaction.commit()
    invalidateIntrinsicContentSize()
    needsLayout = true
  }

  override func layout() {
    super.layout()
    let height = min(bounds.height, ceil(label.intrinsicContentSize.height))
    label.frame = CGRect(x: Self.horizontalPadding, y: floor((bounds.height - height) / 2),
      width: max(0, bounds.width - Self.horizontalPadding * 2), height: height)
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    layer?.cornerRadius = bounds.height / 2
    layer?.shadowPath = CGPath(roundedRect: bounds, cornerWidth: bounds.height / 2,
      cornerHeight: bounds.height / 2, transform: nil)
    CATransaction.commit()
  }

  override func hitTest(_ point: NSPoint) -> NSView? { nil }
}
