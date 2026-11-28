import AppKit
import QuartzCore

/// AppKit owns both the page veil and the controls above ContentsView guests.
/// Pointer input stays on the veil until takeover; CDP input still reaches the page.
final class RadiusNativeAgentControlView: NSView {
  var onAction: ((Bool) -> Void)?
  var controlID: String?
  private let wash = RadiusNativeAgentWashView(frame: .zero)
  private let bar = RadiusNativeAgentControlBar(frame: .zero)
  private let icon = NSImageView(frame: .zero)
  private let statusLabel = NSTextField(labelWithString: "Agent is browsing")
  private let separator = NSBox(frame: .zero)
  private let takeControl = RadiusNativeAgentTakeControlButton(title: "Take over", target: nil, action: nil)
  private let stop = RadiusNativeAgentControlButton(title: "Stop", target: nil, action: nil)

  override var isFlipped: Bool { true }
  override var acceptsFirstResponder: Bool { true }

  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    setAccessibilityElement(false)
    addSubview(wash)
    bar.setAccessibilityElement(true)
    bar.setAccessibilityRole(.toolbar)
    bar.setAccessibilityLabel("Agent is controlling this page")
    bar.setAccessibilityIdentifier("radius.agent-control")
    addSubview(bar)
    icon.imageScaling = .scaleProportionallyUpOrDown
    icon.image = NSImage(systemSymbolName: "cursorarrow.rays", accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 24, weight: .regular))
    icon.contentTintColor = .secondaryLabelColor
    icon.setAccessibilityElement(false)
    statusLabel.lineBreakMode = .byTruncatingTail
    statusLabel.maximumNumberOfLines = 1
    statusLabel.isSelectable = false
    separator.boxType = .separator
    separator.setAccessibilityElement(false)
    for view in [icon, statusLabel, separator, takeControl, stop] { bar.controls.addSubview(view) }
    // Keep AppKit's text, pressed, and focus rendering intact. The borderless
    // secondary action supplies only its missing hover background.
    takeControl.bezelStyle = .texturedRounded
    takeControl.controlSize = .large
    takeControl.isBordered = false
    takeControl.font = .systemFont(ofSize: 13)
    stop.bezelStyle = .rounded
    stop.controlSize = .large
    if #available(macOS 26.0, *) {
      stop.bezelStyle = .glass
      // Match Screenshot's rounded glass metrics in a 36pt action.
      stop.controlSize = .extraLarge
      stop.font = .systemFont(ofSize: 13)
      stop.borderShape = .roundedRectangle
      stop.tintProminence = .primary
    }
    stop.bezelColor = .controlAccentColor
    takeControl.target = self; takeControl.action = #selector(takeOver)
    takeControl.toolTip = "Take control of this tab"
    takeControl.setAccessibilityHelp("Return this tab to your control without stopping the agent run")
    takeControl.setAccessibilityIdentifier("radius.agent-control.take-control")
    stop.target = self; stop.action = #selector(stopRun)
    stop.toolTip = "Stop agent run"
    stop.setAccessibilityLabel("Stop agent run")
    stop.setAccessibilityHelp("Stop the agent run controlling this tab")
    stop.setAccessibilityIdentifier("radius.agent-control.stop")
    updatePaint(dark: false)
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  func update(title: String, favicon: String?, dark: Bool = false) {
    bar.setAccessibilityLabel("Agent is controlling \(title.isEmpty ? "this page" : title)")
    updatePaint(dark: dark)
    needsLayout = true
  }

  private func updatePaint(dark: Bool) {
    appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    wash.dark = dark
  }

  override func layout() {
    super.layout()
    wash.frame = bounds
    let width = min(352, max(0, bounds.width - 24))
    // Measured against the system recording popup: 52pt glass, 8pt inset,
    // 36pt primary action, 24pt symbols, and 24pt separators.
    bar.frame = CGRect(x: (bounds.width - width) / 2, y: max(0, bounds.height - 68), width: width, height: 52)
    let inset = min(8, width / 4)
    let available = max(0, width - 2 * inset)
    let gap = min(8, available / 12)
    let stopWidth = min(72, (available - gap) / 2)
    let takeWidth = min(80, max(0, available - stopWidth - gap))
    stop.frame = CGRect(x: width - inset - stopWidth, y: 8, width: stopWidth, height: 36)
    takeControl.frame = CGRect(x: stop.frame.minX - gap - takeWidth, y: 8, width: takeWidth, height: 36)
    separator.frame = CGRect(x: takeControl.frame.minX - 12, y: 14, width: 1, height: 24)
    icon.frame = CGRect(x: inset + 6, y: 14, width: 24, height: 24)
    statusLabel.frame = CGRect(x: icon.frame.maxX + 12, y: 17,
      width: max(0, separator.frame.minX - icon.frame.maxX - 22), height: 18)
    // Preserve both text actions in narrow panes before the activity details.
    icon.isHidden = separator.frame.minX < icon.frame.maxX + 12
    statusLabel.isHidden = statusLabel.frame.width < statusLabel.intrinsicContentSize.width
    separator.isHidden = icon.isHidden
  }

  override func hitTest(_ point: NSPoint) -> NSView? {
    let local = convert(point, from: superview)
    guard !isHiddenOrHasHiddenAncestor, bounds.contains(local) else { return nil }
    return super.hitTest(point) ?? self
  }

  // Clicking the covered page must not activate links, scroll, or leave typing
  // focused in its old field. Do not steal focus from chat when the veil appears.
  override func mouseDown(with event: NSEvent) { window?.makeFirstResponder(self) }
  override func rightMouseDown(with event: NSEvent) {}
  override func otherMouseDown(with event: NSEvent) {}
  override func scrollWheel(with event: NSEvent) {}
  override func keyDown(with event: NSEvent) {
    if event.keyCode == 48 { window?.selectNextKeyView(self) }
  }

  func animateEntrance() {
    layoutSubtreeIfNeeded()
    wash.animateEntrance()
    guard !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else { return }
    let fade = CABasicAnimation(keyPath: "opacity")
    fade.fromValue = 0; fade.toValue = 1
    fade.duration = RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000
    layer?.add(fade, forKey: "agent-control-entrance")
  }

  @objc private func takeOver() { onAction?(false) }
  @objc private func stopRun() { onAction?(true) }

}

private final class RadiusNativeAgentControlBar: NSView {
  let controls = RadiusNativeAgentToolbarContent(frame: .zero)
  private let surface: NSView
  override var isFlipped: Bool { true }

  override init(frame: NSRect) {
    if RadiusNativeLowGraphics.enabled {
      let plain = NSView(frame: .zero)
      plain.wantsLayer = true
      plain.layer?.cornerRadius = 12
      plain.layer?.backgroundColor = NSColor.windowBackgroundColor.cgColor
      surface = plain
    } else if #available(macOS 26.0, *) {
      let glass = NSGlassEffectView(frame: .zero)
      glass.style = .regular
      glass.cornerRadius = 16
      #if compiler(>=6.4)
      if #available(macOS 27.0, *) { glass.effectIsInteractive = true }
      #endif
      surface = glass
    } else {
      let material = NSVisualEffectView(frame: .zero)
      material.material = .popover
      material.blendingMode = .withinWindow
      material.state = .active
      material.wantsLayer = true
      material.layer?.cornerRadius = 12
      material.layer?.masksToBounds = true
      surface = material
    }
    super.init(frame: frame)
    controls.setAccessibilityElement(false)
    surface.setAccessibilityElement(false)
    if #available(macOS 26.0, *), let glass = surface as? NSGlassEffectView {
      // Glass owns the material, edge highlight, shadow, and accessibility
      // adaptations. Content must use contentView to remain above the effect.
      glass.contentView = controls
    } else {
      surface.addSubview(controls)
    }
    addSubview(surface)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override func layout() {
    super.layout()
    surface.frame = bounds
    controls.frame = bounds
  }
}

private final class RadiusNativeAgentToolbarContent: NSView {
  override var isFlipped: Bool { true }
}

private final class RadiusNativeAgentControlButton: NSButton {
  override var acceptsFirstResponder: Bool { true }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

/// A background-only affordance: AppKit still owns the action and button cell.
final class RadiusNativeAgentTakeControlButton: NSButton {
  static let hoverAnimationKey = "radius.agent-control.hover"
  private var tracking: NSTrackingArea?
  private var hovered = false
  var interactionReducedMotion = false { didSet { updateHover(animated: false) } }
  override var acceptsFirstResponder: Bool { true }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

  override func updateTrackingAreas() {
    super.updateTrackingAreas()
    if let tracking { removeTrackingArea(tracking) }
    let rect = bounds.intersection(visibleRect)
    let next = NSTrackingArea(rect: rect,
      options: [.mouseEnteredAndExited, .activeAlways], owner: self, userInfo: nil)
    addTrackingArea(next); tracking = next
    hovered = window.map { rect.contains(convert($0.mouseLocationOutsideOfEventStream, from: nil)) } ?? false
    updateHover(animated: false)
  }
  override func mouseEntered(with event: NSEvent) { hovered = true; updateHover(animated: true) }
  override func mouseExited(with event: NSEvent) { hovered = false; updateHover(animated: true) }
  override var isEnabled: Bool { didSet { updateHover(animated: false) } }
  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    updateHover(animated: false)
  }
  override func viewWillMove(toWindow newWindow: NSWindow?) {
    hovered = false
    updateHover(animated: false)
    super.viewWillMove(toWindow: newWindow)
  }

  private func updateHover(animated: Bool) {
    wantsLayer = true
    guard let layer else { return }
    let dark = effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
    let color = RadiusNativeURLBarTheme(dark: dark).hover.chromeCGColor
    let target = hovered && isEnabled ? color : color.copy(alpha: 0)!
    let reducedMotion = interactionReducedMotion || NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    guard layer.backgroundColor != target else {
      if reducedMotion || !animated { layer.removeAnimation(forKey: Self.hoverAnimationKey) }
      return
    }
    let from: Any = (layer.presentation()?.backgroundColor as Any?)
      ?? (layer.animation(forKey: Self.hoverAnimationKey) as? CABasicAnimation)?.fromValue
      ?? layer.backgroundColor ?? color.copy(alpha: 0)!
    layer.removeAnimation(forKey: Self.hoverAnimationKey)
    CATransaction.begin(); CATransaction.setDisableActions(true)
    layer.cornerRadius = 6
    layer.backgroundColor = target
    CATransaction.commit()
    if animated, !reducedMotion, window != nil {
      let fade = CABasicAnimation(keyPath: "backgroundColor")
      fade.fromValue = from; fade.toValue = target
      fade.duration = RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000
      fade.timingFunction = CAMediaTimingFunction(name: .easeOut)
      layer.add(fade, forKey: Self.hoverAnimationKey)
    }
  }
}

private final class RadiusNativeAgentWashView: NSView {
  var dark = false { didSet { if oldValue != dark { needsDisplay = true } } }
  private let dots = RadiusNativeAgentDotFieldView(frame: .zero)
  private let blue = NSColor(srgbRed: 0.49, green: 0.69, blue: 0.94, alpha: 1)
  override var isFlipped: Bool { true }
  override var isOpaque: Bool { false }
  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    layerContentsRedrawPolicy = .onSetNeedsDisplay
    layer?.cornerRadius = 8
    layer?.masksToBounds = true
    addSubview(dots)
    setAccessibilityElement(false)
    setAccessibilityHidden(true)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
  override func setFrameSize(_ newSize: NSSize) {
    super.setFrameSize(newSize)
    dots.frame = bounds
    needsDisplay = true
  }

  func animateEntrance() { dots.animateEntrance() }

  override func draw(_ dirtyRect: NSRect) {
    guard let ctx = NSGraphicsContext.current?.cgContext, !bounds.isEmpty else { return }
    ctx.saveGState()
    let outline = CGPath(roundedRect: bounds.insetBy(dx: 1, dy: 1), cornerWidth: 8, cornerHeight: 8, transform: nil)
    ctx.addPath(outline); ctx.clip()
    // A barely tinted veil keeps the page legible; the blue corners carry
    // most of the visual indication that interaction belongs to the agent.
    ctx.setFillColor(blue.withAlphaComponent(dark ? 0.025 : 0.015).cgColor)
    ctx.fill(bounds)
    func bloom(_ x: CGFloat, _ y: CGFloat, secondary: Bool) {
      let opacity: CGFloat = secondary ? 0.10 : 0.20
      let colors = [blue.withAlphaComponent(opacity).cgColor, blue.withAlphaComponent(0).cgColor] as CFArray
      guard let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1]) else { return }
      ctx.saveGState(); ctx.translateBy(x: x, y: y)
      ctx.scaleBy(x: min(secondary ? 170 : 400, bounds.width * (secondary ? 0.23 : 0.48)),
        y: min(secondary ? 135 : 280, bounds.height * (secondary ? 0.20 : 0.37)))
      ctx.drawRadialGradient(gradient, startCenter: .zero, startRadius: 0, endCenter: .zero, endRadius: 1, options: [])
      ctx.restoreGState()
    }
    let w = bounds.width, h = bounds.height
    bloom(0, 0, secondary: true); bloom(w, 0, secondary: false)
    bloom(0, h, secondary: false); bloom(w, h, secondary: true)
    ctx.addPath(outline)
    ctx.setStrokeColor(blue.withAlphaComponent(0.24).cgColor)
    ctx.setLineWidth(1); ctx.strokePath()
    ctx.restoreGState()
  }
}
