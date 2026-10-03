import AppKit
import QuartzCore

/// The production native omnibar uses a colored Google text capsule. Its return
/// symbol is the actual per-control native asset, not a replacement for a logo.
final class RadiusNativeOmniboxSubmitButton: NSButton {
  private let label = RadiusNativeTextField(labelWithString: "Google")
  private let returnIcon = NSImageView()
  private var paint: RadiusNativeOmniboxSubmitPaint?

  override init(frame: NSRect) {
    super.init(frame: frame)
    title = ""; isBordered = false; setButtonType(.momentaryChange)
    wantsLayer = true; focusRingType = .exterior
    // Matches the native reference's NSControl.mouseDown without a second
    // release action; keyboard and AX activation still use NSButton semantics.
    _ = sendAction(on: .leftMouseDown)
    label.font = .systemFont(ofSize: 14, weight: .bold)
    label.isEditable = false; label.isSelectable = false
    label.setAccessibilityElement(false); addSubview(label)
    let symbol = NSImage(systemSymbolName: "return", accessibilityDescription: nil)
      ?? NSImage(systemSymbolName: "arrow.turn.down.left", accessibilityDescription: nil)
    symbol?.size = CGSize(width: 12, height: 12)
    returnIcon.image = symbol; returnIcon.imageScaling = .scaleNone
    returnIcon.setAccessibilityElement(false); addSubview(returnIcon)
    setAccessibilityRole(.button); setAccessibilityLabel("Search or navigate")
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override var isFlipped: Bool { true }
  override var mouseDownCanMoveWindow: Bool { false }
  override func hitTest(_ point: NSPoint) -> NSView? {
    guard !isHidden, bounds.contains(convert(point, from: superview)) else { return nil }
    return self
  }
  override func layout() {
    super.layout()
    layer?.cornerRadius = bounds.height/2
    label.frame = CGRect(x: 17, y: 7, width: 50, height: 18)
    returnIcon.frame = CGRect(x: 70, y: 10, width: 12, height: 12)
  }
  // Custom visuals, with native button tracking/keyboard/AX ownership.
  override func draw(_ dirtyRect: NSRect) {}
  override func drawFocusRingMask() {
    NSBezierPath(roundedRect: bounds, xRadius: bounds.height/2, yRadius: bounds.height/2).fill()
  }
  override var focusRingMaskBounds: NSRect { bounds }
  func update(theme: RadiusNativeOmniboxPanelTheme, accent: RadiusNativeRGBA, enabled: Bool) {
    isEnabled = enabled
    let next = theme.submitPaint(accent: accent, enabled: enabled)
    guard paint != next else { return }; paint = next
    CATransaction.begin(); CATransaction.setDisableActions(true)
    layer?.backgroundColor = next.background.chromeCGColor
    label.textColor = next.label.omniboxNSColor
    returnIcon.contentTintColor = next.returnGlyph.omniboxNSColor
    CATransaction.commit()
  }
  func reveal(reducedMotion: Bool) {
    layer?.removeAnimation(forKey: "radius.omnibox.submit.reveal")
    guard !reducedMotion, window != nil else { return }
    let animation = CABasicAnimation(keyPath: "opacity")
    animation.fromValue = 0; animation.toValue = 1
    animation.duration = RadiusNativeOmniboxPanelTheme.revealDuration
    animation.timingFunction = CAMediaTimingFunction(name: .easeOut)
    layer?.add(animation, forKey: "radius.omnibox.submit.reveal")
  }
  func settle() { layer?.removeAnimation(forKey: "radius.omnibox.submit.reveal") }
}
