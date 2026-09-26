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
    // Reduce saturation, not the independent accent used by foreground UI.
    glassTintColor = .init(red: neutral + (r-neutral)*0.45,
      green: neutral + (g-neutral)*0.45, blue: neutral + (b-neutral)*0.45)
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

  static func path(bounds: CGRect, card: CGRect?, chat: CGRect?,
    splitPanes: [CGRect] = [],
    sidebarOverlay: CGRect? = nil, hidden: Bool = false, emptyCanvas: Bool = false,
    cardRadius: CGFloat = RadiusNativePageCorners.radius) -> CGPath {
    guard !hidden, !bounds.isEmpty, RadiusNativeBrowserCardChromePlan.valid(bounds),
      cardRadius.isFinite, cardRadius >= 0,
      ([card, chat, sidebarOverlay].compactMap({ $0 }) + splitPanes)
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
    if let chat, !chat.isEmpty {
      // True subtraction, not overlapping even-odd holes: chat/page overlap
      // must never re-enable paint above protected content.
      path = path.subtracting(CGPath(rect: chat, transform: nil))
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
final class RadiusNativeWindowBackdropView: NSVisualEffectView {
  private let exclusionMask = CAShapeLayer()
  private let tintView = RadiusNativeWindowTintView(frame: .zero)
  private let solidGround = NSView(frame: .zero)
  private var paintedPath: CGPath?
  private var theme = RadiusNativeWindowGlassTheme(accentColor: .clear)
  private var dark = false
  private var currentPaint: RadiusNativeWindowGlassPaint?
  override var isFlipped: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    wantsLayer = true
    material = .sidebar
    blendingMode = .behindWindow
    state = .followsWindowActiveState
    exclusionMask.fillColor = NSColor.black.cgColor
    layer?.mask = exclusionMask
    solidGround.wantsLayer = true
    solidGround.isHidden = true
    solidGround.autoresizingMask = [.width, .height]
    solidGround.setAccessibilityHidden(true)
    tintView.autoresizingMask = [.width, .height]
    addSubview(solidGround)
    addSubview(tintView)
    setAccessibilityIdentifier("radius.native-shell.window-glass")
    setAccessibilityHidden(true)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  deinit {
    NotificationCenter.default.removeObserver(self)
    NSWorkspace.shared.notificationCenter.removeObserver(self)
  }

  func updateTheme(_ theme: RadiusNativeWindowGlassTheme, dark: Bool) {
    guard self.theme != theme || self.dark != dark || currentPaint == nil else { return }
    self.theme = theme; self.dark = dark
    appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    refreshEnvironment()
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
    let paint = theme.paint(dark: dark, active: active,
      reduceTransparency: reduceTransparency, increaseContrast: increaseContrast)
    guard currentPaint != paint else { return }
    currentPaint = paint
    CATransaction.begin(); CATransaction.setDisableActions(true)
    tintView.gradient.colors = paint.tintStops.map(\.chromeCGColor)
    solidGround.layer?.backgroundColor = paint.solidGround?.chromeCGColor
    solidGround.isHidden = paint.solidGround == nil
    CATransaction.commit()
  }

  func update(regions: [CGRect]) {
    let path = CGMutablePath(); path.addRects(regions)
    update(path: path)
  }

  func update(path: CGPath) {
    let scale = window?.backingScaleFactor ?? 2
    guard path != paintedPath || exclusionMask.frame != bounds || exclusionMask.contentsScale != scale else { return }
    paintedPath = path
    CATransaction.begin(); CATransaction.setDisableActions(true)
    exclusionMask.frame = bounds; exclusionMask.path = path
    exclusionMask.contentsScale = scale
    solidGround.frame = bounds; tintView.frame = bounds
    isHidden = path.isEmpty
    CATransaction.commit()
  }

  override func viewDidChangeBackingProperties() {
    super.viewDidChangeBackingProperties()
    if let paintedPath { update(path: paintedPath) }
  }
}
