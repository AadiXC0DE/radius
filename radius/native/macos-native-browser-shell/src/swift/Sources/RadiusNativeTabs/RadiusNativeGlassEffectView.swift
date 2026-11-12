import AppKit
import QuartzCore

/// Paint-only glass shared by shell chrome. Controls remain siblings, preserving
/// their colors, accessibility tree, and first-responder ownership.
@MainActor
final class RadiusNativeGlassEffectView: NSView {
  enum Placement: CaseIterable {
    case window, overlay, detachedPopover
  }

  let effectView: NSView
  let usesLiquidGlass: Bool
  private let solidView = NSView(frame: .zero)
  private var hasConfiguredRadius = false
  private(set) var cornerRadius: CGFloat = 0
  private(set) var usesOpaqueFallback = false
  var solidColor: NSColor = .windowBackgroundColor {
    didSet { updateSolidColor() }
  }

  // The explicit compatibility choice also lets tests exercise pre-Tahoe
  // materials on newer systems. Production always prefers Liquid Glass.
  init(frame: NSRect = .zero, placement: Placement, cornerRadius: CGFloat = 0,
    preferLiquidGlass: Bool = true) {
    if #available(macOS 26.0, *), preferLiquidGlass {
      let glass = NSGlassEffectView(frame: frame)
      glass.style = .regular
      // Only contentView has a documented position inside Apple's effect.
      // Never add arbitrary children directly to NSGlassEffectView.
      glass.contentView = NSView(frame: CGRect(origin: .zero, size: frame.size))
      effectView = glass
      usesLiquidGlass = true
    } else {
      let material = NSVisualEffectView(frame: frame)
      material.material = placement == .window ? .sidebar : .popover
      material.blendingMode = placement == .overlay ? .withinWindow : .behindWindow
      material.state = placement == .window ? .followsWindowActiveState : .active
      effectView = material
      usesLiquidGlass = false
    }
    super.init(frame: frame)
    wantsLayer = true
    effectView.frame = bounds
    effectView.autoresizingMask = [.width, .height]
    effectView.setAccessibilityHidden(true)
    solidView.wantsLayer = true
    solidView.frame = bounds
    solidView.autoresizingMask = [.width, .height]
    solidView.setAccessibilityHidden(true)
    addSubview(effectView)
    addSubview(solidView)
    setCornerRadius(cornerRadius)
    setAccessibilityHidden(true)
    NSWorkspace.shared.notificationCenter.addObserver(self,
      selector: #selector(refreshAccessibility),
      name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil)
    refreshAccessibility()
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  deinit { NSWorkspace.shared.notificationCenter.removeObserver(self) }
  override var isFlipped: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  func setCornerRadius(_ radius: CGFloat) {
    let radius = radius.isFinite ? max(0, radius) : 0
    guard !hasConfiguredRadius || cornerRadius != radius else { return }
    hasConfiguredRadius = true
    cornerRadius = radius
    solidView.layer?.cornerRadius = radius
    if #available(macOS 26.0, *), let glass = effectView as? NSGlassEffectView {
      glass.cornerRadius = radius
    } else if let material = effectView as? NSVisualEffectView {
      material.maskImage = radius > 0 ? Self.roundedMask(radius: radius) : nil
    }
  }

  func setTintColor(_ color: NSColor?) {
    if #available(macOS 26.0, *), let glass = effectView as? NSGlassEffectView {
      glass.tintColor = color
    }
  }

  /// Toolbar islands share one capsule geometry and theme. Their controls stay
  /// above the material as siblings, including at compact sidebar widths.
  func setControlFrame(_ frame: CGRect) {
    let frame = frame.isNull || frame.isInfinite ? .zero : frame
    self.frame = frame
    setCornerRadius(min(frame.width, frame.height) / 2)
  }

  func updateControlAppearance(dark: Bool) {
    appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    setTintColor(nil)
    // Keep toolbar chrome quieter than tab selection. Fade only the native
    // material; sibling icons and the opaque accessibility fallback stay crisp.
    effectView.alphaValue = 0.45
  }

  func applyEnvironment(reduceTransparency: Bool, increaseContrast: Bool) {
    usesOpaqueFallback = reduceTransparency || increaseContrast
    CATransaction.begin(); CATransaction.setDisableActions(true)
    effectView.isHidden = usesOpaqueFallback
    solidView.isHidden = !usesOpaqueFallback
    updateSolidColor()
    CATransaction.commit()
  }

  @objc private func refreshAccessibility() {
    applyEnvironment(
      reduceTransparency: NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency,
      increaseContrast: NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast)
  }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    updateSolidColor()
  }

  override func layout() {
    super.layout()
    effectView.frame = bounds
    solidView.frame = bounds
  }

  private func updateSolidColor() {
    effectiveAppearance.performAsCurrentDrawingAppearance {
      solidView.layer?.backgroundColor = solidColor.withAlphaComponent(1).cgColor
    }
  }

  static func roundedMask(radius: CGFloat) -> NSImage {
    let edge = radius * 2 + 1
    let image = NSImage(size: CGSize(width: edge, height: edge), flipped: false) { rect in
      NSColor.black.setFill()
      NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius).fill()
      return true
    }
    image.capInsets = NSEdgeInsets(top: radius, left: radius, bottom: radius, right: radius)
    image.resizingMode = .stretch
    return image
  }
}
