import AppKit

/// Tab rows and split panes already present the interactive tab hover card.
/// Their accessibility button role must not opt them into a second tooltip.
protocol RadiusNativeTabHoverCardProviding: AnyObject {}

/// Apply the shared native tooltip to dynamically realized sidebar buttons.
@MainActor
enum RadiusNativeSidebarTooltips {
  private static let automatic = NSMapTable<NSView, NSString>.weakToStrongObjects()
  static func update(in root: NSView) {
    let label = root.accessibilityLabel() ?? (root as? NSButton)?.title ?? ""
    if label.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "new tab" {
      clear(in: root); return
    }
    if root is RadiusNativeTabHoverCardProviding {
      RadiusNativeTooltip.remove(from: root)
      automatic.removeObject(forKey: root)
    } else if let explicit = root.toolTip, !explicit.isEmpty {
      RadiusNativeTooltip.install(on: root, title: explicit)
      automatic.removeObject(forKey: root)
    } else if (root is NSButton || root.accessibilityRole() == .button), !label.isEmpty,
      RadiusNativeTooltip.content(for: root) == nil || automatic.object(forKey: root) != nil {
      RadiusNativeTooltip.install(on: root, title: label)
      automatic.setObject(label as NSString, forKey: root)
    }
    for child in root.subviews { update(in: child) }
  }
  private static func clear(in root: NSView) {
    RadiusNativeTooltip.remove(from: root)
    automatic.removeObject(forKey: root)
    for child in root.subviews { clear(in: child) }
  }
}
