import AppKit
import QuartzCore

/// Foreground accent and background material are independent design tokens.
/// Never use sampled screenshot colors as an opaque replacement for vibrancy.
struct RadiusNativeWindowGlassTheme: Equatable {
  let accentColor: RadiusNativeRGBA
  let glassTintColor: RadiusNativeRGBA
  let glassTintOpacity: Double

  init(accentColor: RadiusNativeRGBA, glassTintOpacity: Double = 0.12) {
    self.accentColor = accentColor
    func unit(_ value: Double) -> Double { value.isFinite ? min(1, max(0, value)) : 0 }
    let r = unit(accentColor.red), g = unit(accentColor.green), b = unit(accentColor.blue)
    let neutral = 0.2126*r + 0.7152*g + 0.0722*b
    // Keep a recognizable hint of the profile hue without increasing opacity
    // or changing the independent accent used by foreground controls.
    let saturation = 0.65
    glassTintColor = .init(red: neutral + (r-neutral)*saturation,
      green: neutral + (g-neutral)*saturation, blue: neutral + (b-neutral)*saturation)
    self.glassTintOpacity = min(0.18, unit(glassTintOpacity)) * unit(accentColor.alpha)
  }

  func paint(dark: Bool, active: Bool, reduceTransparency: Bool,
    increaseContrast: Bool) -> RadiusNativeWindowGlassPaint {
    let strength = glassTintOpacity * (dark ? 0.8 : 1) * (active ? 1 : 0.65)
      * (increaseContrast ? 0.5 : 1)
    return .init(tintStops: [glassTintColor.withAlpha(strength), glassTintColor.withAlpha(strength*0.5)],
      solidGround: reduceTransparency ? (dark ? .rgb255(30, 30, 32) : .rgb255(246, 246, 248)) : nil)
  }
}

struct RadiusNativeWindowGlassPaint: Equatable {
  let tintStops: [RadiusNativeRGBA]
  let solidGround: RadiusNativeRGBA?
}

enum RadiusNativeWindowBackdropGeometry {
  static func hasEmptyCanvas(_ state: RadiusNativeBrowserShellState) -> Bool {
    // A hidden/loading/unattached page is not an empty canvas. Fail closed
    // while any committed target or layout still owns the browser rectangle.
    state.tabs.isEmpty && state.activeTabId == nil && !state.singlePaneLayout.enabled
      && state.singlePaneLayout.targetWebContentsId == nil && state.splitLayout.slots.isEmpty
      && state.splitPaneToolbars.isEmpty && !state.contentFullscreen && !state.browserContentHidden
  }

  static func path(bounds: CGRect, card: CGRect?,
    splitPanes: [CGRect] = [],
    sidebarOverlay: CGRect? = nil, hidden: Bool = false, emptyCanvas: Bool = false,
    cardRadius: CGFloat = RadiusNativePageCorners.radius) -> CGPath {
    guard !hidden, !bounds.isEmpty, RadiusNativeBrowserCardChromePlan.valid(bounds),
      cardRadius.isFinite, cardRadius >= 0,
      ([card, sidebarOverlay].compactMap({ $0 }) + splitPanes)
        .allSatisfy(RadiusNativeBrowserCardChromePlan.valid)
    else { return CGMutablePath() }
    var path: CGPath = CGPath(rect: bounds, transform: nil)
    // A validated split presentation excludes only its individual cards, not
    // the enclosing browser frame. The gutters share the sidebar's glass.
    let cards = splitPanes.isEmpty ? [card].compactMap { $0 } : splitPanes
    for card in cards where !emptyCanvas && !card.isEmpty {
      // The guest and card already have rounded corners. A rectangular hole
      // here exposed a second, square-backed material through their cutouts.
      // Protect both fractional AppKit and integer-DIP native page extents.
      let hosted = CGRect(x: card.minX.rounded(), y: card.minY.rounded(),
        width: max(0, card.maxX.rounded() - card.minX.rounded()),
        height: max(0, card.maxY.rounded() - card.minY.rounded()))
      path = path.subtracting(RadiusNativeBrowserCardPath.rounded(card, radius: cardRadius))
      if hosted != card {
        path = path.subtracting(RadiusNativeBrowserCardPath.rounded(hosted, radius: cardRadius))
      }
    }

    if let sidebarOverlay, RadiusNativeBrowserCardChromePlan.valid(sidebarOverlay) {
      let clipped = sidebarOverlay.intersection(bounds)
      if !clipped.isNull && !clipped.isEmpty {
        path = path.union(CGPath(rect: clipped, transform: nil))
      }
    }
    return path
  }
}

private final class RadiusNativeWindowTintView: NSView {
  let gradient = CAGradientLayer()
  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    wantsLayer = true; layer = gradient
    gradient.startPoint = .init(x: 0.5, y: 1)
    gradient.endPoint = .init(x: 0.5, y: 0)
    gradient.locations = [0, 1]
    setAccessibilityHidden(true)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override var allowsVibrancy: Bool { false }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

/// One native material and one low-alpha tint in window coordinates. Empty
/// canvas shares this ground; page/card and chat pixels remain protected.
@MainActor
final class RadiusNativeWindowBackdropView: NSView {
  let glassView: RadiusNativeGlassEffectView
  private let requiresOpaqueBackground: Bool
  private let exclusionMask = CAShapeLayer()
  private(set) var sidebarCoverage: CGRect?

  /// Keep the existing window material behind a departing docked sidebar.
  /// Extend the same mask over the resized page without replacing the material.
  /// Keep coverage in the same mask path used by the resting window glass.
  func setSidebarCoverage(_ rect: CGRect?) {
    guard sidebarCoverage != rect else { return }
    sidebarCoverage = rect
    CATransaction.begin(); CATransaction.setDisableActions(true)
    if let paintedPath { exclusionMask.path = presentationPath(paintedPath) }
    CATransaction.commit()
  }
  private func presentationPath(_ path: CGPath) -> CGPath {
    guard let sidebarCoverage else { return path }
    return path.union(CGPath(rect: sidebarCoverage, transform: nil))
  }
  private let tintView = RadiusNativeWindowTintView(frame: .zero)
  private let spaceLookView = RadiusNativeSpaceLookView(frame: .zero)
  let spacePresentationView = RadiusNativeSpaceBackdropPresentationView(frame: .zero)
  var onSpaceAppearanceChanged: (() -> Void)?
  var spaceAppearance: RadiusNativeSpaceBackdropAppearance {
    .init(theme: theme, look: spaceLookView.look, dark: spaceLookView.look == nil ? dark : spaceLookView.dark)
  }

  func colorForContrast(at point: CGPoint) -> NSColor {
    func color(_ appearance: RadiusNativeSpaceBackdropAppearance) -> NSColor {
      RadiusNativeSpaceDotColor.background(appearance, at: point, size: bounds.size,
        active: window?.isKeyWindow == true || window?.isMainWindow == true,
        reduceTransparency: spaceLookView.reduceTransparency, increaseContrast: spaceLookView.increaseContrast)
    }
    // Match the live appearance until both swipe endpoints are actually painted.
    let samples = spacePresentationView.isReady ? spacePresentationView.samples : []
    guard let first = samples.first else { return color(spaceAppearance) }
    var result = color(first.appearance), weight = first.weight
    for sample in samples.dropFirst() where sample.weight > 0 {
      weight += sample.weight
      result = RadiusNativeSpaceDotColor.mix(result, color(sample.appearance), fraction: sample.weight / weight)
    }
    return result
  }

  func setSpacePresentation(_ samples: [RadiusNativeSpaceBackdropSample]?) {
    let next = samples ?? []
    guard spacePresentationView.samples != next else { return }
    CATransaction.begin(); CATransaction.setDisableActions(true)
    let wasPresenting = !spacePresentationView.samples.isEmpty
    spacePresentationView.samples = next
    if wasPresenting != !next.isEmpty { refreshEnvironment() }
    CATransaction.commit()
  }
  private var paintedPath: CGPath?
  private var theme = RadiusNativeWindowGlassTheme(accentColor: .clear)
  private var dark = false
  private var currentPaint: RadiusNativeWindowGlassPaint?
  private var spaceTintFrom: [CGColor]?
  var presentedTintColors: [CGColor] {
    (tintView.gradient.presentation()?.colors as? [CGColor])
      ?? (tintView.gradient.colors as? [CGColor]) ?? []
  }

  /// Keep the real glass/material mounted. Only its low-alpha color wash
  /// interpolates, on the same transaction/curve as the live page position.
  func prepareSpaceTint(from colors: [CGColor]) {
    guard colors.count == 2 else { return }
    spaceTintFrom = colors
    CATransaction.begin(); CATransaction.setDisableActions(true)
    tintView.gradient.removeAnimation(forKey: "space-tint")
    tintView.gradient.colors = colors
    CATransaction.commit()
  }

  func updateSpaceTint(progress: CGFloat) {
    guard let from = spaceTintFrom, let currentPaint else { return }
    let target = currentPaint.tintStops.map(\.chromeCGColor)
    let p = min(1, max(0, progress))
    let colors = zip(from, target).map { source, destination -> CGColor in
      let a = NSColor(cgColor: source)?.usingColorSpace(.extendedSRGB)
      let b = NSColor(cgColor: destination)?.usingColorSpace(.extendedSRGB)
      guard let a, let b else { return destination }
      return NSColor(srgbRed: a.redComponent + (b.redComponent - a.redComponent) * p,
        green: a.greenComponent + (b.greenComponent - a.greenComponent) * p,
        blue: a.blueComponent + (b.blueComponent - a.blueComponent) * p,
        alpha: a.alphaComponent + (b.alphaComponent - a.alphaComponent) * p).cgColor
    }
    CATransaction.begin(); CATransaction.setDisableActions(true)
    tintView.gradient.colors = p == 0 ? from : p == 1 ? target : colors
    CATransaction.commit()
  }

  func finishSpaceTint() {
    spaceTintFrom = nil
    CATransaction.begin(); CATransaction.setDisableActions(true)
    tintView.gradient.removeAnimation(forKey: "space-tint")
    tintView.gradient.colors = currentPaint?.tintStops.map(\.chromeCGColor)
    CATransaction.commit()
  }
  override var isFlipped: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  init(frame frameRect: NSRect, placement: RadiusNativeGlassEffectView.Placement = .window,
    cornerRadius: CGFloat = 0, opaque: Bool = false) {
    requiresOpaqueBackground = opaque
    // Window ground must sample behind the window. NSGlassEffectView samples
    // resized page layers inside it, causing a color/opacity jump on Cmd+S.
    // Keep Liquid Glass for the small overlay/control surfaces.
    glassView = RadiusNativeGlassEffectView(placement: placement, cornerRadius: cornerRadius,
      preferLiquidGlass: placement != .window)
    super.init(frame: frameRect)
    wantsLayer = true
    if !RadiusNativeLowGraphics.enabled {
      exclusionMask.fillColor = NSColor.black.cgColor
      layer?.mask = exclusionMask
    }
    glassView.frame = bounds
    glassView.autoresizingMask = [.width, .height]
    tintView.autoresizingMask = [.width, .height]
    addSubview(glassView)
    addSubview(tintView)
    spaceLookView.autoresizingMask = [.width, .height]
    spaceLookView.setAccessibilityHidden(true)
    addSubview(spaceLookView, positioned: .below, relativeTo: tintView)
    spacePresentationView.autoresizingMask = [.width, .height]
    spacePresentationView.isHidden = true
    spacePresentationView.onReadinessChanged = { [weak self] in self?.refreshEnvironment() }
    addSubview(spacePresentationView)
    setAccessibilityIdentifier("radius.native-shell.window-glass")
    setAccessibilityHidden(true)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  deinit {
    NotificationCenter.default.removeObserver(self)
    NSWorkspace.shared.notificationCenter.removeObserver(self)
  }

  func updateSpaceLook(_ look: RadiusNativeSpaceLook?, dark: Bool) {
    guard spaceLookView.look != look || spaceLookView.dark != dark else { return }
    spaceLookView.look = look; spaceLookView.dark = dark
    refreshEnvironment()
    onSpaceAppearanceChanged?()
  }

  func updateTheme(_ theme: RadiusNativeWindowGlassTheme, dark: Bool) {
    guard self.theme != theme || self.dark != dark || currentPaint == nil else { return }
    self.theme = theme; self.dark = dark
    appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    refreshEnvironment()
    onSpaceAppearanceChanged?()
  }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    NotificationCenter.default.removeObserver(self)
    NSWorkspace.shared.notificationCenter.removeObserver(self)
    if let window {
      for name in [NSWindow.didBecomeKeyNotification, NSWindow.didResignKeyNotification,
        NSWindow.didBecomeMainNotification, NSWindow.didResignMainNotification] {
        NotificationCenter.default.addObserver(self, selector: #selector(refreshEnvironment), name: name, object: window)
      }
      NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(refreshEnvironment),
        name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil)
    }
    refreshEnvironment()
  }

  @objc private func refreshEnvironment() {
    applyEnvironment(active: window?.isKeyWindow == true || window?.isMainWindow == true,
      reduceTransparency: NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency,
      increaseContrast: NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast)
  }

  // Separate environment resolution also allows deterministic accessibility
  // tests without changing the user's system preferences or window focus.
  func applyEnvironment(active: Bool, reduceTransparency: Bool, increaseContrast: Bool) {
    glassView.solidColor = dark ? NSColor(srgbRed: 30/255, green: 30/255, blue: 32/255, alpha: 1)
      : NSColor(srgbRed: 246/255, green: 246/255, blue: 248/255, alpha: 1)
    // Floating navigation needs a legible ground over arbitrary page content.
    // Keep the saved theme artwork above it, including live swipe blends.
    layer?.backgroundColor = requiresOpaqueBackground ? glassView.solidColor.cgColor : nil
    glassView.applyEnvironment(reduceTransparency: reduceTransparency, increaseContrast: increaseContrast)
    // One low-alpha theme wash keeps the profile hint consistent across glass
    // materials and both sidebar modes. The live material stays underneath;
    // leave its own tint unset so the color is not applied twice.
    spacePresentationView.updateEnvironment(active: active, reduceTransparency: reduceTransparency,
      increaseContrast: increaseContrast)
    // A cold blend keeps the current live artwork while its endpoints prepare.
    // The gesture can move immediately without blank or partially blended paint.
    let presenting = spacePresentationView.isReady
    spacePresentationView.isHidden = !presenting
    spaceLookView.isHidden = presenting
    tintView.isHidden = presenting || spaceLookView.look != nil
    spaceLookView.reduceTransparency = reduceTransparency
    spaceLookView.increaseContrast = increaseContrast
    // Keep one stable material beneath all look modes. Opaque artwork covers
    // it naturally; transparent artwork reveals it. Fading/removing the glass
    // as well would apply transparency twice and cause mode/Space-switch jumps.
    glassView.isHidden = requiresOpaqueBackground
    glassView.alphaValue = 1
    let paint = theme.paint(dark: dark, active: active,
      reduceTransparency: reduceTransparency, increaseContrast: increaseContrast)
    guard currentPaint != paint else { return }
    currentPaint = paint
    CATransaction.begin(); CATransaction.setDisableActions(true)
    // Key/main changes during window presentation update the destination
    // paint, not the starting color before the first visible page frame.
    if spaceTintFrom == nil {
      tintView.gradient.colors = paint.tintStops.map(\.chromeCGColor)
    }
    glassView.setTintColor(nil)
    CATransaction.commit()
  }

  func update(regions: [CGRect]) {
    let path = CGMutablePath(); path.addRects(regions)
    update(path: path)
  }

  func update(path: CGPath) {
    if RadiusNativeLowGraphics.enabled {
      paintedPath = path
      isHidden = true
      return
    }
    let scale = window?.backingScaleFactor ?? 2
    guard path != paintedPath || exclusionMask.frame != bounds || exclusionMask.contentsScale != scale else { return }
    paintedPath = path
    CATransaction.begin(); CATransaction.setDisableActions(true)
    exclusionMask.frame = bounds; exclusionMask.path = presentationPath(path)
    exclusionMask.contentsScale = scale
    glassView.frame = bounds; tintView.frame = bounds; spaceLookView.frame = bounds
    spacePresentationView.frame = bounds
    isHidden = path.isEmpty
    CATransaction.commit()
  }

  override func viewDidChangeBackingProperties() {
    super.viewDidChangeBackingProperties()
    if let paintedPath { update(path: paintedPath) }
  }
}
