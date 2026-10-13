import AppKit

@MainActor
struct RadiusNativeURLBarSurfaceSnapshot {
  let target: RadiusNativeURLBarTarget
  let frameInRoot: CGRect
  let theme: RadiusNativeURLBarTheme
  let flags: RadiusNativeURLBarVisibility
  let shortcutsEnabled: Bool
  let activation: RadiusNativeOmniboxActivationView
  let actions: [RadiusNativeURLBarSurfaceView.ActionPlacement]
  let textTrailingReserve: CGFloat
}

/// Bounded to the currently ready native panes. This is a view owner only;
/// observations and semantic commands continue through the existing binding.
@MainActor
final class RadiusNativeURLBarSurfaceCoordinator {
  private var surfaces: [RadiusNativeURLBarTarget: RadiusNativeURLBarSurfaceView] = [:]

  func update(root: NSView, above reference: NSView, snapshots: [RadiusNativeURLBarSurfaceSnapshot],
    floatingSidebar: Bool = false) {
    let keys = Set(snapshots.map(\.target))
    for snapshot in snapshots {
      let surface = surfaces[snapshot.target] ?? RadiusNativeURLBarSurfaceView(frame: .zero)
      if surfaces[snapshot.target] == nil {
        surfaces[snapshot.target] = surface
        root.addSubview(surface, positioned: .above, relativeTo: reference)
      }
      surface.layer?.zPosition = floatingSidebar && snapshot.flags.sidebar
        ? RadiusNativeChromeLayer.floatingSidebarControls : RadiusNativeChromeLayer.urlSurface
      surface.update(root: root, frameInRoot: snapshot.frameInRoot, target: snapshot.target,
        theme: snapshot.theme, flags: snapshot.flags, shortcutsEnabled: snapshot.shortcutsEnabled,
        activation: snapshot.activation, actions: snapshot.actions, textTrailingReserve: snapshot.textTrailingReserve)
    }
    // Reparent reused single-pane controls before retiring their old surface.
    for key in surfaces.keys.filter({ !keys.contains($0) }) { surfaces.removeValue(forKey: key)?.removeFromSuperview() }
  }
  func setSplitMenuTarget(_ target: RadiusNativeURLBarTarget?) {
    for (key, surface) in surfaces { surface.setSplitMenuOpen(key == target) }
  }
  func setPopoverSources(bookmark: NSView?, permission: NSView?) {
    for surface in surfaces.values { surface.setPopoverSources(bookmark: bookmark, permission: permission) }
  }
  func hide(_ target: RadiusNativeURLBarTarget) { surfaces[target]?.isHidden = true }
  func removeAll() {
    for surface in surfaces.values { surface.removeFromSuperview() }
    surfaces.removeAll()
  }
}
