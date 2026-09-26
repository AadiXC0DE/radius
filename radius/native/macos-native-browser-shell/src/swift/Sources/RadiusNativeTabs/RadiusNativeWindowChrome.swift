import AppKit

struct RadiusNativeWindowChromePolicy {
  static let trafficLightButtonTypes: [NSWindow.ButtonType] = [
    .closeButton,
    .miniaturizeButton,
    .zoomButton,
  ]

  static func trafficLightsVisible(
    sidebarCollapsed: Bool,
    contentFullscreen: Bool,
    fullscreen: Bool
  ) -> Bool {
    fullscreen || (!sidebarCollapsed && !contentFullscreen)
  }
}
