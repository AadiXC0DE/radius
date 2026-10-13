import AppKit
import QuartzCore

/// Native tracking/keyboard/AX behavior with passive, cached Radius glyph paint.
/// Hover never changes the button's bounds, menu anchor or hit target.
final class RadiusNativeHeaderButton: NSButton {
  let kind: RadiusNativeHeaderButtonKind
  private let glyphPath: CGPath
  private let glyphLayer = CAShapeLayer()
  private var area: NSTrackingArea?
  private var interaction = RadiusNativeHeaderButtonInteraction()
  private var menuLifetime = RadiusNativeHeaderMenuLifetime()
  private var paint: RadiusNativeHeaderButtonPaint?
  private var dark = false

  init(kind: RadiusNativeHeaderButtonKind) {
    self.kind = kind; glyphPath = kind.glyph.path()
    super.init(frame: .zero)
    title = ""; isBordered = false; setButtonType(.momentaryChange)
    wantsLayer = true; focusRingType = kind == .profile ? .none : .exterior
    layer?.cornerRadius = RadiusNativeHeaderButtonKind.cornerRadius
    layer?.cornerCurve = kind.continuousCorners ? .continuous : .circular
    glyphLayer.lineCap = .round; glyphLayer.lineJoin = .round
    glyphLayer.fillColor = nil
    layer?.addSublayer(glyphLayer)
    setAccessibilityRole(.button)
    refreshPaint(animated: false)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override var isFlipped: Bool { true }
  override var mouseDownCanMoveWindow: Bool { false }
  // NSButton owns activation, not drawing a second system glyph/bezel.
  override func draw(_ dirtyRect: NSRect) {}
  override func drawFocusRingMask() {
    NSBezierPath(roundedRect: bounds, xRadius: 10, yRadius: 10).fill()
  }
  override var focusRingMaskBounds: NSRect { bounds }

  func update(dark: Bool) {
    guard self.dark != dark else { return }
    self.dark = dark; refreshPaint(animated: false)
  }
  override var isEnabled: Bool {
    didSet { refreshPointer(); window?.invalidateCursorRects(for: self) }
  }
  override func layout() {
    super.layout()
    let frame = kind.glyphFrame(in: bounds)
    var transform = CGAffineTransform(translationX: frame.minX, y: frame.minY)
      .scaledBy(x: frame.width/kind.glyph.viewBox, y: frame.height/kind.glyph.viewBox)
    CATransaction.begin(); CATransaction.setDisableActions(true)
    glyphLayer.frame = bounds; glyphLayer.contentsScale = window?.backingScaleFactor ?? 2
    glyphLayer.path = glyphPath.copy(using: &transform)
    glyphLayer.lineWidth = kind.strokeWidth*frame.width/kind.glyph.viewBox
    CATransaction.commit()
  }
  override func viewDidChangeBackingProperties() {
    super.viewDidChangeBackingProperties(); needsLayout = true
  }
  override func updateTrackingAreas() {
    if let area { removeTrackingArea(area) }
    let next = NSTrackingArea(rect: .zero,
      options: [.mouseEnteredAndExited, .mouseMoved, .activeInKeyWindow, .inVisibleRect, .enabledDuringMouseDrag],
      owner: self, userInfo: nil)
    addTrackingArea(next); area = next; super.updateTrackingAreas(); refreshPointer()
  }
  override func resetCursorRects() {
    super.resetCursorRects()
    if isEnabled && !isHiddenOrHasHiddenAncestor { addCursorRect(visibleRect, cursor: .pointingHand) }
  }
  override func mouseEntered(with event: NSEvent) { refreshPointer(animated: true, point: event.locationInWindow) }
  override func mouseMoved(with event: NSEvent) { refreshPointer(animated: true, point: event.locationInWindow) }
  override func mouseExited(with event: NSEvent) {
    interaction.hovered = false; refreshPaint(animated: true)
  }
  override func highlight(_ flag: Bool) {
    super.highlight(flag); interaction.pressed = flag; refreshPaint(animated: true)
  }
  override func mouseDown(with event: NSEvent) {
    interaction.keyboardFocused = false
    defer { interaction.pressed = false; refreshPointer() }
    super.mouseDown(with: event)
  }
  override func sendAction(_ action: Selector?, to target: Any?) -> Bool {
    guard isEnabled, !isHiddenOrHasHiddenAncestor, window != nil, !menuLifetime.isOpen else { return false }
    return super.sendAction(action, to: target)
  }
  override func becomeFirstResponder() -> Bool {
    let accepted = super.becomeFirstResponder()
    if accepted {
      interaction.keyboardFocused = NSApp.currentEvent?.type != .leftMouseDown
      refreshPaint(animated: false)
    }
    return accepted
  }
  override func resignFirstResponder() -> Bool {
    let accepted = super.resignFirstResponder()
    if accepted { interaction.keyboardFocused = false; refreshPaint(animated: false) }
    return accepted
  }
  override func viewWillMove(toWindow newWindow: NSWindow?) {
    NotificationCenter.default.removeObserver(self)
    menuLifetime.invalidate(); interaction = .init(); settleAnimations()
    super.viewWillMove(toWindow: newWindow)
    refreshPaint(animated: false)
  }
  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    if let window {
      for name in [NSWindow.didBecomeKeyNotification, NSWindow.didResignKeyNotification] {
        NotificationCenter.default.addObserver(self, selector: #selector(windowActivityChanged), name: name, object: window)
      }
      for name in [NSApplication.didBecomeActiveNotification, NSApplication.didResignActiveNotification] {
        NotificationCenter.default.addObserver(self, selector: #selector(windowActivityChanged), name: name, object: NSApp)
      }
    }
    refreshPointer(); needsLayout = true
  }
  override func viewDidHide() {
    super.viewDidHide(); menuLifetime.invalidate(); interaction = .init(); refreshPaint(animated: false)
  }
  override func viewDidUnhide() { super.viewDidUnhide(); refreshPointer() }
  @objc private func windowActivityChanged(_ notification: Notification) {
    if window?.isKeyWindow != true || !NSApp.isActive { interaction.pressed = false }
    refreshPointer()
  }
  @discardableResult func beginMenu() -> UInt64 {
    let token = menuLifetime.begin(); refreshPaint(animated: true); return token
  }
  func endMenu(_ token: UInt64) {
    guard menuLifetime.finish(token) else { return }
    // Tracking can be suspended while NSMenu owns the event loop. Re-sample
    // the actual pointer after dismissal, including a stationary first hover.
    refreshPointer(animated: true)
  }
  private func refreshPointer(animated: Bool = false, point: CGPoint? = nil) {
    interaction.hovered = isEnabled && !isHiddenOrHasHiddenAncestor && window?.isKeyWindow == true && NSApp.isActive &&
      (window.map { visibleRect.contains(convert(point ?? $0.mouseLocationOutsideOfEventStream, from: nil)) } ?? false)
    refreshPaint(animated: animated)
  }
  private func settleAnimations() {
    layer?.removeAnimation(forKey: "radius.header.background")
    glyphLayer.removeAnimation(forKey: "radius.header.foreground")
  }
  private func refreshPaint(animated: Bool) {
    interaction.enabled = isEnabled
    interaction.visible = window != nil && !isHiddenOrHasHiddenAncestor
    interaction.windowActive = window?.isKeyWindow == true && NSApp.isActive
    interaction.menuOpen = menuLifetime.isOpen
    let next = RadiusNativeHeaderButtonPaint.resolve(kind: kind, dark: dark, interaction: interaction)
    setAccessibilityValue(menuLifetime.isOpen ? "Menu open" : "Menu closed")
    guard let layer else { return }
    // Geometry/window/theme reconciliation settles an interrupted transition,
    // even if its destination color has not changed.
    if !animated { settleAnimations() }
    guard next != paint else { return }
    let background = layer.presentation()?.backgroundColor ?? layer.backgroundColor
    let foreground = glyphLayer.presentation()?.strokeColor ?? glyphLayer.strokeColor
    paint = next
    CATransaction.begin(); CATransaction.setDisableActions(true)
    layer.backgroundColor = next.background.chromeCGColor
    glyphLayer.strokeColor = next.foreground.chromeCGColor
    CATransaction.commit()
    settleAnimations()
    guard animated, interaction.visible, interaction.windowActive,
      !inLiveResize, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else { return }
    // CSS ease, not ease-in-out. Production transitions both bg and foreground.
    for (target, key, from, to) in [
      (layer, "backgroundColor", background, next.background.chromeCGColor),
      (glyphLayer, "strokeColor", foreground, next.foreground.chromeCGColor)
    ] {
      let animation = CABasicAnimation(keyPath: key)
      animation.fromValue = from; animation.toValue = to
      animation.duration = RadiusNativeHeaderButtonKind.transitionDuration
      animation.timingFunction = CAMediaTimingFunction(controlPoints: 0.25, 0.1, 0.25, 1)
      target.add(animation, forKey: key == "backgroundColor" ? "radius.header.background" : "radius.header.foreground")
    }
  }
}
