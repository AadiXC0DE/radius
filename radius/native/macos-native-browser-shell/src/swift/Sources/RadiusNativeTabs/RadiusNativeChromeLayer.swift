import CoreGraphics

/// Local to the shell root, not WindowServer levels. Keep adjacent layers
/// distinct even when a compositor represents their depth as Float.
enum RadiusNativeChromeLayer {
  static let card: CGFloat = 10
  static let bookmarks: CGFloat = 20
  static let urlSurface: CGFloat = 30
  static let controls: CGFloat = 40
  static let pageProtection: CGFloat = 42
  static let floatingSidebarBackdrop: CGFloat = 43
  static let floatingSidebar: CGFloat = 44
  static let floatingSidebarControls: CGFloat = 45
  static let interaction: CGFloat = 50
  static let overlay: CGFloat = 60
}
