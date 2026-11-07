import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeTabCloseHoverTests: XCTestCase {
  func testHoverSurvivesSelectionChangesAndClearsWhenDisabledOrExited() throws {
    for dark in [false, true] {
      let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 360, height: 184),
        styleMask: [.borderless], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      defer { window.close() }
      window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
      let host = try XCTUnwrap(window.contentView)
      host.wantsLayer = true
      host.layer?.backgroundColor = (dark
        ? NSColor(srgbRed: 0.20, green: 0.19, blue: 0.24, alpha: 1)
        : NSColor(srgbRed: 0.84, green: 0.83, blue: 0.88, alpha: 1)).cgColor
      let event = try XCTUnwrap(NSEvent.enterExitEvent(with: .mouseEntered, location: .zero,
        modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber, context: nil,
        eventNumber: 1, trackingNumber: 1, userData: nil))
      for (index, kind) in [RadiusNativeTabChromeControlKind.closeTab, .closeSplit].enumerated() {
        for (stateIndex, active) in [true, false].enumerated() {
          let y = CGFloat(142 - (index * 2 + stateIndex) * 42)
          let surface = RadiusNativeTabSelectionSurface(frame: .init(x: 12, y: y, width: 336, height: 34))
          surface.configure(selected: true, dark: dark, cornerRadius: 8, appearance: .radiusDefaults,
            components: active ? .all : .fill)
          host.addSubview(surface)
          let label = NSTextField(labelWithString: "\(active ? "Selected" : "Unselected") \(kind == .closeTab ? "tab" : "split")")
          label.frame = .init(x: 24, y: y + 8, width: 220, height: 18)
          label.font = .systemFont(ofSize: 13)
          label.textColor = dark ? .white : .black
          host.addSubview(label)
          let button = RadiusNativeTabChromeButton()
          button.frame = .init(x: 314, y: y + 6, width: 22, height: 22)
          host.addSubview(button)
          func configure(active: Bool, reduced: Bool) {
            button.configure(kind: kind, active: active, dark: dark, profileTint: .rgb255(150, 100, 220),
              reducedMotion: reduced, appearance: .radiusDefaults)
          }
          configure(active: active, reduced: false)
          host.layoutSubtreeIfNeeded()
          let frame = button.frame
          button.mouseExited(with: event)
          XCTAssertEqual(button.layer?.backgroundColor?.alpha, 0)
          button.mouseEntered(with: event)
          let hovered = button.layer?.backgroundColor
          XCTAssertEqual(hovered, RadiusNativeTabChromeAppearance.closeHoverBackground(dark: dark).chromeCGColor)
          XCTAssertEqual(button.layer?.animation(forKey: "radius.tab-chrome.background")?.duration,
            RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000)
          configure(active: !active, reduced: false)
          XCTAssertEqual(button.layer?.backgroundColor, hovered, "Selection cannot erase direct hover feedback")
          button.isEnabled = false
          button.mouseEntered(with: event)
          XCTAssertEqual(button.layer?.backgroundColor?.alpha, 0)
          button.isEnabled = true
          configure(active: active, reduced: true)
          button.mouseEntered(with: event)
          XCTAssertEqual(button.layer?.backgroundColor, hovered)
          XCTAssertNil(button.layer?.animation(forKey: "radius.tab-chrome.background"))
          button.mouseExited(with: event)
          XCTAssertEqual(button.layer?.backgroundColor?.alpha, 0)
          XCTAssertEqual(button.frame, frame)
          button.mouseEntered(with: event)
        }
      }
      if let directory = ProcessInfo.processInfo.environment["RADIUS_CLOSE_HOVER_IMAGES"] {
        try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
        let bitmap = try XCTUnwrap(host.bitmapImageRepForCachingDisplay(in: host.bounds))
        host.cacheDisplay(in: host.bounds, to: bitmap)
        try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to:
          URL(fileURLWithPath: directory).appendingPathComponent("close-hover-\(dark ? "dark" : "light").png"))
      }
      XCTAssertFalse(window.isVisible)
    }
  }
}
