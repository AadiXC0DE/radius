import AppKit

/// A passive mode indicator, not a button or an editable scope token. Keeping
/// the capsule separate from NSTextField gives the text real padding and avoids
/// the field cell's background/clipping affecting the rounded silhouette.
@MainActor
final class RadiusNativeOmniboxActionsBadge: NSView {
  static let height: CGFloat = 24
  // NSTextFieldCell adds four more points on each side of the glyphs.
  static let horizontalPadding: CGFloat = 6
  private let iconView = NSImageView()
  private static let iconSize: CGFloat = 16
  private var iconSpace: CGFloat { iconView.image == nil ? 0 : Self.iconSize + 3 }
  private let label = RadiusNativeTextField(labelWithString: "Actions")

  override var isFlipped: Bool { true }
  override var intrinsicContentSize: NSSize {
    // The field's intrinsic width can be rounded down or cached at its current
    // clipped width. The cell measures the complete title, including its insets.
    NSSize(width: ceil(label.cell?.cellSize.width ?? label.intrinsicContentSize.width)
      + Self.horizontalPadding * 2 + iconSpace, height: Self.height)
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
    iconView.imageScaling = .scaleProportionallyUpOrDown
    iconView.wantsLayer = true
    iconView.layer?.backgroundColor = NSColor.white.cgColor
    iconView.layer?.cornerRadius = 4
    iconView.layer?.masksToBounds = true
    iconView.contentTintColor = .darkGray
    iconView.setAccessibilityElement(false)
    addSubview(iconView)
    addSubview(label)
    setAccessibilityElement(true)
    setAccessibilityRole(.staticText)
    setAccessibilityLabel("Actions mode")
    setAccessibilityIdentifier("radius.omnibar.actions-badge")
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  func update(title: String, icon: NSImage? = nil, accent: RadiusNativeRGBA,
    accessibility: RadiusNativeOmniboxAccessibilityAppearance) {
    iconView.image = icon
    iconView.contentTintColor = icon?.isTemplate == true ? .darkGray : nil
    iconView.isHidden = icon == nil
    label.stringValue = title
    setAccessibilityLabel("\(title) mode")
    let fill = RadiusNativeActionColor.resolve(accent,
      increasedContrast: accessibility.increasedContrast)
    label.textColor = .white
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
    iconView.frame = CGRect(x: Self.horizontalPadding, y: (bounds.height - Self.iconSize) / 2, width: Self.iconSize, height: Self.iconSize)
    label.frame = CGRect(x: Self.horizontalPadding + iconSpace, y: floor((bounds.height - height) / 2),
      width: max(0, bounds.width - Self.horizontalPadding * 2 - iconSpace), height: height)
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    layer?.cornerRadius = bounds.height / 2
    layer?.shadowPath = CGPath(roundedRect: bounds, cornerWidth: bounds.height / 2,
      cornerHeight: bounds.height / 2, transform: nil)
    CATransaction.commit()
  }

  override func hitTest(_ point: NSPoint) -> NSView? { nil }
}
