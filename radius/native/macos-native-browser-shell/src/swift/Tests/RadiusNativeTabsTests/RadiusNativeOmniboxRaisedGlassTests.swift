import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeOmniboxRaisedGlassTests: XCTestCase {
  private let card = CGRect(x: 24, y: 0, width: 720, height: 216)

  private func surface(_ paint: RadiusNativeOmniboxPanelPaintView) throws -> RadiusNativeTabSelectionSurface {
    try XCTUnwrap(paint.subviews.compactMap { $0 as? RadiusNativeTabSelectionSurface }.first,
      "The command palette should share the selected-tab raised glass finish")
  }

  func testPaletteUsesTheSharedRaisedFinishOverOneLiveMaterial() throws {
    let paint = RadiusNativeOmniboxPanelPaintView(frame: .init(x: 0, y: 0, width: 768, height: 280))
    for dark in [false, true, false] {
      let theme = RadiusNativeOmniboxPanelTheme(dark: dark, commandPalette: true)
      paint.update(card: card, theme: theme, increasedContrast: false)
      paint.layoutSubtreeIfNeeded()
      let raised = try surface(paint)
      XCTAssertFalse(raised.isHidden)
      XCTAssertEqual(raised.frame, card)
      let expected = RadiusNativeTabSelectionPaint.resolve(dark: dark,
        reduceTransparency: false, increaseContrast: false, appearance: .radiusDefaults, style: .floatingPanel)
      let gradients = (raised.layer?.sublayers ?? []).compactMap { $0 as? CAGradientLayer }
      XCTAssertEqual(gradients.count, 3)
      XCTAssertEqual(gradients[0].colors as? [CGColor], expected.fill.map(\.chromeCGColor))
      XCTAssertEqual(gradients[1].colors as? [CGColor], expected.bevel?.map(\.chromeCGColor))
      XCTAssertEqual(gradients[2].colors as? [CGColor], expected.rim.map(\.chromeCGColor))
      XCTAssertEqual(gradients[0].cornerRadius, theme.cornerRadius)
      XCTAssertEqual(theme.cornerRadius, 20)
      XCTAssertEqual((gradients[2].mask as? CAShapeLayer)?.lineWidth, 1.5)
      XCTAssertEqual(paint.subviews.filter { $0 is RadiusNativeGlassEffectView }.count, 1)
      XCTAssertNil(raised.hitTest(.init(x: 100, y: 60)))
      XCTAssertFalse(raised.isAccessibilityElement())
      XCTAssertNil(paint.hitTest(.init(x: 100, y: 60)))
    }
  }

  func testReuseResizeAndAccessibilityDoNotLeaveAnOldFinishBehind() throws {
    let paint = RadiusNativeOmniboxPanelPaintView(frame: .init(x: 0, y: 0, width: 768, height: 280))
    let theme = RadiusNativeOmniboxPanelTheme(dark: false, commandPalette: true)
    paint.update(card: card, theme: theme, increasedContrast: false)
    let raised = try surface(paint)
    let layers = raised.layer?.sublayers
    for (reduced, contrast) in [(true, false), (false, true), (true, true), (false, false)] {
      let smaller = CGRect(x: 24, y: 0, width: 360, height: 120)
      paint.update(card: smaller, theme: theme, increasedContrast: contrast, reduceTransparency: reduced)
      paint.layoutSubtreeIfNeeded()
      XCTAssertTrue(try surface(paint) === raised)
      XCTAssertEqual(raised.layer?.sublayers, layers)
      XCTAssertEqual(raised.frame, smaller)
      let fill = try XCTUnwrap(layers?.compactMap { $0 as? CAGradientLayer }.first)
      XCTAssertEqual(try XCTUnwrap(fill.colors as? [CGColor]).allSatisfy { $0.alpha == 1 }, reduced || contrast)
      let bevel = try XCTUnwrap(layers?.first { $0.name == "radius.surface.inner-bevel" })
      XCTAssertEqual(bevel.isHidden, reduced || contrast)
    }
    paint.reset()
    XCTAssertTrue(raised.isHidden)
    paint.update(card: card, theme: .init(dark: false), increasedContrast: false)
    XCTAssertTrue(raised.isHidden, "Inline address-bar styling is not changed by this request")
    paint.update(card: card, theme: theme, increasedContrast: false)
    XCTAssertFalse(raised.isHidden)
  }

  func testPanelBevelHasFixedOpticalDepthAcrossSizesAndDoesNotChangeTabStyling() throws {
    for dark in [false, true] {
      let tabPaint = RadiusNativeTabSelectionPaint.resolve(dark: dark,
        reduceTransparency: false, increaseContrast: false, appearance: .radiusDefaults)
      let panelPaint = RadiusNativeTabSelectionPaint.resolve(dark: dark,
        reduceTransparency: false, increaseContrast: false, appearance: .radiusDefaults, style: .floatingPanel)
      XCTAssertNil(tabPaint.bevel)
      XCTAssertEqual(tabPaint.rimWidth, 1)
      XCTAssertGreaterThan(panelPaint.rimWidth, tabPaint.rimWidth)
      XCTAssertGreaterThan(panelPaint.shadows[1].blur, tabPaint.shadows[1].blur)
      XCTAssertEqual(RadiusNativeOmniboxPanelTheme(dark: dark).cornerRadius, 18,
        "Inline omnibox corner geometry is unchanged")
      let raised = RadiusNativeTabSelectionSurface(frame: .zero)
      raised.configure(selected: true, dark: dark, cornerRadius: 20,
        appearance: .radiusDefaults, style: .floatingPanel)
      raised.applyEnvironment(reduceTransparency: false, increaseContrast: false)
      for size in [CGSize(width: 320, height: 72), CGSize(width: 720, height: 456)] {
        raised.frame.size = size
        raised.layoutSubtreeIfNeeded()
        let bevel = try XCTUnwrap(raised.layer?.sublayers?.first { $0.name == "radius.surface.inner-bevel" } as? CAGradientLayer)
        XCTAssertEqual(bevel.frame, raised.bounds.insetBy(dx: 1.5, dy: 1.5))
        XCTAssertEqual(bevel.cornerRadius, 18.5)
        let stops = try XCTUnwrap(bevel.locations)
        XCTAssertEqual(stops[1].doubleValue * bevel.bounds.height, 6, accuracy: 0.0001)
        XCTAssertEqual((1 - stops[2].doubleValue) * bevel.bounds.height, 4, accuracy: 0.0001)
        XCTAssertTrue((raised.layer?.sublayers ?? []).allSatisfy { $0.animationKeys()?.isEmpty ?? true })
      }
      raised.configure(selected: true, dark: dark, cornerRadius: 12, appearance: .radiusDefaults)
      XCTAssertTrue(try XCTUnwrap(raised.layer?.sublayers?.first { $0.name == "radius.surface.inner-bevel" }).isHidden)
    }
  }

  func testRaisedFinishSharesTheExisting80msRevealAndSettlesOnDismiss() throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 800, height: 400),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let paint = RadiusNativeOmniboxPanelPaintView(frame: .init(x: 0, y: 0, width: 768, height: 280))
    window.contentView?.addSubview(paint)
    paint.update(card: card, theme: .init(dark: false, commandPalette: true), increasedContrast: false)
    let raised = try surface(paint)
    raised.layer?.speed = 0
    paint.reveal(reducedMotion: false)
    let animation = try XCTUnwrap(raised.layer?.animation(forKey: "radius.omnibox.reveal") as? CABasicAnimation)
    XCTAssertEqual(animation.keyPath, "opacity")
    XCTAssertEqual(animation.duration, RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1000)
    paint.reveal(reducedMotion: true)
    XCTAssertNil(raised.layer?.animation(forKey: "radius.omnibox.reveal"))
    paint.reveal(reducedMotion: false)
    paint.reset()
    XCTAssertNil(raised.layer?.animation(forKey: "radius.omnibox.reveal"))
    XCTAssertTrue(raised.isHidden)
    XCTAssertFalse(window.isVisible)
  }

  private final class Canvas: NSView {
    override var isFlipped: Bool { true }
  }

  func testRealPaletteKeepsTextKeyboardAndPointerTargetsAboveTheRaisedPaint() throws {
    for dark in [false, true] {
      for width: CGFloat in [360, 720] {
        let window = NSWindow(contentRect: .init(x: 0, y: 0, width: width + 80, height: 320),
          styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        defer { window.close() }
        let canvas = Canvas(frame: .init(x: 0, y: 0, width: width + 80, height: 320))
        canvas.wantsLayer = true
        canvas.layer?.backgroundColor = (dark
          ? NSColor(srgbRed: 0.16, green: 0.17, blue: 0.19, alpha: 1)
          : NSColor(srgbRed: 0.68, green: 0.68, blue: 0.73, alpha: 1)).cgColor
        canvas.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        window.contentView = canvas
        let editor = RadiusNativeOmniboxEditorView(frame: .zero)
        editor.commandPalette = true
        canvas.addSubview(editor)
        defer { editor.dismissActiveSession() }
        let actions: [RadiusNativeOmniboxSuggestion] = [
          .init(id: "terminal", title: "New Terminal", paletteAction: "new-terminal", type: "radius-action"),
          .init(id: "chat", title: "New Chat", paletteAction: "new-chat", type: "radius-action"),
          .init(id: "contact", title: "Contact the team", paletteAction: "contact-team", type: "radius-action"),
        ]
        var responses: [RadiusNativeOmniboxResponse] = []
        XCTAssertTrue(editor.show(request: .init(promptId: "raised", targetTabId: 1,
          sourceNativeLayoutRevision: 1, anchorRect: .init(x: 40, y: 30, width: Double(width), height: 456),
          initialValue: "", placeholder: "Search or Enter URL…", appearance: dark ? "dark" : "light",
          suggestions: actions, defaultActions: actions), onInput: { _ in }, onResolve: { responses.append($0) }))
        canvas.layoutSubtreeIfNeeded()
        func descendants(_ view: NSView) -> [NSView] { view.subviews.flatMap { [$0] + descendants($0) } }
        let paint = try XCTUnwrap(descendants(editor).compactMap { $0 as? RadiusNativeOmniboxPanelPaintView }.first)
        paint.settle()
        let raised = try surface(paint)
        XCTAssertFalse(raised.isHidden)
        XCTAssertTrue(editor.debugTextFieldIsFirstResponder)
        for action in actions {
          let row = try XCTUnwrap(descendants(editor).first { $0.accessibilityLabel() == action.title })
          XCTAssertEqual(row.layer?.cornerRadius, RadiusNativeOmniboxPanelLayout.paletteRowCornerRadius)
          XCTAssertEqual(RadiusNativeOmniboxPanelLayout.paletteRowCornerRadius, 12)
          let center = canvas.convert(.init(x: row.bounds.midX, y: row.bounds.midY), from: row)
          let hit = try XCTUnwrap(canvas.hitTest(center))
          raised.isHidden = true
          XCTAssertTrue(canvas.hitTest(center) === hit, "Decoration must not change the existing pointer target")
          raised.isHidden = false
          XCTAssertFalse(hit === raised || hit.isDescendant(of: raised))
          XCTAssertTrue(row.hitTest(row.superview!.convert(center, from: canvas)) === row)
          let label = try XCTUnwrap(row.subviews.compactMap { $0 as? NSTextField }.first {
            $0.stringValue == action.title
          })
          XCTAssertGreaterThanOrEqual(label.frame.width, label.fittingSize.width)
        }
        if let directory = ProcessInfo.processInfo.environment["RADIUS_RAISED_PALETTE_IMAGES"] {
          try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
          for scale in [1, 2] {
            let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil,
              pixelsWide: Int(canvas.bounds.width) * scale, pixelsHigh: Int(canvas.bounds.height) * scale,
              bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
              colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
            bitmap.size = canvas.bounds.size
            canvas.cacheDisplay(in: canvas.bounds, to: bitmap)
            try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to:
              URL(fileURLWithPath: directory).appendingPathComponent("palette-\(dark ? "dark" : "light")-\(Int(width))-\(scale)x.png"))
          }
        }
        editor.debugReplaceText("hello")
        XCTAssertEqual(editor.debugTextValue, "hello")
        editor.debugReplaceText("")
        XCTAssertEqual(editor.debugSuggestionCount, 3)
        editor.debugMoveSelection(by: 1)
        XCTAssertTrue(editor.debugTextFieldIsFirstResponder)
        XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.insertNewline(_:))))
        XCTAssertEqual(responses.count, 1)
        XCTAssertEqual(responses.first?.selectedSuggestion?.id, "chat")
        XCTAssertFalse(window.isVisible)
      }
    }
  }
}
