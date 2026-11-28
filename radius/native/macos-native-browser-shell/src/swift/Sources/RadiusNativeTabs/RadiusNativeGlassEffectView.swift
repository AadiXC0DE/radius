import AppKit
import Foundation
import Metal
import ObjectiveC.runtime
import QuartzCore

/// Low-graphics mode for software-rendered macOS hosts (e.g. xnulinux / Mesa
/// lavapipe on CPU-only ARM VMs). Auto-enables when the default Metal device is
/// a known CPU/software renderer, and can be forced on or off via
/// `RADIUS_LOW_GRAPHICS=1|0`. Drops full-window CAShapeLayer cutout masks,
/// Liquid Glass / NSVisualEffectView blur layers, outer card shadows, and
/// rounded viewport clipping so WindowServer composites on its fast path.
///
/// Defined alongside `RadiusNativeGlassEffectView` because `native/macos-settings`
/// compiles this file directly without `RadiusNativePageCorners.swift`.
enum RadiusNativeLowGraphics {
  private static let softwareDeviceTokens = [
    "llvmpipe",
    "lavapipe",
    "swiftshader",
    "xnumetal",
    "xnucpumetal",
  ]

  static func isSoftwareMetalDevice(name: String?) -> Bool {
    guard let raw = name?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
      return false
    }
    let lower = raw.lowercased()
    return softwareDeviceTokens.contains { lower.contains($0) }
  }

  static func resolve(envValue: String?, deviceName: String?) -> Bool {
    switch envValue?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
    case "1", "true":
      return true
    case "0", "false":
      return false
    default:
      return isSoftwareMetalDevice(name: deviceName)
    }
  }

  static let enabled: Bool = resolve(
    envValue: ProcessInfo.processInfo.environment["RADIUS_LOW_GRAPHICS"],
    deviceName: MTLCreateSystemDefaultDevice()?.name
  )

  // Without NSVisualEffectView (vibrancy: 'under-window'), Chromium's
  // BridgedContentView.hitTest: sees bare views::RootView over the sidebar
  // reservation (0..sidebarWidth) and returns `self` before AppKit can test our
  // native shell subviews. Forward `self` hits to native shell subviews
  // (zPosition >= 2000) so sidebar tabs, toolbar controls, and the full resize
  // handle remain interactive in opaque low-graphics windows.
  @MainActor private static var installedClasses: Set<ObjectIdentifier> = []

  @MainActor static func ensureBridgedHitTestForwarding(for container: NSView) {
    guard enabled else { return }
    let cls: AnyClass = type(of: container)
    let key = ObjectIdentifier(cls)
    guard !installedClasses.contains(key) else { return }
    let sel = #selector(NSView.hitTest(_:))
    guard let method = class_getInstanceMethod(cls, sel) else { return }
    installedClasses.insert(key)
    let origImp = method_getImplementation(method)
    typealias HitTestFn = @convention(c) (AnyObject, Selector, NSPoint) -> NSView?
    let orig = unsafeBitCast(origImp, to: HitTestFn.self)
    let block: @convention(block) (NSView, NSPoint) -> NSView? = { view, point in
      let result = orig(view, sel, point)
      if result === view {
        let local = view.convert(point, from: view.superview)
        for sub in view.subviews.reversed() where !sub.isHidden && (sub.layer?.zPosition ?? 0) >= 2_000 {
          if let hit = sub.hitTest(local) { return hit }
        }
      }
      return result
    }
    method_setImplementation(method, imp_implementationWithBlock(block))
  }
}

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
    if RadiusNativeLowGraphics.enabled {
      let plain = NSView(frame: frame)
      plain.wantsLayer = true
      effectView = plain
      usesLiquidGlass = false
    } else if #available(macOS 26.0, *), preferLiquidGlass {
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
    usesOpaqueFallback = RadiusNativeLowGraphics.enabled || reduceTransparency || increaseContrast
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
