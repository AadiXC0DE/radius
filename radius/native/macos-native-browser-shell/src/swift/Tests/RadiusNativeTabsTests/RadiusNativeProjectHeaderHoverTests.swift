import AppKit
import QuartzCore
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeProjectHeaderHoverTests: XCTestCase {
  private final class Canvas: NSView {
    var dark = false
    override var isFlipped: Bool { true }
    override func draw(_ dirtyRect: NSRect) {
      NSColor(calibratedWhite: dark ? 0.18 : 0.9, alpha: 1).setFill()
      bounds.fill()
    }
  }
  private func withHeader(dark: Bool = false, collapsed: Bool = false,
    intentHandler: @escaping RadiusNativeIntentHandler = { _ in },
    _ body: @MainActor (NSView, NSView, NSImageView, NSView, NSWindow) throws -> Void) throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 320, height: 400),
      styleMask: [.borderless], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    defer { window.close() }
    let canvas = Canvas(frame: .init(x: 0, y: 0, width: 320, height: 400))
    canvas.dark = dark
    window.contentView = canvas
    let source = NSView(frame: window.contentView!.bounds)
    window.contentView!.addSubview(source)
    let suite = "ProjectHeaderHoverTests.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let controller = RadiusNativeBrowserShellController(sourceView: source,
      state: .init(shellId: "hover", dark: dark, sidebarWidth: 300,
        tabGroups: [.init(id: "g", name: "Folder", tabIds: [], projectId: "owned-project")],
        tabSections: [.init(id: "project", title: "Radius", groupIds: ["g"], collapsed: collapsed)]),
      intentHandler: intentHandler, sidebarPreferenceStore: .init(defaults: defaults))
    controller.debugSetReducedMotion(false)
    XCTAssertTrue(controller.attach())
    defer { controller.detach() }
    window.contentView!.layoutSubtreeIfNeeded()
    @MainActor func descendants(_ v: NSView) -> [NSView] { v.subviews.flatMap { [$0] + descendants($0) } }
    let header = try XCTUnwrap(descendants(window.contentView!).first {
      $0.accessibilityIdentifier() == "radius.native-shell.section.section:project"
    })
    let title = try XCTUnwrap(header.subviews.first { $0 is RadiusNativeTabLabel })
    let icon = try XCTUnwrap(header.subviews.compactMap { $0 as? NSImageView }.first)
    let background = try XCTUnwrap(header.subviews.first)
    try body(header, title, icon, background, window)
    XCTAssertFalse(window.isVisible)
  }

  func testProjectHeaderHoverCreatesCoordinatedNativeTransitions() throws {
    try withHeader { header, title, icon, background, _ in
      let rest = title.frame
      let action = try XCTUnwrap(header.subviews.compactMap { $0 as? NSButton }.first)
      let actionFrame = action.frame
      header.mouseEntered(with: NSEvent())
      header.layoutSubtreeIfNeeded()
      XCTAssertEqual(title.frame.minX-rest.minX, 20)
      XCTAssertNotNil(icon.image)
      let slide = try XCTUnwrap(title.layer?.animation(forKey: "radius.project-hover.position") as? CABasicAnimation)
      let reveal = try XCTUnwrap(icon.layer?.animation(forKey: "radius.project-hover.opacity") as? CABasicAnimation)
      let fill = try XCTUnwrap(background.layer?.animation(forKey: "radius.project-hover.backgroundColor") as? CABasicAnimation)
      XCTAssertEqual(slide.duration, RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000)
      XCTAssertEqual(reveal.duration, slide.duration)
      XCTAssertEqual(fill.duration, slide.duration)
      XCTAssertEqual(action.frame, actionFrame)
      XCTAssertTrue(header.hitTest(action.convert(.init(x: action.bounds.midX, y: action.bounds.midY), to: header.superview)) === action)
      header.mouseExited(with: NSEvent())
      header.layoutSubtreeIfNeeded()
      XCTAssertEqual(title.frame, rest)
      XCTAssertNotNil(icon.image, "Keep the glyph alive for its fade-out")
      XCTAssertEqual(icon.layer?.opacity, 0)
      XCTAssertNotNil(title.layer?.animation(forKey: "radius.project-hover.position"))
    }
  }

  func testProjectHeaderTitleAndControlsKeepThemeContrastOnHoverAndKeyboardFocus() throws {
    for dark in [false, true] {
      try withHeader(dark: dark) { header, titleView, icon, background, window in
        let title = try XCTUnwrap(titleView as? RadiusNativeTabLabel)
        let buttons = header.subviews.compactMap { $0 as? NSButton }
        let rest = try XCTUnwrap(title.textColor.usingColorSpace(.sRGB))
        let controlFrames = buttons.map(\.frame)
        let font = title.font
        for keyboard in [false, true] {
          if keyboard { XCTAssertTrue(window.makeFirstResponder(header)) }
          else { header.mouseEntered(with: NSEvent()) }
          header.layoutSubtreeIfNeeded()
          let foreground = try XCTUnwrap(title.textColor.usingColorSpace(.sRGB))
          XCTAssertGreaterThan(foreground.alphaComponent, rest.alphaComponent,
            "Hover and focus emphasize the title without fading or replacing it")
          let colors = [foreground, try XCTUnwrap(icon.contentTintColor?.usingColorSpace(.sRGB))]
            + (try buttons.map { try XCTUnwrap($0.contentTintColor?.usingColorSpace(.sRGB)) })
          for color in colors {
            if dark { XCTAssertGreaterThan(color.redComponent, 0.8, "Dark glass needs light title and control ink") }
            else { XCTAssertLessThan(color.redComponent, 0.3, "Light glass needs dark title and control ink") }
          }
          let fill = try XCTUnwrap(background.layer?.backgroundColor.flatMap(NSColor.init(cgColor:))?.usingColorSpace(.sRGB))
          XCTAssertEqual(fill.redComponent, dark ? 1 : 0, accuracy: 0.001)
          XCTAssertEqual(fill.alphaComponent, dark ? 0.10 : 0.06, accuracy: 0.001)
          XCTAssertEqual(title.font, font)
          XCTAssertEqual(buttons.map(\.frame), controlFrames)
          if keyboard { XCTAssertTrue(window.makeFirstResponder(nil)) }
          else { header.mouseExited(with: NSEvent()) }
          XCTAssertEqual(title.textColor.usingColorSpace(.sRGB), rest)
        }
      }
    }
  }

  func testProjectSettingsButtonIsVisibleBesidePlusAndDoesNotToggleSection() throws {
    var intents: [[String: Any]] = []
    try withHeader(intentHandler: { intents.append($0) }) { header, title, _, _, window in
      let buttons = header.subviews.compactMap { $0 as? NSButton }
      let menu = try XCTUnwrap(buttons.first { $0.accessibilityIdentifier().hasSuffix(".settings") })
      let add = try XCTUnwrap(buttons.first { $0.accessibilityIdentifier().hasSuffix(".new-worktree") })
      XCTAssertFalse(menu.isHidden)
      XCTAssertEqual(menu.alphaValue, 1)
      XCTAssertNotNil(menu.image)
      XCTAssertEqual(menu.frame.maxX + 4, add.frame.minX)
      XCTAssertEqual(menu.frame.midY, add.frame.midY)
      XCTAssertLessThanOrEqual(title.frame.maxX, menu.frame.minX)
      let frame = menu.frame
      XCTAssertTrue(header.hitTest(menu.convert(.init(x: 10, y: 10), to: header.superview)) === menu)
      XCTAssertTrue(window.makeFirstResponder(menu))
      XCTAssertEqual(menu.frame, frame)
      intents.removeAll()
      menu.performClick(nil)
      XCTAssertEqual(intents.count, 1)
      XCTAssertEqual(intents.first?["action"] as? String, "open-section-context-menu")
      XCTAssertEqual(intents.first?["sectionId"] as? String, "project")
      XCTAssertEqual(intents.first?["collapsed"] as? Bool, false)
      XCTAssertEqual(header.accessibilityValue() as? String, "Expanded")
      add.performClick(nil)
      XCTAssertEqual(intents.last?["action"] as? String, "new-worktree-in-section")
      XCTAssertEqual(intents.count, 2)
      header.mouseExited(with: NSEvent())
      XCTAssertFalse(menu.isHidden)
      XCTAssertEqual(menu.frame, frame)
    }
  }

  func testProjectPlusInkIsCenteredWithinItsButton() throws {
    for dark in [false, true] {
      try withHeader(dark: dark) { header, _, _, _, window in
        let button = try XCTUnwrap(header.subviews.compactMap { $0 as? NSButton }.first {
          $0.accessibilityIdentifier().hasSuffix(".new-worktree")
        })
        let originalFrame = button.frame
        let cell = try XCTUnwrap(button.cell as? RadiusNativeCenteredSidebarImageCell)
        for bounds in [button.bounds, CGRect(x: 1.5, y: 2.5, width: 24, height: 22)] {
          let glyph = cell.imageRect(forBounds: bounds)
          XCTAssertEqual(glyph.midX, bounds.midX)
          XCTAssertEqual(glyph.midY, bounds.midY)
        }
        for hovered in [false, true] {
          if hovered { button.mouseEntered(with: NSEvent()) }
          else { button.mouseExited(with: NSEvent()) }
          // Isolate the glyph from the translucent hover wash for pixel bounds.
          button.contentTintColor = dark ? .white : .black
          for scale in [1, 2] {
            let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil,
              pixelsWide: Int(button.bounds.width) * scale, pixelsHigh: Int(button.bounds.height) * scale,
              bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
              colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
            bitmap.size = button.bounds.size
            let canvas = try XCTUnwrap(window.contentView)
            canvas.cacheDisplay(in: button.convert(button.bounds, to: canvas), to: bitmap)
            var ink = CGRect.null
            for y in 0..<bitmap.pixelsHigh { for x in 0..<bitmap.pixelsWide {
              let color = try XCTUnwrap(bitmap.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB))
              if color.alphaComponent > 0.5 && (dark ? color.redComponent > 0.6 : color.redComponent < 0.4) {
                ink = ink.union(CGRect(x: x, y: y, width: 1, height: 1))
              }
            } }
            XCTAssertFalse(ink.isNull)
            XCTAssertEqual(ink.midX, CGFloat(bitmap.pixelsWide) / 2, accuracy: 0.5,
              "Horizontal ink center: dark=\(dark), hovered=\(hovered), scale=\(scale)")
            XCTAssertEqual(ink.midY, CGFloat(bitmap.pixelsHigh) / 2, accuracy: 0.5,
              "Vertical ink center: dark=\(dark), hovered=\(hovered), scale=\(scale)")
            if let directory = ProcessInfo.processInfo.environment["RADIUS_PROJECT_PLUS_IMAGES"] {
              let png = try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
              try png.write(to: URL(fileURLWithPath: directory).appendingPathComponent(
                "\(dark ? "dark" : "light")-\(hovered ? "hover" : "rest")-\(scale)x.png"))
            }
          }
          XCTAssertEqual(button.frame, originalFrame)
        }
      }
    }
  }

  func testRelayoutDoesNotRestartHoverAndResizeSettlesToCurrentGeometry() throws {
    try withHeader { header, title, icon, _, _ in
      header.mouseEntered(with: NSEvent()); header.layoutSubtreeIfNeeded()
      let start = try XCTUnwrap(title.layer?.animation(forKey: "radius.project-hover.position")).beginTime
      for _ in 0..<4 {
        header.needsLayout = true; header.layoutSubtreeIfNeeded()
        header.mouseEntered(with: NSEvent())
        XCTAssertEqual(title.layer?.animation(forKey: "radius.project-hover.position")?.beginTime, start)
      }
      header.setFrameSize(.init(width: 180, height: 34)); header.layoutSubtreeIfNeeded()
      XCTAssertNil(title.layer?.animation(forKey: "radius.project-hover.position"))
      XCTAssertNil(icon.layer?.animation(forKey: "radius.project-hover.opacity"))
      XCTAssertEqual(title.frame.minX, 28)
      XCTAssertEqual(title.frame.width, 94)
      XCTAssertEqual(icon.layer?.opacity, 1)
    }
  }

  func testWindowDeactivationAndRemovalClearHoverAnimations() throws {
    try withHeader { header, title, icon, background, window in
      header.mouseEntered(with: NSEvent())
      NotificationCenter.default.post(name: NSWindow.didResignKeyNotification, object: window)
      XCTAssertEqual(title.frame.minX, 8)
      XCTAssertEqual(icon.layer?.opacity, 0)
      XCTAssertEqual(background.layer?.backgroundColor?.alpha, 0)
      XCTAssertNil(title.layer?.animation(forKey: "radius.project-hover.position"))
      header.mouseEntered(with: NSEvent())
      header.removeFromSuperview()
      XCTAssertNil(title.layer?.animation(forKey: "radius.project-hover.position"))
      XCTAssertNil(icon.layer?.animation(forKey: "radius.project-hover.opacity"))
      XCTAssertEqual(icon.layer?.opacity, 0)
    }
  }

  func testKeyboardFocusWithinUsesTheSameRevealWithoutMovingTheAddButton() throws {
    try withHeader { header, title, icon, _, window in
      let action = try XCTUnwrap(header.subviews.compactMap { $0 as? NSButton }.first)
      let frame = action.frame
      XCTAssertTrue(window.makeFirstResponder(header))
      XCTAssertEqual(title.frame.minX, 28)
      XCTAssertEqual(icon.layer?.opacity, 1)
      XCTAssertTrue(window.makeFirstResponder(action))
      XCTAssertEqual(title.frame.minX, 28)
      XCTAssertEqual(action.frame, frame)
      XCTAssertTrue(window.makeFirstResponder(nil))
      XCTAssertEqual(title.frame.minX, 8)
      XCTAssertEqual(icon.layer?.opacity, 0)
    }
  }

  func testHoverPresenterRespectsReducedMotionAndInterruptedStartValues() throws {
    try withHeader { _, title, icon, background, _ in
      let presenter = RadiusNativeProjectHeaderHover(title: title, icon: icon, background: background)
      let bounds = CGRect(x: 0, y: 0, width: 300, height: 34)
      let color = NSColor.black.withAlphaComponent(0.06)
      presenter.update(bounds: bounds, active: false, hoverColor: color, animated: false, reducedMotion: false)
      let start = try XCTUnwrap(title.layer).position
      presenter.update(bounds: bounds, active: true, hoverColor: color, animated: true, reducedMotion: false)
      let first = try XCTUnwrap(title.layer?.animation(forKey: "radius.project-hover.position") as? CABasicAnimation)
      XCTAssertEqual((first.fromValue as? NSValue)?.pointValue, start)
      presenter.update(bounds: bounds, active: false, hoverColor: color, animated: true, reducedMotion: false)
      let reverse = try XCTUnwrap(title.layer?.animation(forKey: "radius.project-hover.position") as? CABasicAnimation)
      XCTAssertEqual((reverse.toValue as? NSValue)?.pointValue, start)
      if title.layer?.presentation() == nil {
        XCTAssertEqual((reverse.fromValue as? NSValue)?.pointValue, start, "Do not jump to the unshown hover destination")
      }
      presenter.update(bounds: bounds, active: false, hoverColor: color, animated: true, reducedMotion: true)
      for layer in [title.layer, icon.layer, background.layer] {
        XCTAssertFalse(layer?.animationKeys()?.contains { $0.hasPrefix("radius.project-hover.") } ?? false)
      }
      presenter.update(bounds: bounds, active: true, hoverColor: color, animated: true, reducedMotion: true)
      XCTAssertEqual(title.frame.minX, 28)
      XCTAssertEqual(icon.layer?.opacity, 1)
      XCTAssertNil(title.layer?.animation(forKey: "radius.project-hover.position"))
    }
  }

  func testExpandedAndCollapsedHeadersKeepTheirGeometryAcrossAppearances() throws {
    for dark in [false, true] {
      for collapsed in [false, true] {
        try withHeader(dark: dark, collapsed: collapsed) { header, title, icon, background, window in
          XCTAssertEqual(header.accessibilityValue() as? String, collapsed ? "Collapsed" : "Expanded")
          for hovered in [false, true] {
            if hovered { header.mouseEntered(with: NSEvent()) }
            else { header.mouseExited(with: NSEvent()) }
            header.layoutSubtreeIfNeeded()
            XCTAssertEqual(title.frame.minX, hovered ? 28 : 8)
            XCTAssertEqual(icon.layer?.opacity, hovered ? 1 : 0)
            XCTAssertEqual(background.layer?.backgroundColor?.alpha ?? -1, hovered ? (dark ? 0.10 : 0.06) : 0, accuracy: 0.001)
            if let directory = ProcessInfo.processInfo.environment["RADIUS_PROJECT_HOVER_IMAGES"] {
              // Endpoint rendering of the actual attached native row only.
              // This does not claim WindowServer frame-cadence verification.
              let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil,
                pixelsWide: Int(header.bounds.width)*2, pixelsHigh: Int(header.bounds.height)*2,
                bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
              bitmap.size = header.bounds.size
              let canvas = try XCTUnwrap(window.contentView)
              canvas.cacheDisplay(in: header.convert(header.bounds, to: canvas), to: bitmap)
              let png = try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
              try png.write(to: URL(fileURLWithPath: directory).appendingPathComponent(
                "\(dark ? "dark" : "light")-\(collapsed ? "collapsed" : "expanded")-\(hovered ? "hover" : "rest").png"),
                options: .withoutOverwriting)
            }
          }
        }
      }
    }
  }
}
