import AppKit
import ObjectiveC

/// Present the real AppKit window buttons with the native sidebar header.
/// Keeping them in the fixed titlebar lets hide/show restore AppKit's default
/// origin and clips the cluster against the floating card's upper-left corner.
@MainActor
final class RadiusNativeTrafficLights: NSObject {
  private static var associationKey: UInt8 = 0
  private final class Original {
    let button: NSButton
    weak var parent: NSView?
    let frame: CGRect
    let autoresizingMask: NSView.AutoresizingMask
    init(_ button: NSButton) {
      self.button = button; parent = button.superview; frame = button.frame
      autoresizingMask = button.autoresizingMask
    }
  }
  private final class Host: NSView {
    override var isFlipped: Bool { true }
    override func hitTest(_ point: NSPoint) -> NSView? {
      let hit = super.hitTest(point)
      return hit === self ? nil : hit
    }
  }
  private let originals: [Original]
  private let host = Host(frame: .zero)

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
    super.init()
    host.wantsLayer = true
    host.setAccessibilityElement(false)
    host.setAccessibilityIdentifier("radius.native-shell.traffic-lights")
  }

  func present(in root: NSView, horizontalOffset: CGFloat, visible: Bool, floating: Bool) {
    if host.superview !== root { root.addSubview(host) }
    host.layer?.zPosition = floating ? RadiusNativeChromeLayer.floatingSidebarControls : RadiusNativeChromeLayer.controls
    host.frame = CGRect(x: horizontalOffset, y: 0, width: 78, height: 44)
    host.isHidden = !visible
    for (index, original) in originals.enumerated() {
      let button = original.button
      if button.superview !== host { host.addSubview(button) }
      button.autoresizingMask = []
      // Share the navigation row's 26-point centerline. Use the native button's
      // intrinsic size, target and action, including its fullscreen behavior.
      button.frame = CGRect(x: 16 + CGFloat(index) * 23,
        y: 26 - original.frame.height / 2,
        width: original.frame.width, height: original.frame.height)
      button.isHidden = !visible
    }
  }

  func restore(from root: NSView) {
    guard host.superview === root else { return }
    for original in originals {
      if let parent = original.parent { parent.addSubview(original.button) }
      original.button.autoresizingMask = original.autoresizingMask
      original.button.frame = original.frame
    }
    host.removeFromSuperview()
  }
}
