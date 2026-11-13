import AppKit
import QuartzCore
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeProjectHeaderHoverTests: XCTestCase {
  private final class PointerWindow: NSWindow {
    var pointer = CGPoint(x: -1000, y: -1000)
    var key = true
    override var isKeyWindow: Bool { key }
    override var mouseLocationOutsideOfEventStream: NSPoint { pointer }
  }

  private func hoverEvent(for view: NSView, entered: Bool = true, point: CGPoint? = nil) throws -> NSEvent {
    let location = point ?? view.convert(entered ? .init(x: view.bounds.midX, y: view.bounds.midY)
      : .init(x: view.bounds.minX - 1, y: view.bounds.minY - 1), to: nil)
    return try XCTUnwrap(NSEvent.enterExitEvent(with: entered ? .mouseEntered : .mouseExited,
      location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
      windowNumber: view.window?.windowNumber ?? 0, context: nil, eventNumber: 0, trackingNumber: 0, userData: nil))
  }

  private final class Canvas: NSView {
    var dark = false
    override var isFlipped: Bool { true }
    override func draw(_ dirtyRect: NSRect) {
      NSColor(calibratedWhite: dark ? 0.18 : 0.9, alpha: 1).setFill()
      bounds.fill()
    }
  }
  private func withHeader(dark: Bool = false, collapsed: Bool = false, key: Bool = false,
    intentHandler: @escaping RadiusNativeIntentHandler = { _ in },
    _ body: @MainActor (NSView, NSView, NSImageView, NSView, NSWindow) throws -> Void) throws {
    let window = PointerWindow(contentRect: .init(x: 0, y: 0, width: 320, height: 400),
      styleMask: [.borderless], backing: .buffered, defer: true)
    window.key = key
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
      header.mouseEntered(with: try hoverEvent(for: header))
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
      header.mouseExited(with: try hoverEvent(for: header, entered: false))
      header.layoutSubtreeIfNeeded()
      XCTAssertEqual(title.frame, rest)
      XCTAssertNotNil(icon.image, "Keep the glyph alive for its fade-out")
      XCTAssertEqual(icon.layer?.opacity, 0)
      XCTAssertNotNil(title.layer?.animation(forKey: "radius.project-hover.position"))
    }
  }

  func testPointerToggleDoesNotLeaveKeyboardHighlightAfterExitOrWindowReactivation() throws {
    for initiallyCollapsed in [false, true] {
      try withHeader(collapsed: initiallyCollapsed, key: true) { header, title, icon, background, window in
        for _ in 0..<2 {
          // NSWindow makes the clicked disclosure first responder before
          // delivering mouseDown. It can remain first responder after mouseUp.
          XCTAssertTrue(window.makeFirstResponder(header))
          header.mouseEntered(with: try hoverEvent(for: header))
          let before = header.accessibilityValue() as? String
          let point = header.convert(.init(x: 50, y: 17), to: nil)
          for type: NSEvent.EventType in [.leftMouseDown, .leftMouseUp] {
            let event = try XCTUnwrap(NSEvent.mouseEvent(with: type, location: point, modifierFlags: [],
              timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
              context: nil, eventNumber: 1, clickCount: 1, pressure: 0))
            if type == .leftMouseDown { header.mouseDown(with: event) }
            else { header.mouseUp(with: event) }
          }
          XCTAssertNotEqual(header.accessibilityValue() as? String, before)
          header.mouseExited(with: try hoverEvent(for: header, entered: false))
          XCTAssertEqual(background.layer?.backgroundColor?.alpha, 0)
          XCTAssertEqual(icon.layer?.opacity, 0)
          XCTAssertEqual(title.frame.minX, 8)
          NotificationCenter.default.post(name: NSWindow.didBecomeKeyNotification, object: window)
          XCTAssertEqual(background.layer?.backgroundColor?.alpha, 0, "Environment refresh cannot resurrect mouse focus")
        }
        // Explicit keyboard focus still reveals the disclosure and focus fill.
        XCTAssertTrue(window.makeFirstResponder(nil))
        XCTAssertTrue(window.makeFirstResponder(header))
        XCTAssertEqual(icon.layer?.opacity, 1)
        XCTAssertGreaterThan(background.layer?.backgroundColor?.alpha ?? 0, 0)
        let before = header.accessibilityValue() as? String
        header.keyDown(with: try XCTUnwrap(NSEvent.keyEvent(with: .keyDown, location: .zero,
          modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber, context: nil,
          characters: " ", charactersIgnoringModifiers: " ", isARepeat: false, keyCode: 49)))
        XCTAssertNotEqual(header.accessibilityValue() as? String, before)
        XCTAssertEqual(icon.layer?.opacity, 1)
      }
    }
  }

  func testRetainedSpaceHeadersClearHoverWhilePagingAndReconcileOnlyTheStationaryHit() throws {
    _ = NSApplication.shared
    let window = PointerWindow(contentRect: .init(x: 0, y: 0, width: 900, height: 700),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let canvas = NSView(frame: .init(x: 0, y: 0, width: 900, height: 700))
    window.contentView = canvas
    let sources = (0..<2).map { _ in NSView(frame: canvas.bounds) }
    sources.forEach { canvas.addSubview($0) }
    let suite = "ProjectHeaderSpaceHoverTests.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    func state(_ index: Int) -> RadiusNativeBrowserShellState {
      .init(shellId: "header-space-\(index)",
        spaces: (0..<2).map { .init(id: "s\($0)", name: "Space \($0)", color: "#7788aa", active: $0 == index) },
        sidebarWidth: 300,
        tabGroups: (0..<2).map { .init(id: "g\(index)-\($0)", name: "Folder", tabIds: [], projectId: "p\(index)-\($0)") },
        tabSections: (0..<2).map {
          .init(id: "p\(index)-\($0)", title: "Project \($0)", groupIds: ["g\(index)-\($0)"])
        })
    }
    let controllers = sources.indices.map { index in
      RadiusNativeBrowserShellController(sourceView: sources[index], state: state(index),
        intentHandler: { _ in }, sidebarPreferenceStore: .init(defaults: defaults))
    }
    for controller in controllers {
      // Finish initial row insertion before exercising real window hit tests.
      controller.debugSetReducedMotion(true)
      XCTAssertTrue(controller.attach())
      controller.debugSetReducedMotion(false)
    }
    defer { controllers.reversed().forEach { $0.detach() } }
    XCTAssertTrue(controllers[1].setSpacePresented(false))
    canvas.layoutSubtreeIfNeeded()
    let host = RadiusNativeSpacePageHost.forWindow(window)
    func descendants(_ view: NSView) -> [NSView] { view.subviews.flatMap { [$0] + descendants($0) } }
    let allViews = descendants(canvas)
    let headers: [[NSView]] = try (0..<2).map { index in
      try (0..<2).map { project in
        try XCTUnwrap(allViews.first {
          $0.accessibilityIdentifier() == "radius.native-shell.section.section:p\(index)-\(project)"
        })
      }
    }
    let allHeaders = headers.flatMap { $0 }
    let parents = allHeaders.map(\.superview)
    func assertHover(_ expected: NSView? = nil, file: StaticString = #filePath, line: UInt = #line) throws {
      for header in allHeaders {
        let hovered = header === expected
        let title = try XCTUnwrap(header.subviews.first { $0 is RadiusNativeTabLabel })
        let icon = try XCTUnwrap(header.subviews.compactMap { $0 as? NSImageView }.first)
        let background = try XCTUnwrap(header.subviews.first)
        XCTAssertEqual(title.frame.minX, hovered ? 28 : 8, file: file, line: line)
        XCTAssertEqual(icon.layer?.opacity, hovered ? 1 : 0, file: file, line: line)
        XCTAssertEqual(background.layer?.backgroundColor?.alpha ?? -1, hovered ? 0.06 : 0,
          accuracy: 0.001, file: file, line: line)
      }
    }
    for header in headers[0] {
      header.updateTrackingAreas()
      let area = try XCTUnwrap(header.trackingAreas.first { $0.owner as AnyObject? === header })
      XCTAssertFalse(area.options.contains(.inVisibleRect), "Unclipped page geometry must not enlarge header hover")
      XCTAssertTrue(area.options.contains(.activeAlways), "Hover must not require a click to activate the window")
      XCTAssertEqual(area.rect, header.bounds.intersection(header.visibleRect))
    }
    window.pointer = headers[0][0].convert(.init(x: 50, y: 17), to: nil)
    headers[0][0].mouseEntered(with: try hoverEvent(for: headers[0][0]))
    try assertHover(headers[0][0])
    XCTAssertTrue(controllers[1].presentSpace(from: controllers[0], direction: 1))
    try assertHover()
    window.pointer = canvas.convert(.init(x: 700, y: 400), to: nil)
    host.settle()
    try assertHover()

    // A keyboard-style return has no mouse exit/entry. Neither header may
    // retain a fill when the pointer is in blank sidebar space.
    window.pointer = canvas.convert(.init(x: 150, y: 600), to: nil)
    XCTAssertTrue(controllers[0].presentSpace(from: controllers[1], direction: -1))
    for header in allHeaders { header.mouseEntered(with: try hoverEvent(for: header)) }
    try assertHover()
    host.settle()
    try assertHover()

    // Identical row geometry brings just the second incoming header under a
    // stationary pointer. The retained pages must reconcile at the input gate.
    window.pointer = headers[0][1].convert(.init(x: 50, y: 17), to: nil)
    XCTAssertTrue(controllers[1].presentSpace(from: controllers[0], direction: 1))
    host.settle()
    XCTAssertTrue(headers[1][1].bounds.contains(headers[1][1].convert(window.pointer, from: nil)))
    try assertHover(headers[1][1])
    headers[1][0].mouseEntered(with: try hoverEvent(for: headers[1][0],
      point: canvas.convert(.init(x: 700, y: 400), to: nil)))
    try assertHover(headers[1][1])

    var ancestor = headers[1][0].superview
    while ancestor != nil && !(ancestor is RadiusNativeSpacePageView) { ancestor = ancestor?.superview }
    let page = try XCTUnwrap(ancestor as? RadiusNativeSpacePageView)
    host.trackSwipe(from: page, spaces: state(1).spaces, translation: 100)
    for header in allHeaders { header.mouseEntered(with: try hoverEvent(for: header)) }
    try assertHover()
    host.cancelSwipe(from: page, animated: false)
    try assertHover(headers[1][1])

    // Pointer feedback remains live before a click activates this window,
    // including a stationary pointer when tracking areas are rebuilt.
    window.key = false
    NotificationCenter.default.post(name: NSWindow.didResignKeyNotification, object: window)
    try assertHover(headers[1][1])
    window.pointer = headers[1][0].convert(.init(x: 50, y: 17), to: nil)
    for header in allHeaders { header.updateTrackingAreas() }
    try assertHover(headers[1][0])
    host.trackSwipe(from: page, spaces: state(1).spaces, translation: 100)
    for header in allHeaders { header.mouseEntered(with: try hoverEvent(for: header)) }
    try assertHover()
    host.cancelSwipe(from: page, animated: false)
    try assertHover(headers[1][0])
    window.pointer = canvas.convert(.init(x: 700, y: 400), to: nil)
    for header in allHeaders { header.updateTrackingAreas() }
    try assertHover()

    // Replay the captured failure: AppKit delivers mouseMoved to the correct
    // retained header but emits neither mouseEntered nor mouseExited.
    func moveWithoutTrackingEvents(to point: NSPoint, expected: NSView?) throws {
      window.pointer = point
      if let expected {
        XCTAssertTrue(canvas.hitTest(canvas.convert(point, from: nil)) === expected,
          "Replay must hit the actual header through the native window hierarchy")
      }
      let event = try XCTUnwrap(NSEvent.mouseEvent(with: .mouseMoved, location: point,
        modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
        windowNumber: window.windowNumber, context: nil, eventNumber: 1, clickCount: 0, pressure: 0))
      _ = controllers[1].handleSidebarOverlayEvent(event)
      try assertHover(expected)
    }
    for key in [true, false] {
      window.key = key
      try moveWithoutTrackingEvents(to: headers[1][0].convert(.init(x: 50, y: 17), to: nil), expected: headers[1][0])
      try moveWithoutTrackingEvents(to: headers[1][1].convert(.init(x: 50, y: 17), to: nil), expected: headers[1][1])
      try moveWithoutTrackingEvents(to: canvas.convert(.init(x: 700, y: 400), to: nil), expected: nil)
    }
    host.trackSwipe(from: page, spaces: state(1).spaces, translation: 100)
    try moveWithoutTrackingEvents(to: headers[1][0].convert(.init(x: 50, y: 17), to: nil), expected: nil)
    host.cancelSwipe(from: page, animated: false)
    try assertHover(headers[1][0])
    XCTAssertEqual(allHeaders.map(\.superview), parents, "The fixture exercises retained pages without reparent cleanup")
    XCTAssertFalse(window.isVisible, "Hover regression uses no global pointer or foreground changes")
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
          else { header.mouseEntered(with: try hoverEvent(for: header)) }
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
          else { header.mouseExited(with: try hoverEvent(for: header, entered: false)) }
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
      header.mouseExited(with: try hoverEvent(for: header, entered: false))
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
          if hovered { button.mouseEntered(with: try hoverEvent(for: button)) }
          else { button.mouseExited(with: try hoverEvent(for: button, entered: false)) }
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
      header.mouseEntered(with: try hoverEvent(for: header)); header.layoutSubtreeIfNeeded()
      let start = try XCTUnwrap(title.layer?.animation(forKey: "radius.project-hover.position")).beginTime
      for _ in 0..<4 {
        header.needsLayout = true; header.layoutSubtreeIfNeeded()
        header.mouseEntered(with: try hoverEvent(for: header))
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
      header.mouseEntered(with: try hoverEvent(for: header))
      NotificationCenter.default.post(name: NSWindow.didResignKeyNotification, object: window)
      XCTAssertEqual(title.frame.minX, 8)
      XCTAssertEqual(icon.layer?.opacity, 0)
      XCTAssertEqual(background.layer?.backgroundColor?.alpha, 0)
      XCTAssertNil(title.layer?.animation(forKey: "radius.project-hover.position"))
      header.mouseEntered(with: try hoverEvent(for: header))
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
            if hovered { header.mouseEntered(with: try hoverEvent(for: header)) }
            else { header.mouseExited(with: try hoverEvent(for: header, entered: false)) }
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
