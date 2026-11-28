import AppKit
import QuartzCore

/// Backing inside the window material, below Chromium's compositor. A sibling
/// placed between the host and RenderWidgetHostView layers still covers the
/// remote compositor, even when the guest's NSView reports a higher zPosition.
/// This surface must never live in the shell overlay or above the compositor.
/// It owns no WebContents, input, readiness, or tab state. It paints only the
/// canvas behind the validated native card geometry during first paint/close.
@MainActor
final class RadiusNativePaneBackingView: NSView {
  private var fills: [String: CAShapeLayer] = [:]
  private var current: RadiusNativeBrowserCardChromePlan?
  private var currentTerminalFrames: [CGRect] = []
  private var currentDark = false
  private var currentScale: CGFloat = 0
  override var isFlipped: Bool { true }
  override var allowsVibrancy: Bool { false }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
  override func accessibilityChildren() -> [Any]? { [] }

  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    setAccessibilityElement(false)
    setAccessibilityHidden(true)
    isHidden = true
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  func attach(to container: NSView) {
    if RadiusNativeLowGraphics.enabled {
      isHidden = true
      return
    }
    frame = container.bounds
    autoresizingMask = [.width, .height]
    if let material = container.subviews.compactMap({ $0 as? NSVisualEffectView }).first {
      frame = material.bounds
      material.addSubview(self)
    } else {
      // Non-vibrant windows have no material to paint above. Keep the backing
      // below ALL browser children, not just their NSView proxy layers.
      container.addSubview(self, positioned: .below, relativeTo: nil)
    }
  }

  func update(_ plan: RadiusNativeBrowserCardChromePlan?, terminalFrames: [CGRect], dark: Bool) {
    if RadiusNativeLowGraphics.enabled {
      current = plan
      isHidden = true
      return
    }
    let scale = window?.backingScaleFactor ?? 2
    guard current != plan || currentTerminalFrames != terminalFrames || currentDark != dark
      || currentScale != scale else { return }
    current = plan; currentTerminalFrames = terminalFrames; currentDark = dark; currentScale = scale
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    guard let plan else {
      for fill in fills.values { fill.removeFromSuperlayer() }
      fills.removeAll()
      isHidden = true
      return
    }
    isHidden = false
    let keys = Set(plan.cards.map(\.key))
    for key in fills.keys.filter({ !keys.contains($0) }) {
      fills.removeValue(forKey: key)?.removeFromSuperlayer()
    }
    for card in plan.cards {
      let fill = fills[card.key] ?? CAShapeLayer()
      if fills[card.key] == nil { fills[card.key] = fill; layer?.addSublayer(fill) }
      fill.frame = bounds
      fill.contentsScale = scale
      fill.path = RadiusNativeBrowserCardPath.rounded(card.frame, radius: card.radius)
      // A terminal's actual document canvas is white / neutral-950. Keep the
      // shell backing identical, including before its Wasm renderer is ready.
      let terminal = terminalFrames.contains { card.frame.contains($0) }
      fill.fillColor = terminal ? NSColor(srgbRed: dark ? 10.0/255 : 1,
        green: dark ? 10.0/255 : 1, blue: dark ? 10.0/255 : 1, alpha: 1).cgColor
        : card.fill.chromeCGColor
    }
  }
}
