import AppKit

/// Controls own their paint; this coordinator owns pointer targeting. Native
/// focus, pressed/menu state, actions and accessibility remain with AppKit.
@MainActor
protocol RadiusNativeSidebarPointerTarget: AnyObject {
  func reconcileSidebarPointerHover(at point: NSPoint?)
}

@MainActor
enum RadiusNativeSidebarPointer {
  private final class State {
    let active = NSHashTable<NSView>.weakObjects()
  }
  private static let windows = NSMapTable<NSWindow, State>.weakToStrongObjects()
  private static func state(for window: NSWindow) -> State {
    if let state = windows.object(forKey: window) { return state }
    let state = State()
    windows.setObject(state, forKey: window)
    return state
  }

  /// Remember native tracking updates too, so a missing exit can never leave
  /// a control highlighted outside the coordinator's previous hit chain.
  static func record(_ view: NSView, hovered: Bool) {
    guard let window = view.window else { return }
    if hovered { state(for: window).active.add(view) }
    else { windows.object(forKey: window)?.active.remove(view) }
  }

  static func hoverRect(for view: NSView) -> NSRect {
    guard view.window != nil, !view.isHiddenOrHasHiddenAncestor,
      (view as? NSControl)?.isEnabled != false ||
        (view as? RadiusNativeSidebarActionButton)?.retainsDisabledHover == true else { return .zero }
    var ancestor: NSView? = view
    while let current = ancestor {
      guard current.alphaValue > 0 else { return .zero }
      if let page = current as? RadiusNativeSpacePageView,
        !page.acceptsSpaceInput || page.transitionOwner != nil { return .zero }
      ancestor = current.superview
    }
    let rect = view.bounds.intersection(view.visibleRect)
    return rect.isEmpty ? .zero : rect
  }

  static func contains(_ point: NSPoint?, in view: NSView) -> Bool {
    guard let point else { return false }
    return hoverRect(for: view).contains(view.convert(point, from: nil))
  }

  /// One window hit test plus the old/new ancestor chains; no sidebar tree
  /// scans, polling, per-control monitors, or synthetic clicks are needed.
  static func reconcile(in window: NSWindow, at suppliedPoint: NSPoint? = nil) {
    let point = suppliedPoint ?? window.mouseLocationOutsideOfEventStream
    let state = state(for: window)
    let previous = state.active.allObjects
    var targets: [NSView] = []
    // NSView.hitTest takes its superview's coordinates, including when the
    // window's content view is flipped or inset within the frame view.
    var hit = window.contentView.flatMap { content in
      content.hitTest(content.superview?.convert(point, from: nil) ?? point)
    }
    while let view = hit {
      if view is RadiusNativeSidebarPointerTarget, contains(point, in: view) { targets.append(view) }
      hit = view.superview
    }
    state.active.removeAllObjects()
    for view in previous where !targets.contains(where: { $0 === view }) {
      (view as? RadiusNativeSidebarPointerTarget)?.reconcileSidebarPointerHover(at: nil)
    }
    for view in targets {
      (view as? RadiusNativeSidebarPointerTarget)?.reconcileSidebarPointerHover(at: point)
      state.active.add(view)
    }
  }
}
