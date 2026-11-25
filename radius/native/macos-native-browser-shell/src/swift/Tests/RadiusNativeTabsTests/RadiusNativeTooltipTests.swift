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
  @Test @MainActor func anchorsToTheControlNotTheRowAroundIt() {
    // The sidebar's Projects row: a 22 pt button at the right edge of a row
    // that clips, while the button itself does not (the AppKit default).
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 400, height: 200),
      styleMask: [.borderless], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    let row = NSView(frame: .init(x: 0, y: 100, width: 357, height: 30))
    row.clipsToBounds = true
    let button = NSButton(frame: .init(x: 326, y: 4, width: 22, height: 22))
    row.addSubview(button)
    window.contentView?.addSubview(row)
    // What made the tooltip land under the middle of the row: AppKit reports
    // the whole row as the button's visible rect.
    #expect(button.visibleRect.width > button.bounds.width)
    #expect(RadiusNativeTooltip.visibleBounds(of: button) == button.bounds)
    #expect(button.convert(RadiusNativeTooltip.visibleBounds(of: button), to: nil)
      == NSRect(x: 326, y: 104, width: 22, height: 22))
    // A control cut off by the row is anchored to the part that shows.
    button.frame.origin.x = 345
    #expect(RadiusNativeTooltip.visibleBounds(of: button) == NSRect(x: 0, y: 0, width: 12, height: 22))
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
