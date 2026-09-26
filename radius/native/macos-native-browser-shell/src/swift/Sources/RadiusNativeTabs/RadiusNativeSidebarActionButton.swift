import AppKit
import QuartzCore

/// Native Clear/section actions keep a stable hit target while providing the
/// same light/dark hover feedback as the surrounding Radius sidebar controls.
class RadiusNativeSidebarActionButton: NSButton {
  enum Surface { case plain, raised, tile, toolbar }
  private var tracking: NSTrackingArea?
  private var hovered = false
  private var pressed = false
  private var dark = false
  private var menuOpen = false
  private var surface: Surface = .plain
  var onFocusChanged: ((Bool) -> Void)?
  var leadingContentInset: CGFloat = 0 { didSet { needsDisplay = true } }

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    wantsLayer = true
    isBordered = false
    layer?.cornerRadius = 6
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  func update(dark: Bool, surface: Surface = .plain) {
    self.dark = dark; self.surface = surface
    if surface == .raised { clipsToBounds = false }
    refreshPaint()
  }
  override func layout() {
    super.layout()
    updateShadowPath()
  }
  override var isEnabled: Bool { didSet { refreshPaint() } }
  override var mouseDownCanMoveWindow: Bool { false }
  override var alignmentRectInsets: NSEdgeInsets {
    // NSButton's standard bezel adds invisible, symbol-dependent alignment
    // outsets even when isBordered is false. Our tile layer fills the frame.
    surface == .plain ? super.alignmentRectInsets : NSEdgeInsets()
  }
  override func highlight(_ flag: Bool) {
    super.highlight(flag); pressed = flag; refreshPaint()
  }
  func setMenuOpen(_ open: Bool) {
    menuOpen = open
    setAccessibilityValue(open ? "Menu open" : "Menu closed")
    refreshPaint()
  }

  override func becomeFirstResponder() -> Bool {
    let accepted = super.becomeFirstResponder()
    if accepted { onFocusChanged?(true) }
    return accepted
  }
  override func resignFirstResponder() -> Bool {
    let accepted = super.resignFirstResponder()
    if accepted { onFocusChanged?(false) }
    return accepted
  }

  override func updateTrackingAreas() {
    if let tracking { removeTrackingArea(tracking) }
    let next = NSTrackingArea(rect: .zero,
      options: [.mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect], owner: self, userInfo: nil)
    addTrackingArea(next); tracking = next
    super.updateTrackingAreas()
    hovered = window?.isKeyWindow == true &&
      (window.map { visibleRect.contains(convert($0.mouseLocationOutsideOfEventStream, from: nil)) } ?? false)
    refreshPaint()
  }
  override func mouseEntered(with event: NSEvent) { hovered = true; refreshPaint() }
  override func mouseExited(with event: NSEvent) { hovered = false; refreshPaint() }
  override func mouseDown(with event: NSEvent) {
    pressed = true; refreshPaint()
    defer { pressed = false; refreshPaint() }
    super.mouseDown(with: event)
  }
  override func viewWillMove(toWindow newWindow: NSWindow?) {
    hovered = false; pressed = false; refreshPaint()
    super.viewWillMove(toWindow: newWindow)
  }
  private func updateShadowPath() {
    guard let layer else { return }
    CATransaction.begin(); CATransaction.setDisableActions(true)
    layer.shadowPath = surface == .raised
      ? CGPath(roundedRect: bounds, cornerWidth: layer.cornerRadius, cornerHeight: layer.cornerRadius, transform: nil)
      : nil
    CATransaction.commit()
  }
  private func refreshPaint() {
    guard let layer else { return }
    let active = isEnabled && (hovered || pressed || menuOpen)
    let background: NSColor
    switch surface {
    case .plain:
      background = active
        ? NSColor.white.withAlphaComponent(dark ? (pressed ? 0.04 : 0.08) : (pressed ? 0.25 : 0.5)) : .clear
    case .raised:
      background = NSColor(calibratedWhite: dark
        ? (pressed ? 0.20 : active ? 0.35 : 0.29)
        : (pressed ? 0.88 : active ? 1 : 0.99), alpha: 1)
    case .tile:
      background = NSColor.labelColor.withAlphaComponent(active ? (pressed ? 0.16 : 0.12) : 0.06)
    case .toolbar:
      // A white hover wash disappears on page chrome. Use a neutral overlay
      // that darkens light headers and lightens dark headers instead.
      background = active
        ? (dark ? NSColor.white : NSColor.black).withAlphaComponent(
          dark ? (pressed ? 0.20 : 0.12) : (pressed ? 0.14 : 0.08)) : .clear
    }
    let previousBackground = layer.presentation()?.backgroundColor ?? layer.backgroundColor
    let backgroundChanged = layer.backgroundColor != background.cgColor
    CATransaction.begin(); CATransaction.setDisableActions(true)
    layer.backgroundColor = background.cgColor
    layer.borderWidth = surface == .raised ? 0.5 : 0
    layer.borderColor = NSColor.labelColor.withAlphaComponent(dark ? 0.3 : 0.25).cgColor
    layer.shadowColor = NSColor.black.cgColor
    // The layer-backed button's shadow uses screen-oriented Y: positive drops
    // below the tile. Keep this independent of NSStackView's layout direction.
    layer.shadowOffset = CGSize(width: 0, height: 1)
    layer.shadowRadius = 2.5
    layer.shadowOpacity = surface == .raised && isEnabled && !pressed ? (dark ? 0.26 : 0.16) : 0
    if surface == .raised { layer.masksToBounds = false }
    updateShadowPath()
    if surface == .raised || surface == .tile {
      contentTintColor = isEnabled ? .labelColor : .disabledControlTextColor
      alphaValue = isEnabled ? 1 : 0.45
    }
    CATransaction.commit()
    if surface == .toolbar, backgroundChanged {
      layer.removeAnimation(forKey: "toolbar-hover")
      if let previousBackground, isEnabled, window != nil,
        !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
        let animation = CABasicAnimation(keyPath: "backgroundColor")
        animation.fromValue = previousBackground
        animation.toValue = background.cgColor
        animation.duration = 0.075
        animation.timingFunction = CAMediaTimingFunction(name: .easeOut)
        layer.add(animation, forKey: "toolbar-hover")
      }
    }
  }
}

/// Opt-in drawing for the Clear control only. Overriding NSButton drawing on
/// the shared class changes AppKit's layer orientation, including tile shadows.
final class RadiusNativePaddedSidebarActionButton: RadiusNativeSidebarActionButton {
  override class var cellClass: AnyClass? {
    get { RadiusNativeClearButtonCell.self }
    set { }
  }

  override func draw(_ dirtyRect: NSRect) {
    guard leadingContentInset > 0 else { super.draw(dirtyRect); return }
    // Inset only the native cell's paint, not its button/hit/hover rectangle.
    let inset = min(leadingContentInset, bounds.width)
    cell?.draw(withFrame: CGRect(x: bounds.minX + inset, y: bounds.minY,
      width: bounds.width - inset, height: bounds.height), in: self)
  }
}

/// Optical arrow adjustment only: retain AppKit's title layout and hit target.
final class RadiusNativeClearButtonCell: NSButtonCell {
  var imageHorizontalOffset: CGFloat = 1

  override func drawImage(_ image: NSImage, withFrame frame: NSRect, in controlView: NSView) {
    super.drawImage(image, withFrame: frame.offsetBy(dx: imageHorizontalOffset, dy: 0), in: controlView)
  }
}
