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
  private let titleLabel = NSTextField(labelWithString: "")
  private let statusLabel = NSTextField(labelWithString: "Agent is browsing")
  private let takeControl = RadiusNativeAgentControlButton(title: "Take control")
  private let stop = RadiusNativeAgentControlButton(title: "Stop")
  private var favicon: String?

  override var isFlipped: Bool { true }
  override var acceptsFirstResponder: Bool { true }

  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    setAccessibilityElement(false)
    addSubview(wash)
    bar.wantsLayer = true
    bar.layer?.cornerRadius = 24
    bar.layer?.borderWidth = 0.5
    bar.layer?.shadowColor = NSColor.black.cgColor
    bar.layer?.shadowOpacity = 0.20
    bar.layer?.shadowRadius = 10
    bar.layer?.shadowOffset = CGSize(width: 0, height: -2)
    bar.setAccessibilityElement(true)
    bar.setAccessibilityRole(.group)
    bar.setAccessibilityLabel("Agent is controlling this page")
    bar.setAccessibilityIdentifier("radius.agent-control")
    addSubview(bar)
    icon.imageScaling = .scaleProportionallyUpOrDown
    icon.setAccessibilityElement(false)
    titleLabel.font = .systemFont(ofSize: 12, weight: .medium)
    statusLabel.font = .systemFont(ofSize: 10.5)
    for label in [titleLabel, statusLabel] {
      label.lineBreakMode = .byTruncatingTail
      label.maximumNumberOfLines = 1
      label.isSelectable = false
    }
    for view in [icon, titleLabel, statusLabel, takeControl, stop] { bar.addSubview(view) }
    takeControl.target = self; takeControl.action = #selector(takeOver)
    takeControl.setAccessibilityIdentifier("radius.agent-control.take-control")
    stop.target = self; stop.action = #selector(stopRun)
    stop.setAccessibilityIdentifier("radius.agent-control.stop")
    updatePaint(dark: false)
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  func update(title: String, favicon: String?, dark: Bool = false) {
    titleLabel.stringValue = title.isEmpty ? "This page" : title
    titleLabel.toolTip = titleLabel.stringValue
    if self.favicon != favicon || icon.image == nil {
      self.favicon = favicon
      icon.image = Self.decodeIcon(favicon) ?? NSImage(systemSymbolName: "globe", accessibilityDescription: nil)
    }
    updatePaint(dark: dark)
    needsLayout = true
  }

  private func updatePaint(dark: Bool) {
    appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    bar.layer?.backgroundColor = NSColor(white: dark ? 0.22 : 0.91, alpha: 1).cgColor
    let foreground = RadiusNativeGroupHeaderPalette.primary(dark: dark)
    bar.layer?.borderColor = foreground.withAlpha(0.12).chromeCGColor
    icon.contentTintColor = NSColor(cgColor: foreground.chromeCGColor)
    titleLabel.textColor = NSColor(cgColor: foreground.chromeCGColor)
    statusLabel.textColor = NSColor(cgColor: RadiusNativeGroupHeaderPalette.muted(dark: dark).chromeCGColor)
    takeControl.update(dark: dark)
    stop.update(dark: dark)
    wash.dark = dark
  }

  override func layout() {
    super.layout()
    wash.frame = bounds
    let width = min(440, max(0, bounds.width - 24))
    bar.frame = CGRect(x: (bounds.width - width) / 2, y: max(0, bounds.height - 62), width: width, height: 48)
    // Keep both actions reachable in narrow split panes before allocating title space.
    let compact = width < 280
    let takeWidth = min(104, max(0, (width - 20) * 0.66))
    let stopWidth = min(54, max(0, width - takeWidth - 20))
    stop.frame = CGRect(x: width - 8 - stopWidth, y: 8, width: stopWidth, height: 32)
    takeControl.frame = CGRect(x: stop.frame.minX - 4 - takeWidth, y: 8, width: takeWidth, height: 32)
    icon.isHidden = compact; titleLabel.isHidden = compact; statusLabel.isHidden = compact
    icon.frame = CGRect(x: 14, y: 16, width: 16, height: 16)
    let labelWidth = max(0, takeControl.frame.minX - 50)
    titleLabel.frame = CGRect(x: 38, y: 8, width: labelWidth, height: 16)
    statusLabel.frame = CGRect(x: 38, y: 25, width: labelWidth, height: 14)
    bar.layer?.shadowPath = CGPath(roundedRect: bar.bounds, cornerWidth: 24, cornerHeight: 24, transform: nil)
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

  private static func decodeIcon(_ value: String?) -> NSImage? {
    guard let value, value.utf8.count <= 32_768,
      value.lowercased().hasPrefix("data:image/"), let comma = value.firstIndex(of: ","),
      value[..<comma].lowercased().contains(";base64"),
      let data = Data(base64Encoded: String(value[value.index(after: comma)...])) else { return nil }
    return NSImage(data: data)
  }
}

private final class RadiusNativeAgentControlBar: NSView {
  override var isFlipped: Bool { true }
}

private final class RadiusNativeAgentControlButton: NSButton {
  private var dark = false
  private var hovered = false
  private var tracking: NSTrackingArea?

  init(title: String) {
    super.init(frame: .zero)
    self.title = title
    isBordered = false
    wantsLayer = true
    layer?.cornerRadius = 16
    font = .systemFont(ofSize: 12, weight: .medium)
    setButtonType(.momentaryChange)
    (cell as? NSButtonCell)?.lineBreakMode = .byTruncatingTail
    updatePaint()
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override var acceptsFirstResponder: Bool { true }
  override var isHighlighted: Bool { didSet { updatePaint() } }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  func update(dark: Bool) { self.dark = dark; updatePaint() }
  override func updateTrackingAreas() {
    super.updateTrackingAreas()
    if let tracking { removeTrackingArea(tracking) }
    let area = NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self)
    addTrackingArea(area); tracking = area
  }
  override func mouseEntered(with event: NSEvent) { hovered = true; updatePaint() }
  override func mouseExited(with event: NSEvent) { hovered = false; updatePaint() }
  private func updatePaint() {
    let ink = RadiusNativeGroupHeaderPalette.primary(dark: dark)
    CATransaction.begin()
    CATransaction.setAnimationDuration(NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
      ? 0 : RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000)
    layer?.backgroundColor = ink.withAlpha(hovered || isHighlighted ? 0.16 : 0.08).chromeCGColor
    CATransaction.commit()
    attributedTitle = NSAttributedString(string: title, attributes: [
      .font: font ?? NSFont.systemFont(ofSize: 12, weight: .medium), .foregroundColor: NSColor(cgColor: ink.chromeCGColor) ?? NSColor.labelColor,
    ])
  }
}

private final class RadiusNativeAgentWashView: NSView {
  var dark = false { didSet { if oldValue != dark { needsDisplay = true } } }
  private let dots = CAShapeLayer()
  private var collapsedDots: CGPath?
  private var dotSize = NSSize.zero
  private let blue = NSColor(srgbRed: 0.49, green: 0.69, blue: 0.94, alpha: 1)
  override var isFlipped: Bool { true }
  override var isOpaque: Bool { false }
  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    layerContentsRedrawPolicy = .onSetNeedsDisplay
    layer?.cornerRadius = 8
    layer?.masksToBounds = true
    dots.fillColor = blue.withAlphaComponent(0.52).cgColor
    layer?.addSublayer(dots)
    setAccessibilityElement(false)
    setAccessibilityHidden(true)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
  override func setFrameSize(_ newSize: NSSize) {
    super.setFrameSize(newSize)
    updateDots()
    needsDisplay = true
  }

  private func updateDots() {
    guard dotSize != bounds.size else { return }
    dotSize = bounds.size
    let path = CGMutablePath(), collapsed = CGMutablePath()
    let w = bounds.width, h = bounds.height
    // One composited halftone layer, with radius (rather than opacity) tapering
    // smoothly to zero at the inner boundary of each corner's field.
    for (right, bottom, secondary) in [(false, false, true), (true, false, false),
      (false, true, false), (true, true, true)] {
      let reachX = min(secondary ? 110 : 210, w * (secondary ? 0.16 : 0.30))
      let reachY = min(secondary ? 85 : 180, h * (secondary ? 0.14 : 0.26))
      guard reachX > 0, reachY > 0 else { continue }
      for y in stride(from: CGFloat(7), to: reachY, by: 12) {
        for x in stride(from: CGFloat(7), to: reachX, by: 12) {
          let distance = sqrt(pow(x / reachX, 2) + pow(y / reachY, 2))
          let t = max(0, 1 - distance)
          let radius = 1.2 * t * t * (3 - 2 * t)
          let point = CGPoint(x: right ? w - x : x, y: bottom ? h - y : y)
          path.addEllipse(in: CGRect(x: point.x - radius, y: point.y - radius,
            width: radius * 2, height: radius * 2))
          // Matching path topology lets Core Animation grow every circle
          // about its own center without timers or one layer per dot.
          collapsed.addEllipse(in: CGRect(origin: point, size: .zero))
        }
      }
    }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    dots.removeAnimation(forKey: "agent-dots-entrance")
    dots.frame = bounds
    dots.path = path
    collapsedDots = collapsed
    CATransaction.commit()
  }

  func animateEntrance() {
    updateDots()
    guard !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion,
      let collapsedDots, let path = dots.path else { return }
    let growth = CABasicAnimation(keyPath: "path")
    growth.fromValue = collapsedDots
    growth.toValue = path
    growth.duration = RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000
    growth.timingFunction = CAMediaTimingFunction(name: .easeOut)
    dots.add(growth, forKey: "agent-dots-entrance")
  }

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
