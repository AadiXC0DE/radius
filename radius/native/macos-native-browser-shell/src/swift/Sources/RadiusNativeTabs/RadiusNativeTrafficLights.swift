import AppKit
import ObjectiveC

/// Position the real window buttons without changing AppKit's titlebar hierarchy.
/// Electron resolves its titlebar as button.superview.superview and resizes that
/// view on redraw. Reparenting a button into our chrome makes it resize the page.
@MainActor
final class RadiusNativeTrafficLights: NSObject {
  private static var associationKey: UInt8 = 0
  private final class Original {
    let button: NSButton
    weak var parent: NSView?
    let frame: CGRect
    init(_ button: NSButton) {
      self.button = button
      parent = button.superview
      frame = button.frame
    }
  }
  private let originals: [Original]
  private weak var presentingRoot: NSView?
  private weak var titlebar: NSView?
  private weak var titlebarContainer: NSView?
  private let originalTitlebarHeight: CGFloat
  private let originalContainerHeight: CGFloat

  static func forWindow(_ window: NSWindow) -> RadiusNativeTrafficLights {
    if let existing = objc_getAssociatedObject(window, &associationKey) as? RadiusNativeTrafficLights { return existing }
    let owner = RadiusNativeTrafficLights(window: window)
    objc_setAssociatedObject(window, &associationKey, owner, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
    return owner
  }

  init(window: NSWindow) {
    originals = RadiusNativeWindowChromePolicy.trafficLightButtonTypes.compactMap {
      window.standardWindowButton($0).map(Original.init)
    }
    let parent = originals.first?.parent
    titlebar = parent
    titlebarContainer = parent?.superview
    originalTitlebarHeight = parent?.frame.height ?? 0
    originalContainerHeight = parent?.superview?.frame.height ?? 0
    super.init()
  }

  func present(in root: NSView, horizontalOffset: CGFloat, visible: Bool) {
    presentingRoot = root
    // macOS 26 can reset titlebar geometry when visibility changes. Apply it
    // before positioning, then keep enough titlebar height for the 26pt center.
    for original in originals { original.button.isHidden = !visible }
    guard let titlebar, let titlebarContainer,
      !root.isDescendant(of: titlebarContainer) else { return }
    resizeAtTop(titlebarContainer, height: max(originalContainerHeight, 52))
    resizeAtTop(titlebar, height: max(originalTitlebarHeight, 52))
    for (index, original) in originals.enumerated() {
      guard let parent = original.parent, original.button.superview === parent else { continue }
      let frame = CGRect(x: horizontalOffset + 16 + CGFloat(index) * 23,
        y: 26 - original.frame.height / 2,
        width: original.frame.width, height: original.frame.height)
      original.button.frame = parent.convert(frame, from: root)
    }
  }

  func restore(from root: NSView) {
    guard presentingRoot === root else { return }
    if let titlebarContainer { resizeAtTop(titlebarContainer, height: originalContainerHeight) }
    if let titlebar { resizeAtTop(titlebar, height: originalTitlebarHeight) }
    for original in originals where original.button.superview === original.parent {
      original.button.frame = original.frame
    }
    presentingRoot = nil
  }

  private func resizeAtTop(_ view: NSView, height: CGFloat) {
    var frame = view.frame
    if view.superview?.isFlipped != true { frame.origin.y = frame.maxY - height }
    frame.size.height = height
    if view.frame != frame { view.frame = frame }
  }
}
