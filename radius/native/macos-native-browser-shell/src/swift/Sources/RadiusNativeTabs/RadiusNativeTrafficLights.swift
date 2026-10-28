import AppKit
import ObjectiveC

/// Position the real window buttons without changing AppKit's titlebar hierarchy.
/// Electron resolves its titlebar as button.superview.superview and resizes that
/// view on redraw. Reparenting a button into our chrome makes it resize the page.
@MainActor
final class RadiusNativeTrafficLights: NSObject {
  private static var associationKey: UInt8 = 0
  @MainActor
  private final class Original {
    let index: Int
    let button: NSButton
    weak var parent: NSView?
    let frame: CGRect
    init(_ button: NSButton, index: Int) {
      self.index = index
      self.button = button
      parent = button.superview
      frame = button.frame
    }
  }
  private weak var window: NSWindow?
  private var originals: [Original] = []
  private weak var presentingRoot: NSView?
  private weak var titlebar: NSView?
  private weak var titlebarContainer: NSView?
  private var originalTitlebarHeight: CGFloat = 0
  private var originalContainerHeight: CGFloat = 0

  static func forWindow(_ window: NSWindow) -> RadiusNativeTrafficLights {
    if let existing = objc_getAssociatedObject(window, &associationKey) as? RadiusNativeTrafficLights { return existing }
    let owner = RadiusNativeTrafficLights(window: window)
    objc_setAssociatedObject(window, &associationKey, owner, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
    return owner
  }

  init(window: NSWindow) {
    self.window = window
    super.init()
    refreshWindowButtons()
  }

  func present(in root: NSView, horizontalOffset: CGFloat, visible: Bool) {
    refreshWindowButtons()
    presentingRoot = root
    // macOS 26 can reset titlebar geometry when visibility changes. Apply it
    // before positioning, then keep enough titlebar height for the 26pt center.
    for original in originals { original.button.isHidden = !visible }
    guard let titlebar, let titlebarContainer,
      !root.isDescendant(of: titlebarContainer) else { return }
    resizeAtTop(titlebarContainer, height: max(originalContainerHeight, 52))
    resizeAtTop(titlebar, height: max(originalTitlebarHeight, 52))
    for original in originals {
      guard let parent = original.parent, original.button.superview === parent else { continue }
      let frame = CGRect(x: horizontalOffset + 16 + CGFloat(original.index) * 23,
        y: 26 - original.frame.height / 2,
        width: original.frame.width, height: original.frame.height)
      original.button.frame = parent.convert(frame, from: root)
    }
  }

  func restore(from root: NSView) {
    guard presentingRoot === root else { return }
    refreshWindowButtons()
    if let titlebarContainer { resizeAtTop(titlebarContainer, height: originalContainerHeight) }
    if let titlebar { resizeAtTop(titlebar, height: originalTitlebarHeight) }
    for original in originals where original.button.superview === original.parent {
      original.button.frame = original.frame
    }
    presentingRoot = nil
  }

  private func refreshWindowButtons() {
    guard let window else { return }
    // AppKit can replace buttons or rebuild their parents during window-style
    // changes. Keep unchanged baselines so our own 52pt layout is never saved as
    // the system geometry, but capture fresh geometry for replacement views.
    let current = RadiusNativeWindowChromePolicy.trafficLightButtonTypes.enumerated().compactMap { index, type -> Original? in
      guard let button = window.standardWindowButton(type), let parent = button.superview else { return nil }
      if let original = originals.first(where: {
        $0.index == index && $0.button === button && $0.parent === parent
      }) { return original }
      return Original(button, index: index)
    }
    let parent = current.first?.parent
    let container = parent?.superview
    if titlebarContainer !== container {
      if let titlebarContainer { resizeAtTop(titlebarContainer, height: originalContainerHeight) }
      titlebarContainer = container
      originalContainerHeight = container?.frame.height ?? 0
    }
    if titlebar !== parent {
      if let titlebar { resizeAtTop(titlebar, height: originalTitlebarHeight) }
      titlebar = parent
      originalTitlebarHeight = parent?.frame.height ?? 0
    }
    originals = current
  }

  private func resizeAtTop(_ view: NSView, height: CGFloat) {
    var frame = view.frame
    if view.superview?.isFlipped != true { frame.origin.y = frame.maxY - height }
    frame.size.height = height
    if view.frame != frame { view.frame = frame }
  }
}
