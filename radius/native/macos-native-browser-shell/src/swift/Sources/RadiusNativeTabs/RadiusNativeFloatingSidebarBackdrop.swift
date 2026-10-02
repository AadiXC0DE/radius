import AppKit
import QuartzCore

/// Separate material and shadow for the transient sidebar. The normal sidebar
/// continues to share the window's glass; the overlay owns only its card.
@MainActor
final class RadiusNativeFloatingSidebarBackdrop: NSView {
  static let cornerRadius: CGFloat = 12
  static let windowInset: CGFloat = 6
  // Docked rows have this glass gap before the browser card. Carry it into
  // the floating card as trailing space, without changing content widths.
  static let trailingSpace: CGFloat = RadiusNativeBrowserGeometryEngine.outerInset
  private let material = RadiusNativeWindowBackdropView(frame: .zero,
    placement: .overlay, cornerRadius: RadiusNativeFloatingSidebarBackdrop.cornerRadius)
  private let border = CAShapeLayer()
  override var isFlipped: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    wantsLayer = true
    layer?.masksToBounds = false
    layer?.shadowColor = NSColor.black.cgColor
    layer?.shadowRadius = 12
    layer?.shadowOffset = CGSize(width: 3, height: 2)
    addSubview(material)
    border.fillColor = nil
    border.lineWidth = 0.5
    layer?.addSublayer(border)
    setAccessibilityHidden(true)
    setAccessibilityIdentifier("radius.native-shell.floating-sidebar-backdrop")
    isHidden = true
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  func update(theme: RadiusNativeWindowGlassTheme, dark: Bool) {
    material.updateTheme(theme, dark: dark)
    layer?.shadowOpacity = dark ? 0.35 : 0.22
    border.strokeColor = (dark ? NSColor.white.withAlphaComponent(0.16)
      : NSColor.black.withAlphaComponent(0.12)).cgColor
    layout()
  }

  override func layout() {
    super.layout()
    CATransaction.begin(); CATransaction.setDisableActions(true)
    material.frame = bounds
    let outline = CGPath(roundedRect: bounds, cornerWidth: Self.cornerRadius,
      cornerHeight: Self.cornerRadius, transform: nil)
    // This masks the tint/solid accessibility ground as well as the material.
    // Do not combine a rectangular tint mask with unrelated layer rounding.
    material.update(path: bounds.isEmpty ? CGMutablePath() : outline)
    border.frame = bounds
    border.contentsScale = window?.backingScaleFactor ?? 2
    let inset = border.lineWidth / 2
    border.path = CGPath(roundedRect: bounds.insetBy(dx: inset, dy: inset),
      cornerWidth: Self.cornerRadius - inset, cornerHeight: Self.cornerRadius - inset,
      transform: nil)
    layer?.shadowPath = outline
    CATransaction.commit()
  }

  override func viewDidChangeBackingProperties() {
    super.viewDidChangeBackingProperties()
    layout()
  }
}

/// Native tracking keeps hover reveal available even when the page owns the
/// first responder. This strip never takes a click or becomes an AX element.
@MainActor
final class RadiusNativeSidebarRevealEdge: NSView {
  var onHover: ((NSEvent) -> Void)?
  private var area: NSTrackingArea?
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
  override func updateTrackingAreas() {
    super.updateTrackingAreas()
    if let area { removeTrackingArea(area) }
    let next = NSTrackingArea(rect: bounds,
      options: [.mouseEnteredAndExited, .mouseMoved, .activeInKeyWindow, .inVisibleRect],
      owner: self, userInfo: nil)
    addTrackingArea(next); area = next
  }
  override func mouseEntered(with event: NSEvent) { onHover?(event) }
  override func mouseMoved(with event: NSEvent) { onHover?(event) }
}
