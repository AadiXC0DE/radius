import AppKit

/// Compact chrome only: committed split membership and focus remain engine-owned.
struct RadiusNativeSplitTitleHeaderGeometry: Equatable {
  let favicon: CGRect
  let title: CGRect
  let sideways: CGRect
  let down: CGRect
  let close: CGRect

  static func layout(in bounds: CGRect) -> Self {
    let size = min(28, max(0, bounds.height), max(0, bounds.width / 3))
    let gap = min(4, max(0, (bounds.width - size * 3) / 2))
    let y = bounds.midY - size / 2
    let close = CGRect(x: bounds.maxX - size, y: y, width: size, height: size)
    let down = close.offsetBy(dx: -size - gap, dy: 0)
    let sideways = CGRect(x: max(bounds.minX, down.minX - size - gap), y: y, width: size, height: size)
    let available = max(0, sideways.minX - bounds.minX - 8)
    let iconSize = min(18, available, max(0, bounds.height))
    let favicon = CGRect(x: bounds.minX, y: bounds.midY - iconSize / 2,
      width: iconSize, height: iconSize)
    let titleX = min(sideways.minX, favicon.maxX + 8)
    return .init(favicon: favicon,
      title: CGRect(x: titleX, y: bounds.midY - min(22, bounds.height) / 2,
        width: max(0, sideways.minX - 8 - titleX), height: min(22, bounds.height)),
      sideways: sideways, down: down, close: close)
  }
}

final class RadiusNativeSplitTitleHeader: NSView {
  enum Action: CaseIterable { case sideways, down, close }
  let favicon = RadiusNativeTabFaviconView()
  let titleLabel = RadiusNativeSplitTitleLabel(labelWithString: "")
  let sidewaysButton = RadiusNativeSidebarActionButton(frame: .zero)
  let downButton = RadiusNativeSidebarActionButton(frame: .zero)
  let closeButton = RadiusNativeSidebarActionButton(frame: .zero)
  var onAction: ((Action) -> Void)?
  var onFocus: (() -> Void)?
  var onBackgroundMouseDown: RadiusNativeSidebarWindowDrag.Handler?
  private var faviconData: String?
  private var faviconInitialized = false

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    wantsLayer = true
    titleLabel.font = .systemFont(ofSize: 14, weight: .semibold)
    titleLabel.lineBreakMode = .byTruncatingTail
    titleLabel.maximumNumberOfLines = 1
    titleLabel.isSelectable = false
    favicon.imageScaling = .scaleProportionallyUpOrDown
    favicon.setAccessibilityElement(false)
    for view in [favicon, titleLabel, sidewaysButton, downButton, closeButton] { addSubview(view) }
    for (button, name, image) in [
      (sidewaysButton, "Split Sideways", Self.sidewaysImage),
      (downButton, "Split Down", Self.downImage),
      (closeButton, "Close Split", Self.closeImage),
    ] {
      button.title = ""; button.image = image; button.imagePosition = .imageOnly
      button.imageScaling = .scaleNone; button.setButtonType(.momentaryChange)
      button.focusRingType = .exterior; button.target = self; button.action = #selector(activate(_:))
      button.toolTip = name; button.setAccessibilityLabel(name)
    }
    setAccessibilityRole(.group)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override var isFlipped: Bool { true }
  override var mouseDownCanMoveWindow: Bool { false }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func shouldDelayWindowOrdering(for event: NSEvent) -> Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? {
    let hit = super.hitTest(point)
    return hit === titleLabel || hit === favicon ? self : hit
  }
  override func mouseDown(with event: NSEvent) {
    guard window != nil, !isHiddenOrHasHiddenAncestor else { return }
    onFocus?()
    // Use the original press, not a later drag event. The shared native gate
    // rechecks the full hit tree so controls and covering overlays stay excluded.
    // AppKit owns motion and may consume mouseUp; retain no local gesture state.
    _ = onBackgroundMouseDown?(self, event)
  }

  func update(tab: RadiusNativeTab?, cellId: String, dark: Bool, splitEnabled: Bool, closeEnabled: Bool) {
    appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    let title = tab?.title.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    titleLabel.stringValue = title.isEmpty ? "Untitled" : title
    titleLabel.textColor = dark ? NSColor(srgbRed: 0.82, green: 0.82, blue: 0.82, alpha: 1)
      : NSColor(srgbRed: 0.24, green: 0.24, blue: 0.24, alpha: 1)
    titleLabel.toolTip = titleLabel.stringValue
    setAccessibilityIdentifier("radius.split-header.\(cellId)")
    setAccessibilityLabel(titleLabel.stringValue)
    let data = tab?.favicons.first
    if !faviconInitialized || faviconData != data {
      faviconInitialized = true; faviconData = data
      let image = data.flatMap(Self.decodeFavicon)
      favicon.image = image ?? NSImage(systemSymbolName: "globe", accessibilityDescription: nil)?
        .withSymbolConfiguration(.init(pointSize: 16, weight: .regular))
      favicon.contentTintColor = image == nil ? titleLabel.textColor : nil
    } else if favicon.image?.isTemplate == true { favicon.contentTintColor = titleLabel.textColor }
    favicon.setActivity(tab?.faviconStatus, dark: dark)
    for (action, button) in [(Action.sideways, sidewaysButton), (.down, downButton), (.close, closeButton)] {
      button.setAccessibilityIdentifier("radius.split-header.\(action).\(cellId)")
      button.isEnabled = action == .close ? closeEnabled : splitEnabled
      button.update(dark: dark, surface: .toolbar)
      button.contentTintColor = button.isEnabled ? titleLabel.textColor : .disabledControlTextColor
    }
    needsLayout = true
  }

  override func layout() {
    super.layout()
    let geometry = RadiusNativeSplitTitleHeaderGeometry.layout(in: bounds)
    favicon.frame = geometry.favicon; favicon.isHidden = geometry.favicon.isEmpty
    titleLabel.frame = geometry.title; titleLabel.isHidden = geometry.title.isEmpty
    sidewaysButton.frame = geometry.sideways; downButton.frame = geometry.down; closeButton.frame = geometry.close
  }
  @objc private func activate(_ sender: NSButton) {
    guard window != nil, !isHiddenOrHasHiddenAncestor, sender.isEnabled else { return }
    if sender === sidewaysButton { onAction?(.sideways) }
    else if sender === downButton { onAction?(.down) }
    else if sender === closeButton { onAction?(.close) }
  }
  @discardableResult func perform(_ action: Action) -> Bool {
    let button = action == .sideways ? sidewaysButton : action == .down ? downButton : closeButton
    guard window != nil, !isHiddenOrHasHiddenAncestor, button.isEnabled else { return false }
    button.performClick(nil)
    return true
  }

  private static func decodeFavicon(_ value: String) -> NSImage? {
    guard value.utf8.count <= 1_500_000, value.lowercased().hasPrefix("data:image/"),
      let comma = value.firstIndex(of: ",") else { return nil }
    let payload = String(value[value.index(after: comma)...])
    let data = value[..<comma].lowercased().contains(";base64")
      ? Data(base64Encoded: payload) : payload.removingPercentEncoding?.data(using: .utf8)
    return data.flatMap(NSImage.init(data:))
  }
  private static let sidewaysImage = image(glyph: .addressSplit)
  private static let downImage = image(glyph: .addressSplit, rotate: true)
  private static let closeImage = image(glyph: .groupClose)
  private static func image(glyph: RadiusNativeTabChromeGlyph, rotate: Bool = false) -> NSImage {
    let path = glyph.path()
    let image = NSImage(size: CGSize(width: 16, height: 16), flipped: true) { _ in
      guard let context = NSGraphicsContext.current?.cgContext else { return false }
      context.saveGState(); defer { context.restoreGState() }
      context.scaleBy(x: 16 / glyph.viewBox, y: 16 / glyph.viewBox)
      if rotate { context.translateBy(x: glyph.viewBox, y: 0); context.rotate(by: .pi / 2) }
      context.addPath(path); context.setStrokeColor(NSColor.black.cgColor)
      context.setLineWidth(1.75); context.setLineCap(.round); context.setLineJoin(.round); context.strokePath()
      return true
    }
    image.isTemplate = true
    return image
  }
}
