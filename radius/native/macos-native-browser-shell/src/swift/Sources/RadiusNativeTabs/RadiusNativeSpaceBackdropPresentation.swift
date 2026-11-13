import AppKit
import QuartzCore
import CoreImage

struct RadiusNativeSpaceBackdropAppearance: Equatable {
  let theme: RadiusNativeWindowGlassTheme
  let look: RadiusNativeSpaceLook?
  let dark: Bool
}

struct RadiusNativeSpaceBackdropSample: Equatable {
  let appearance: RadiusNativeSpaceBackdropAppearance
  let weight: CGFloat
}

/// Blend only the artwork, above the existing live material and inside its
/// existing exclusion mask. Cache each endpoint's gradients/grain once; finger
/// samples only composite those images. Additive premultiplied-alpha blending
/// preserves tint strength (source-over crossfades would darken the midpoint).
@MainActor
final class RadiusNativeSpaceBackdropPresentationView: NSView {
  var samples: [RadiusNativeSpaceBackdropSample] = [] {
    didSet {
      guard samples != oldValue else { return }
      if samples.isEmpty {
        // Hidden retained shells must not pin old full-window textures. The
        // window-scoped, cost-bounded cache preserves warm reversal endpoints.
        for endpoint in endpointLayers { endpoint.contents = nil }
        endpointAppearances = []
      }
      needsDisplay = true
    }
  }
  private final class PaintKey: NSObject {
    let appearance: RadiusNativeSpaceBackdropAppearance
    let size: CGSize
    let scale: CGFloat
    let active: Bool
    let reduceTransparency: Bool
    let increaseContrast: Bool
    init(_ appearance: RadiusNativeSpaceBackdropAppearance, size: CGSize, scale: CGFloat,
      active: Bool, reduceTransparency: Bool, increaseContrast: Bool) {
      self.appearance = appearance; self.size = size; self.scale = scale
      self.active = active; self.reduceTransparency = reduceTransparency; self.increaseContrast = increaseContrast
    }
    override var hash: Int {
      var h = Hasher(); h.combine(size.width); h.combine(size.height); h.combine(scale)
      h.combine(appearance.dark); h.combine(appearance.look?.colors.first?.hex)
      h.combine(active); h.combine(reduceTransparency); h.combine(increaseContrast)
      return h.finalize()
    }
    override func isEqual(_ object: Any?) -> Bool {
      guard let other = object as? PaintKey else { return false }
      return appearance == other.appearance && size == other.size && scale == other.scale
        && active == other.active && reduceTransparency == other.reduceTransparency && increaseContrast == other.increaseContrast
    }
  }
  private final class PaintCache: NSCache<PaintKey, NSImage> {
    override init() { super.init(); totalCostLimit = 64 * 1024 * 1024; countLimit = 12 }
  }
  private static let windowCaches = NSMapTable<NSWindow, PaintCache>.weakToStrongObjects()
  private let detachedCache = PaintCache()
  private var paintCache: PaintCache {
    guard let window else { return detachedCache }
    if let cache = Self.windowCaches.object(forKey: window) { return cache }
    let cache = PaintCache(); Self.windowCaches.setObject(cache, forKey: window); return cache
  }
  private var endpointLayers: [CALayer] = []
  private var endpointAppearances: [RadiusNativeSpaceBackdropAppearance] = []
  private var endpointSize = CGSize.zero
  private var endpointScale: CGFloat = 0
  private var active = false
  private var reduceTransparency = false
  private var increaseContrast = false
  private(set) var rasterizationCount = 0
  override var wantsUpdateLayer: Bool { true }
  override var isFlipped: Bool { true }
  override var allowsVibrancy: Bool { false }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    setAccessibilityHidden(true)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  func updateEnvironment(active: Bool, reduceTransparency: Bool, increaseContrast: Bool) {
    guard self.active != active || self.reduceTransparency != reduceTransparency
      || self.increaseContrast != increaseContrast else { return }
    self.active = active; self.reduceTransparency = reduceTransparency; self.increaseContrast = increaseContrast
    endpointAppearances = []; needsDisplay = true
  }

  func image(for appearance: RadiusNativeSpaceBackdropAppearance) -> NSImage? {
    guard !bounds.isEmpty else { return nil }
    let scale = window?.backingScaleFactor ?? 2
    let key = PaintKey(appearance, size: bounds.size, scale: scale, active: active,
      reduceTransparency: reduceTransparency, increaseContrast: increaseContrast)
    if let image = paintCache.object(forKey: key) { return image }
    guard let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil,
      pixelsWide: Int(ceil(bounds.width * scale)), pixelsHigh: Int(ceil(bounds.height * scale)),
      bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
      colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
      let context = NSGraphicsContext(bitmapImageRep: bitmap) else { return nil }
    bitmap.size = bounds.size
    NSGraphicsContext.saveGraphicsState()
    let cg = context.cgContext
    cg.scaleBy(x: scale, y: scale)
    cg.translateBy(x: 0, y: bounds.height); cg.scaleBy(x: 1, y: -1)
    NSGraphicsContext.current = NSGraphicsContext(cgContext: cg, flipped: true)
    let rect = CGRect(origin: .zero, size: bounds.size)
    if let look = appearance.look {
      let artwork = RadiusNativeSpaceLookView(frame: rect)
      artwork.look = look; artwork.dark = appearance.dark
      artwork.reduceTransparency = reduceTransparency; artwork.increaseContrast = increaseContrast
      artwork.draw(rect)
    } else {
      let paint = appearance.theme.paint(dark: appearance.dark, active: active,
        reduceTransparency: reduceTransparency, increaseContrast: increaseContrast)
      NSGradient(colors: paint.tintStops.map { NSColor(cgColor: $0.chromeCGColor)! })?
        .draw(in: rect, angle: 90)
    }
    NSGraphicsContext.restoreGraphicsState()
    let image = NSImage(size: bounds.size)
    image.addRepresentation(bitmap)
    paintCache.setObject(image, forKey: key, cost: bitmap.bytesPerRow * bitmap.pixelsHigh)
    rasterizationCount += 1
    return image
  }

  override func layout() {
    super.layout()
    if endpointSize != bounds.size { needsDisplay = true }
  }
  override func viewDidChangeBackingProperties() {
    super.viewDidChangeBackingProperties(); endpointAppearances = []; needsDisplay = true
  }

  override func updateLayer() {
    guard let layer, !bounds.isEmpty else { return }
    CATransaction.begin(); CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    let scale = window?.backingScaleFactor ?? 2
    // Isolate addition from the live glass below. WindowServer composites the
    // two cached textures; AppKit no longer allocates/redraws a window-sized
    // bitmap on every pointer sample. The rasterization stays on the compositor.
    layer.shouldRasterize = true; layer.rasterizationScale = scale
    let paints = samples.filter { $0.weight > 0 }
    while endpointLayers.count < paints.count {
      let endpoint = CALayer()
      endpoint.compositingFilter = CIFilter(name: "CIAdditionCompositing")
      layer.addSublayer(endpoint); endpointLayers.append(endpoint)
    }
    for (index, endpoint) in endpointLayers.enumerated() {
      guard index < paints.count else { endpoint.isHidden = true; endpoint.contents = nil; continue }
      let sample = paints[index]
      endpoint.isHidden = false; endpoint.frame = bounds; endpoint.contentsScale = scale
      if endpointSize != bounds.size || endpointScale != scale
        || index >= endpointAppearances.count || endpointAppearances[index] != sample.appearance {
        endpoint.contents = image(for: sample.appearance)?.cgImage(forProposedRect: nil, context: nil, hints: nil)
      }
      endpoint.opacity = Float(sample.weight)
    }
    endpointAppearances = paints.map(\.appearance)
    endpointSize = bounds.size; endpointScale = scale
  }

  // Reference renderer for export/pixel tests. Onscreen AppKit uses updateLayer.
  override func draw(_ dirtyRect: NSRect) {
    NSColor.clear.setFill(); dirtyRect.fill(using: .copy)
    for sample in samples where sample.weight > 0 {
      image(for: sample.appearance)?.draw(in: bounds, from: .zero,
        operation: .plusLighter, fraction: sample.weight, respectFlipped: true, hints: nil)
    }
  }
}
