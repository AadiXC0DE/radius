import AppKit
import Testing
@testable import RadiusNativeTabs

@Suite("Space dot adaptive colors")
struct RadiusNativeSpaceDotColorTests {
  private let palette = ["#FFFFFF", "#000000", "#7AAEF2", "#7788AA", "#E25680", "#808080", "#EEDF8B", "#305634"]

  @Test func fillsMeetContrastWithoutChangingReadableColorsOrHue() {
    for hex in palette {
      let original = NSColor.radiusHex(hex, fallback: .black).usingColorSpace(.sRGB)!
      for level in stride(from: 0, through: 255, by: 15) {
        let background = NSColor(srgbRed: Double(level)/255, green: Double(level)/255, blue: Double(level)/255, alpha: 1)
        for increased in [false, true] {
          let target = increased ? 4.5 : 3.0
          let color = RadiusNativeSpaceDotColor.resolve(original, on: background, increasedContrast: increased)
          #expect(RadiusNativeSpaceDotColor.contrast(color, on: background) >= target)
          if RadiusNativeSpaceDotColor.contrast(original, on: background) >= target {
            #expect(color == original)
          }
          if original.saturationComponent > 0.01 && color.saturationComponent > 0.01 {
            #expect(abs(original.hueComponent - color.hueComponent) < 0.0001)
          }
        }
      }
    }
  }

  @Test @MainActor func realButtonsRecolorForThemeHoverAndSwipeWithoutOutlines() throws {
    for dark in [false, true] {
      let button = RadiusNativeSpaceButton(frame: .init(x: 0, y: 0, width: 28, height: 32))
      let space = RadiusNativeSpace(id: "a", name: "Space", color: "#7788AA", active: true)
      var chrome = NSColor.radiusHex(space.color, fallback: .black)
      button.backgroundColor = { chrome }
      for background in [chrome, .white, .black] {
        chrome = background
        button.configure(space, dark: dark)
        button.layoutSubtreeIfNeeded()
        for weight: CGFloat in [0, 0.25, 0.5, 0.75, 1] {
          button.setSelectionWeight(weight)
          let cgFill = try #require(button.dot.backgroundColor)
          let fill = try #require(NSColor(cgColor: cgFill))
          #expect(RadiusNativeSpaceDotColor.contrast(fill, on: chrome) >= 2.999)
          #expect(button.dot.borderWidth == 0)
          #expect(button.dot.sublayers?.isEmpty != false)
        }
      }
      let event = try #require(NSEvent.enterExitEvent(with: .mouseEntered, location: .zero, modifierFlags: [],
        timestamp: 0, windowNumber: 0, context: nil, eventNumber: 0, trackingNumber: 0, userData: nil))
      button.mouseEntered(with: event)
      let cgFill = try #require(button.dot.backgroundColor)
      let fill = try #require(NSColor(cgColor: cgFill))
      let plate = button.interactionBackgroundColor
      let background = RadiusNativeSpaceDotColor.mix(chrome, plate, fraction: plate.alphaComponent)
      #expect(RadiusNativeSpaceDotColor.contrast(fill, on: background) >= 2.999)
      button.setSelectionWeight(nil)
      button.configure(.init(id: "a", name: "Space", color: "#7788AA", active: false), dark: dark, pending: true)
      #expect(button.dot.borderWidth == 1.5, "Only the existing hollow pending indicator remains")
      let cgBorder = try #require(button.dot.borderColor)
      let border = try #require(NSColor(cgColor: cgBorder))
      #expect(RadiusNativeSpaceDotColor.contrast(border, on: background) >= 2.999)
    }
  }

  @Test @MainActor func backgroundEstimateTracksRenderedGradientAndTransparency() throws {
    let size = CGSize(width: 400, height: 600)
    for dark in [false, true] {
      for glass in [false, true] {
        for transparency in [0.0, 0.5, 1.0] {
          for increased in [false, true] {
            let look = RadiusNativeSpaceLook(appearance: dark ? "dark" : "light",
              colors: [.init(hex: "#7AAEF2", x: 0.1, y: 0.9), .init(hex: "#E25680", x: 0.7, y: 0.3)],
              glass: glass, transparency: transparency, grain: 0, shiftWithTabs: false, takeSiteColor: false, drawings: "none")
            let appearance = RadiusNativeSpaceBackdropAppearance(theme: .init(accentColor: .clear), look: look, dark: dark)
            for point in [CGPoint(x: 40, y: 540), CGPoint(x: 210, y: 100)] {
              let bitmap = try #require(NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 1, pixelsHigh: 1,
                bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                bytesPerRow: 0, bitsPerPixel: 0))
              let context = try #require(NSGraphicsContext(bitmapImageRep: bitmap))
              NSGraphicsContext.saveGraphicsState()
              NSGraphicsContext.current = context
              let material = RadiusNativeSpaceDotColor.background(.init(theme: .init(accentColor: .clear), look: nil, dark: dark),
                at: point, size: size, active: true, reduceTransparency: false, increaseContrast: increased)
              context.cgContext.setFillColor(material.cgColor)
              context.cgContext.fill(.init(x: 0, y: 0, width: 1, height: 1))
              context.cgContext.translateBy(x: 0.5 - point.x, y: 0.5 - point.y)
              RadiusNativeSpaceArtwork(look: look, dark: dark, reduceTransparency: false, increaseContrast: increased)
                .draw(in: .init(origin: .zero, size: size), context: context.cgContext)
              NSGraphicsContext.restoreGraphicsState()
              let measured = try #require(bitmap.colorAt(x: 0, y: 0)?.usingColorSpace(.sRGB))
              let predicted = RadiusNativeSpaceDotColor.background(appearance, at: point, size: size,
                active: true, reduceTransparency: false, increaseContrast: increased)
              #expect(abs(measured.redComponent - predicted.redComponent) < 0.025)
              #expect(abs(measured.greenComponent - predicted.greenComponent) < 0.025)
              #expect(abs(measured.blueComponent - predicted.blueComponent) < 0.025)
            }
          }
        }
      }
    }
  }

  @Test @MainActor func footerRefreshesWhenOnlyTheBackdropChanges() throws {
    let view = RadiusNativeSpacesView(frame: .init(x: 0, y: 0, width: 120, height: 32))
    var chrome = NSColor.radiusHex("#7788AA", fallback: .black)
    view.backgroundColorAtPoint = { _ in chrome }
    let spaces = [RadiusNativeSpace(id: "a", name: "Space", color: "#7788AA", active: true)]
    view.update(spaces: spaces, dark: false); view.layoutSubtreeIfNeeded()
    let button = try #require((view.accessibilityChildren() ?? []).compactMap { $0 as? RadiusNativeSpaceButton }.first)
    let before = button.dot.backgroundColor
    chrome = .black
    view.update(spaces: spaces, dark: false)
    #expect(button.dot.backgroundColor != before, "Theme-only changes cannot be skipped by metadata equality")
    view.setSelectionPresentation(["a": 0.5])
    let swipe = button.dot.backgroundColor
    chrome = NSColor.radiusHex("#7788AA", fallback: .black)
    view.setSelectionPresentation(["a": 0.5])
    #expect(button.dot.backgroundColor != swipe, "Newly-ready backdrop artwork refreshes even with the same selection weights")
  }

  @Test @MainActor func contrastChangesRefreshExistingButtonsWithoutNewSpaceMetadata() throws {
    let view = RadiusNativeSpacesView(frame: .init(x: 0, y: 0, width: 120, height: 32))
    let chrome = NSColor.radiusHex("#7788AA", fallback: .black)
    view.backgroundColorAtPoint = { _ in chrome }
    let spaces = [RadiusNativeSpace(id: "a", name: "Space", color: "#7788AA", active: true)]
    var original: RadiusNativeSpaceButton?
    for contrast in [false, true, false] {
      view.update(spaces: spaces, dark: false, increasedContrast: contrast)
      view.layoutSubtreeIfNeeded()
      let button = try #require((view.accessibilityChildren() ?? []).compactMap { $0 as? RadiusNativeSpaceButton }.first)
      if let original { #expect(button === original) } else { original = button }
      let expected = RadiusNativeSpaceDotColor.resolve(chrome, on: chrome, increasedContrast: contrast)
      #expect(button.dot.backgroundColor == expected.cgColor)
      #expect(button.dot.borderWidth == 0)
    }
  }

  @Test @MainActor func workspaceAccessibilityNotificationRefreshesContrastWithUnchangedReduceMotion() throws {
    _ = NSApplication.shared
    let window = NSWindow(contentRect: .init(x: -12000, y: -12000, width: 1000, height: 780),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let content = try #require(window.contentView)
    let suite = "SpaceContrastNotification.\(UUID().uuidString)"
    let defaults = try #require(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let state = RadiusNativeBrowserShellState(shellId: suite,
      spaces: [.init(id: "a", name: "Space", color: "#7788AA", active: true)], dark: false)
    let controller = RadiusNativeBrowserShellController(sourceView: content, state: state,
      intentHandler: { _ in }, sidebarPreferenceStore: .init(defaults: defaults))
    #expect(controller.attach())
    defer { controller.detach() }
    content.layoutSubtreeIfNeeded()
    func descendants(_ view: NSView) -> [NSView] { view.subviews.flatMap { [$0] + descendants($0) } }
    let spaces = try #require(descendants(content).compactMap { $0 as? RadiusNativeSpacesView }.first)
    let chrome = NSColor.radiusHex("#7788AA", fallback: .black)
    spaces.backgroundColorAtPoint = { _ in chrome }
    let contrast = NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
    // Simulate the previously cached value without mutating global preferences.
    spaces.update(spaces: state.spaces, dark: false, increasedContrast: !contrast)
    spaces.layoutSubtreeIfNeeded()
    let button = try #require((spaces.accessibilityChildren() ?? []).compactMap { $0 as? RadiusNativeSpaceButton }.first)
    let stale = button.dot.backgroundColor
    NSWorkspace.shared.notificationCenter.post(name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil)
    spaces.layoutSubtreeIfNeeded()
    let expected = RadiusNativeSpaceDotColor.resolve(chrome, on: chrome, increasedContrast: contrast)
    #expect(button.dot.backgroundColor != stale)
    #expect(button.dot.backgroundColor == expected.cgColor)
    #expect(!window.isVisible)
  }

  @Test @MainActor func renderMatchingBackgroundExamples() throws {
    guard let directory = ProcessInfo.processInfo.environment["RADIUS_SPACE_CONTRAST_IMAGES"] else { return }
    let image = try #require(NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 480, pixelsHigh: 512,
      bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
    let context = try #require(NSGraphicsContext(bitmapImageRep: image)).cgContext
    context.scaleBy(x: 2, y: 2)
    for (row, hex) in palette.enumerated() {
      let chrome = NSColor.radiusHex(hex, fallback: .black)
      for (column, dark) in [false, true].enumerated() {
        for (state, selected) in [true, false].enumerated() {
          let button = RadiusNativeSpaceButton(frame: .init(x: 0, y: 0, width: 28, height: 32))
          button.backgroundColor = { chrome }
          button.configure(.init(id: "a", name: "Space", color: hex, active: selected), dark: dark)
          button.layoutSubtreeIfNeeded()
          let corrected = button.dot.backgroundColor
          for before in [true, false] {
            context.saveGState()
            context.translateBy(x: CGFloat(column * 120 + state * 60 + (before ? 0 : 30)), y: CGFloat(row * 32))
            context.setFillColor(chrome.cgColor); context.fill(.init(x: 0, y: 0, width: 30, height: 32))
            button.dot.backgroundColor = before ? (selected ? chrome : NSColor(calibratedWhite: dark ? 0.68 : 0.48, alpha: 1)).cgColor : corrected
            try #require(button.layer).render(in: context)
            context.restoreGState()
          }
        }
      }
    }
    try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
    try #require(image.representation(using: .png, properties: [:])).write(to:
      URL(fileURLWithPath: directory).appendingPathComponent("adaptive-space-dots.png"))
  }
}
