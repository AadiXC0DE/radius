import AppKit
import QuartzCore

/// Host-owned paint only. Input controls are siblings, never animated descendants.
final class RadiusNativeOmniboxPanelPaintView: NSView {
  private let shadowView = RadiusNativeOmniboxShadowView(frame: .zero)
  private let cardLayer = CAShapeLayer()
  private var card: CGRect = .zero
  private var theme = RadiusNativeOmniboxPanelTheme(dark: false)
  private var contrast = false
  private var configured = false
  private var revealFence = RadiusNativeOmniboxRevealFence()

  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true; addSubview(shadowView); layer?.addSublayer(cardLayer)
    cardLayer.zPosition = 1
    setAccessibilityElement(false); setAccessibilityHidden(true)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override var isFlipped: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  func update(card: CGRect, theme: RadiusNativeOmniboxPanelTheme, increasedContrast: Bool) {
    guard !configured || self.card != card || self.theme != theme || contrast != increasedContrast else { return }
    configured = true; self.card = card; self.theme = theme; contrast = increasedContrast
    settle()
    CATransaction.begin(); CATransaction.setDisableActions(true)
    cardLayer.frame = bounds; cardLayer.contentsScale = window?.backingScaleFactor ?? 2
    cardLayer.path = RadiusNativeOmniboxPanelPath.rounded(card, radius: theme.cornerRadius)
    cardLayer.fillColor = theme.surface.chromeCGColor
    cardLayer.lineWidth = increasedContrast ? 1.5 : theme.commandPalette ? 1 : 0
    cardLayer.strokeColor = theme.primary.withAlpha(increasedContrast ? 0.8 : 0.22).chromeCGColor
    CATransaction.commit()
    shadowView.frame = bounds; shadowView.update(card: card, theme: theme)
  }

  func reveal(reducedMotion: Bool) {
    settle()
    guard configured, !reducedMotion, window != nil else { return }
    let token = revealFence.begin()
    shadowView.isHidden = true
    if theme.commandPalette {
      let fade = CABasicAnimation(keyPath: "opacity")
      fade.fromValue = 0; fade.toValue = 1; fade.duration = 0.075
      cardLayer.add(fade, forKey: "radius.omnibox.reveal")
      shadowView.isHidden = false
      return
    }
    let compact = CGRect(x: card.minX, y: card.minY+14, width: card.width, height: 31)
    let animation = CABasicAnimation(keyPath: "path")
    animation.fromValue = RadiusNativeOmniboxPanelPath.rounded(compact, radius: RadiusNativeOmniboxPanelTheme.compactRadius)
    animation.toValue = cardLayer.path
    animation.duration = RadiusNativeOmniboxPanelTheme.revealDuration
    animation.timingFunction = CAMediaTimingFunction(name: .easeOut)
    CATransaction.begin()
    CATransaction.setCompletionBlock { [weak self] in
      // Completion is queued after the committed animation, never inferred from
      // a timer. A replaced/dismissed presentation cannot publish its old shadow.
      Task { @MainActor [weak self] in
        guard let self, self.revealFence.complete(token) else { return }
        self.shadowView.isHidden = false
      }
    }
    cardLayer.add(animation, forKey: "radius.omnibox.reveal")
    CATransaction.commit()
  }

  func settle() {
    revealFence.cancel(); cardLayer.removeAnimation(forKey: "radius.omnibox.reveal")
    shadowView.isHidden = false
  }
  func reset() { settle(); configured = false }
  override func viewDidChangeBackingProperties() {
    super.viewDidChangeBackingProperties()
    cardLayer.contentsScale = window?.backingScaleFactor ?? 2
    shadowView.needsDisplay = true
  }
  override func viewWillMove(toWindow newWindow: NSWindow?) {
    if newWindow == nil { settle() }
    super.viewWillMove(toWindow: newWindow)
  }
}

private final class RadiusNativeOmniboxShadowView: NSView {
  private var card = CGRect.zero
  private var theme = RadiusNativeOmniboxPanelTheme(dark: false)
  private var path = NSBezierPath()
  override var isFlipped: Bool { true }
  override var isOpaque: Bool { false }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
  func update(card: CGRect, theme: RadiusNativeOmniboxPanelTheme) {
    guard self.card != card || self.theme != theme else { return }
    self.card = card; self.theme = theme
    path = NSBezierPath(roundedRect: card, xRadius: theme.cornerRadius,
      yRadius: theme.cornerRadius)
    needsDisplay = true
  }
  override func draw(_ dirtyRect: NSRect) {
    guard !card.isEmpty else { return }
    NSGraphicsContext.saveGraphicsState()
    defer { NSGraphicsContext.restoreGraphicsState() }
    let shadow = NSShadow()
    shadow.shadowOffset = RadiusNativeOmniboxPanelTheme.shadowOffset
    shadow.shadowBlurRadius = RadiusNativeOmniboxPanelTheme.shadowBlur
    shadow.shadowColor = theme.shadow.omniboxNSColor
    shadow.set(); theme.surface.omniboxNSColor.setFill(); path.fill()
  }
}

extension RadiusNativeRGBA {
  var omniboxNSColor: NSColor { NSColor(srgbRed: red, green: green, blue: blue, alpha: alpha) }
}
