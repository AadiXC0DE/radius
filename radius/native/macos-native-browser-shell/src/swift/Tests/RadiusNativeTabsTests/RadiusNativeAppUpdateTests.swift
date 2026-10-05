import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeAppUpdateTests: XCTestCase {
  private final class Canvas: NSView {
    var dark = false
    override var isFlipped: Bool { true }
    override func draw(_ dirtyRect: NSRect) {
      NSColor(calibratedWhite: dark ? 0.18 : 0.92, alpha: 1).setFill()
      bounds.fill()
    }
  }

  func testOffscreenFooterRendering() throws {
    for (width, dark, restart) in [(328.0, false, false), (328.0, true, true), (220.0, false, false)] {
      let window = NSWindow(contentRect: .init(x: 0, y: 0, width: width, height: 160),
        styleMask: [.borderless], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      defer { window.close() }
      let canvas = Canvas(frame: .init(x: 0, y: 0, width: width, height: 160))
      canvas.dark = dark
      canvas.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
      window.contentView = canvas
      let footer = RadiusNativeSpacesLayout.footer(width: width, height: 160, updateVisible: true, downloadsVisible: true)
      let control = RadiusNativeAppUpdateControl(frame: footer.update)
      let spaces = RadiusNativeSpacesView(frame: footer.spaces)
      let downloads = RadiusNativeDownloadsControlView(frame: footer.downloads)
      let search = RadiusNativeHeaderButton(kind: .tabSearch)
      search.frame = footer.search
      for view in [control, spaces, downloads, search] as [NSView] { canvas.addSubview(view) }
      control.update(.init(visible: true, enabled: true, label: restart ? "Restart" : "Update", tooltip: "Update Radius",
        action: restart ? .installUpdate : .downloadUpdate), dark: dark)
      spaces.update(spaces: [
        .init(id: "a", name: "Personal", color: "#79AEEB", active: true),
        .init(id: "b", name: "Work", color: "#999999", active: false),
      ], dark: dark)
      downloads.update(presentation: .init(visible: true), dark: dark)
      search.update(dark: dark)
      canvas.layoutSubtreeIfNeeded()
      XCTAssertFalse(window.isVisible, "Offscreen render must not appear on the desktop")
      if let directory = ProcessInfo.processInfo.environment["RADIUS_APP_UPDATE_IMAGES"] {
        let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(width * 2), pixelsHigh: 320,
          bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
          bytesPerRow: 0, bitsPerPixel: 0))
        bitmap.size = canvas.bounds.size
        canvas.cacheDisplay(in: canvas.bounds, to: bitmap)
        try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
        try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to:
          URL(fileURLWithPath: directory).appendingPathComponent("footer-\(Int(width))-\(dark ? "dark" : "light").png"))
      }
    }
  }

  func testFooterPinsUpdateBottomLeftWithoutOverlappingOtherControls() {
    for width: CGFloat in [180, 220, 260, 320, 360, 600] {
      for downloads in [false, true] {
        let footer = RadiusNativeSpacesLayout.footer(width: width, height: 700,
          updateVisible: true, downloadsVisible: downloads)
        XCTAssertEqual(footer.update.minX, RadiusNativeSpacesLayout.edgeInset)
        XCTAssertEqual(700 - footer.update.maxY, RadiusNativeSpacesLayout.bottomInset)
        XCTAssertEqual(footer.spaces.midX, width / 2)
        XCTAssertEqual(footer.update.midY, footer.spaces.midY)
        XCTAssertFalse(footer.update.intersects(footer.spaces))
        XCTAssertFalse(footer.update.intersects(footer.search))
        if downloads {
          XCTAssertFalse(footer.update.intersects(footer.downloads))
          XCTAssertFalse(footer.downloads.intersects(footer.spaces))
          XCTAssertFalse(footer.downloads.intersects(footer.search))
        }
        XCTAssertFalse(footer.spaces.intersects(footer.search))
      }
    }
    let narrow = RadiusNativeSpacesLayout.footer(width: 220, height: 700, updateVisible: true, downloadsVisible: true)
    XCTAssertEqual(narrow.update.width, RadiusNativeSpacesLayout.updateIconWidth)
    let wide = RadiusNativeSpacesLayout.footer(width: 340, height: 700, updateVisible: true, downloadsVisible: true)
    XCTAssertEqual(wide.update.width, RadiusNativeSpacesLayout.updateTitleWidth)
  }

  func testNativeButtonDispatchesCorrectActionAndPreservesAccessibleNameWhenCompact() {
    _ = NSApplication.shared
    let control = RadiusNativeAppUpdateControl(frame: .init(x: 0, y: 0, width: 86, height: 32))
    var actions: [RadiusNativeAppUpdateAction] = []
    control.onUpdate = { actions.append($0) }
    for dark in [false, true] {
      control.update(.init(visible: true, enabled: true, label: "Update", tooltip: "Update to nightly.5", action: .downloadUpdate), dark: dark)
      control.layoutSubtreeIfNeeded()
      XCTAssertFalse(control.isHidden)
      XCTAssertEqual(control.button.title, "Update")
      XCTAssertEqual(control.button.toolTip, "Update to nightly.5")
      control.button.performClick(nil)
      XCTAssertEqual(actions.last, .downloadUpdate)
      XCTAssertFalse(control.button.isEnabled, "disable immediately until main acknowledges")

      control.frame.size.width = 32
      control.update(.init(visible: true, enabled: true, label: "Restart", tooltip: "Restart to install nightly.5", action: .installUpdate), dark: dark)
      control.layoutSubtreeIfNeeded()
      XCTAssertEqual(control.button.title, "")
      XCTAssertEqual(control.button.imagePosition, .imageOnly)
      XCTAssertEqual(control.button.accessibilityLabel(), "Restart Radius to update")
      control.button.performClick(nil)
      XCTAssertEqual(actions.last, .installUpdate)
      control.frame.size.width = 86
    }
    XCTAssertEqual(actions, [.downloadUpdate, .installUpdate, .downloadUpdate, .installUpdate])
  }

  func testBusyHiddenAndPendingButtonsCannotStartAnotherUpdate() {
    let control = RadiusNativeAppUpdateControl(frame: .init(x: 0, y: 0, width: 86, height: 32))
    var calls = 0
    control.onUpdate = { _ in calls += 1 }
    for (visible, enabled, pending) in [(false, true, false), (true, false, false), (true, true, true)] {
      control.update(.init(visible: visible, enabled: enabled, label: "Updating…", tooltip: "Downloading 43%", action: .downloadUpdate), dark: false, pending: pending)
      control.button.performClick(nil)
      XCTAssertFalse(control.button.isEnabled)
      XCTAssertEqual(calls, 0)
    }
  }

  func testPresentationRejectsUnsupportedUpdateActions() throws {
    let value = RadiusNativeAppUpdatePresentation(visible: true, enabled: true, label: "Restart", tooltip: "Ready", action: .installUpdate)
    let data = try JSONEncoder().encode(value)
    XCTAssertEqual(try JSONDecoder().decode(RadiusNativeAppUpdatePresentation.self, from: data), value)
    let invalid = String(decoding: data, as: UTF8.self).replacingOccurrences(of: "install-update", with: "unknown")
    XCTAssertThrowsError(try JSONDecoder().decode(RadiusNativeAppUpdatePresentation.self, from: Data(invalid.utf8)))
  }
}
