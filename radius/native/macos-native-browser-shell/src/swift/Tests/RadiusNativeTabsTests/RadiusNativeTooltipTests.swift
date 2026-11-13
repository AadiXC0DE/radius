import AppKit
import Testing
@testable import RadiusNativeTabs

@Suite("Native tooltip")
struct RadiusNativeTooltipTests {
  @Test @MainActor func shortcutCapsKeepNamedKeysTogether() {
    #expect(RadiusNativeTooltip.keycaps("^3") == ["⌃", "3"])
    #expect(RadiusNativeTooltip.keycaps("⌘⇧D") == ["⌘", "⇧", "D"])
    #expect(RadiusNativeTooltip.keycaps("⌥ + F11") == ["⌥", "F11"])
    #expect(RadiusNativeTooltip.keycaps("Esc") == ["Esc"])
    #expect(RadiusNativeTooltip.keycaps(nil).isEmpty)
  }
  @Test @MainActor func panelStaysOnScreenAndFlipsAtEdges() {
    let screen = NSRect(x: -1200, y: 100, width: 1000, height: 700)
    let size = NSSize(width: 230, height: 26)
    for x in [-1200.0, -700, -200] {
      for y in [100.0, 400, 780] {
        for above in [true, false] {
          let frame = RadiusNativeTooltip.frame(size: size,
            anchor: NSRect(x: x, y: y, width: 20, height: 20), screen: screen, above: above)
          #expect(screen.contains(frame))
          #expect(frame.size == size)
        }
      }
    }
  }
  @Test @MainActor func reinstallReusesTrackingAndRemoveCleansUp() {
    let button = NSButton()
    let original = button.trackingAreas.count
    RadiusNativeTooltip.install(on: button, title: "Space", shortcut: "⌃2", above: true)
    RadiusNativeTooltip.install(on: button, title: "Renamed Space", shortcut: "⌃3", above: true)
    #expect(button.trackingAreas.count == original+1)
    #expect(RadiusNativeTooltip.content(for: button)?.title == "Renamed Space")
    RadiusNativeTooltip.remove(from: button)
    #expect(button.trackingAreas.count == original)
    #expect(RadiusNativeTooltip.content(for: button) == nil)
  }
}
