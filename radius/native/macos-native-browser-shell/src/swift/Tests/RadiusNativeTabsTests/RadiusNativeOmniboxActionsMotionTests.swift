import AppKit
import QuartzCore
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeOmniboxActionsMotionTests: XCTestCase {
  private let key = RadiusNativeOmniboxActionsMotion.key
  private let card = CGRect(x: 24, y: 0, width: 720, height: 264)
  private let accent = RadiusNativeRGBA(red: 0.56, green: 0.55, blue: 1, alpha: 1)
  private var fromSearch: RadiusNativeOmniboxActionsTransition { .init(wasActions: false, scale: 1, glow: .init()) }
  private func glow(in paint: RadiusNativeOmniboxPanelPaintView) throws -> RadiusNativeOmniboxGlowView {
    try XCTUnwrap(paint.subviews.compactMap { $0 as? RadiusNativeOmniboxGlowView }.first)
  }
  private var actions: [RadiusNativeOmniboxSuggestion] { [
    .init(id: "close", title: "Close Tab", type: "radius-command", affordance: "⌘W", actionId: "tabs.close"),
    .init(id: "restore", title: "Reopen Closed Tab", type: "radius-command", affordance: "⇧⌘T", actionId: "tabs.reopen-closed"),
    .init(id: "next", title: "Next Tab", type: "radius-command", affordance: "⇧⌘]", actionId: "tabs.next"),
    .init(id: "previous", title: "Previous Tab", type: "radius-command", affordance: "⇧⌘[", actionId: "tabs.previous"),
  ] }

  private final class Canvas: NSView { override var isFlipped: Bool { true } }

  private func makeEditor(accent: String = "#8F8DFF", dark: Bool = false, width: Double = 720,
    initialActionsMode: Bool = false, palette: Bool = true)
    throws -> (NSWindow, RadiusNativeOmniboxEditorView, RadiusNativeOmniboxPanelPaintView) {
    let rect = CGRect(x: 0, y: 0, width: width + 128, height: 420)
    let window = NSWindow(contentRect: rect, styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let canvas = Canvas(frame: rect)
    canvas.wantsLayer = true
    canvas.layer?.backgroundColor = NSColor(white: dark ? 0.15 : 0.87, alpha: 1).cgColor
    canvas.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    window.contentView = canvas
    let editor = RadiusNativeOmniboxEditorView(frame: .zero)
    editor.commandPalette = palette
    canvas.addSubview(editor)
    XCTAssertTrue(editor.show(request: .init(promptId: "motion",
      anchorRect: .init(x: 64, y: 48, width: width, height: 456), initialValue: "",
      accentColor: accent, appearance: dark ? "dark" : "light", actions: actions,
      actionsTabEnabled: true, initialActionsMode: initialActionsMode), onInput: { _ in }, onResolve: { _ in }))
    let paint = try XCTUnwrap(editor.subviews.compactMap { $0 as? RadiusNativeOmniboxPanelPaintView }.first)
    return (window, editor, paint)
  }

  private func enter(_ editor: RadiusNativeOmniboxEditorView) {
    XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.insertTab(_:))))
    XCTAssertTrue(editor.debugTextFieldIsFirstResponder)
  }

  func testSlower220msBounceKeepsCardCenterFixedInBothDirections() throws {
    for width: CGFloat in [320, 720] {
      let bounds = CGRect(x: 0, y: 0, width: width + 48, height: 328)
      let card = CGRect(x: 24, y: 0, width: width, height: 264)
      for anchor in [CGPoint.zero, CGPoint(x: 0.5, y: 0.5), CGPoint(x: 0, y: 1)] {
        for entering in [false, true] {
          let animation = RadiusNativeOmniboxActionsMotion.animation(card: card, bounds: bounds, anchorPoint: anchor, entering: entering)
          XCTAssertEqual(animation.duration, RadiusNativeOmniboxActionsMotion.duration)
          XCTAssertEqual(animation.duration, 0.22)
          XCTAssertGreaterThan(animation.duration, RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000)
          XCTAssertEqual(animation.keyPath, "transform")
          XCTAssertEqual(animation.keyTimes, [0, 0.2, 0.55, 1])
          XCTAssertTrue(animation.isRemovedOnCompletion)
          XCTAssertEqual(animation.repeatCount, 0)
          let values = try XCTUnwrap(animation.values as? [NSValue]).map(\.caTransform3DValue)
          XCTAssertTrue(CATransform3DIsIdentity(try XCTUnwrap(values.first)))
          XCTAssertTrue(CATransform3DIsIdentity(try XCTUnwrap(values.last)))
          XCTAssertEqual(values[1].m11 < 1, entering)
          XCTAssertEqual(values[2].m11 > 1, entering)
          for transform in values {
            XCTAssertEqual(transform.m11, transform.m22)
            XCTAssertLessThanOrEqual(abs(transform.m11 - 1), 0.009)
            let cx = card.midX - bounds.width * anchor.x
            let cy = card.midY - bounds.height * anchor.y
            XCTAssertEqual(cx * transform.m11 + transform.m41, cx, accuracy: 0.0001)
            XCTAssertEqual(cy * transform.m22 + transform.m42, cy, accuracy: 0.0001)
          }
        }
      }
    }
  }

  func testWholePaletteReducedMotionAndResetCancelWithoutChangingModelGeometry() throws {
    let (window, editor, paint) = try makeEditor(initialActionsMode: true)
    defer { editor.dismissActiveSession(); window.close() }
    let motionLayer = try XCTUnwrap(editor.layer)
    motionLayer.speed = 0
    let frame = editor.frame
    paint.animateActionsTransition(from: fromSearch, reducedMotion: false)
    XCTAssertNotNil(motionLayer.animation(forKey: key))
    XCTAssertNil(paint.layer?.animation(forKey: key), "Paint must not receive a second scale")
    XCTAssertTrue(CATransform3DIsIdentity(motionLayer.transform))
    XCTAssertEqual(editor.frame, frame)
    paint.animateActionsTransition(from: fromSearch, reducedMotion: true)
    XCTAssertNil(motionLayer.animation(forKey: key))
    XCTAssertGreaterThan(try glow(in: paint).glowLayer.shadowOpacity, 0, "Reduced Motion keeps the static themed shadow")
    XCTAssertNil(try glow(in: paint).glowLayer.animation(forKey: RadiusNativeOmniboxGlowView.animationKey))
    paint.animateActionsTransition(from: fromSearch, reducedMotion: false)
    paint.reset()
    XCTAssertNil(motionLayer.animation(forKey: key))
    XCTAssertEqual(try glow(in: paint).glowLayer.shadowOpacity, 0)
    paint.animateActionsTransition(from: fromSearch, reducedMotion: false)
    XCTAssertNil(motionLayer.animation(forKey: key), "An unconfigured or dismissed surface cannot animate")
    XCTAssertFalse(window.isVisible)
  }

  func testTabScalesPaintControlsAndLiveFieldEditorTogetherAndSurvivesNoOpUpdates() throws {
    try XCTSkipIf(NSWorkspace.shared.accessibilityDisplayShouldReduceMotion)
    for palette in [false, true] {
      let (window, editor, paint) = try makeEditor(palette: palette)
      defer { editor.dismissActiveSession(); window.close() }
      let motionLayer = try XCTUnwrap(editor.layer)
      motionLayer.speed = 0
      XCTAssertNil(motionLayer.animation(forKey: key))
      paint.animateActionsTransition(from: fromSearch, reducedMotion: false)
      XCTAssertNil(motionLayer.animation(forKey: key), "Normal search never bounces")
      enter(editor)
      let original = try XCTUnwrap(motionLayer.animation(forKey: key)?.copy() as? CAAnimation)
      original.timeOffset = 0.031
      motionLayer.add(original, forKey: key)
      let diagnostics = editor.debugDiagnostics()
      XCTAssertTrue(editor.reanchor(anchorRect: .init(x: 64, y: 48, width: 720, height: 456),
        accentColor: "#8F8DFF", appearance: "light"))
      XCTAssertTrue(editor.update(.init(suggestions: [], actions: actions)))
      editor.debugMoveSelection(by: 1)
      editor.debugReplaceText("tab") // All four rows still match; no geometry change.
      XCTAssertEqual(motionLayer.animation(forKey: key)?.timeOffset, 0.031,
        "Unchanged native layout and action results must not cancel or replay the entry")
      XCTAssertEqual(editor.debugDiagnostics().textFieldFrame, diagnostics.textFieldFrame)
      XCTAssertEqual(editor.debugDiagnostics().editorFrame, diagnostics.editorFrame)
      XCTAssertTrue(editor.debugTextFieldIsFirstResponder)
      let controls = try XCTUnwrap(editor.subviews.first { $0 !== paint })
      let fieldEditor = try XCTUnwrap(window.firstResponder as? NSTextView)
      XCTAssertTrue(fieldEditor.isFieldEditor)
      XCTAssertTrue(fieldEditor.isDescendant(of: editor), "The live caret and input must share the palette's scale")
      XCTAssertTrue(paint.actionsMotionHost === editor)
      XCTAssertTrue(paint.superview === editor)
      XCTAssertTrue(controls.superview === editor)
      XCTAssertNil(paint.layer?.animation(forKey: key), "No independent background bounce")
      XCTAssertTrue(CATransform3DIsIdentity(try XCTUnwrap(controls.layer).transform))
      XCTAssertNil(controls.layer?.animation(forKey: key), "Controls inherit one scale, never a second pulse")
      let center = controls.convert(CGPoint(x: controls.bounds.midX, y: 30), to: editor.superview)
      let hit = try XCTUnwrap(editor.superview?.hitTest(center))
      XCTAssertFalse(hit === paint || hit.isDescendant(of: paint))
      enter(editor) // Tab back to ordinary search.
      XCTAssertNotNil(motionLayer.animation(forKey: key), "Leaving Actions bounces too")
      XCTAssertEqual(try glow(in: paint).glowLayer.shadowOpacity, 0, "The exit halo fades to zero")
      XCTAssertEqual(paint.subviews.first?.frame.minY, 0, "Normal search restores its neutral shadow geometry")
      XCTAssertFalse(window.isVisible)
    }
  }

  func testRapidTogglesAndEscapeAnimateWhileResizeThemeAndDismissSettle() throws {
    try XCTSkipIf(NSWorkspace.shared.accessibilityDisplayShouldReduceMotion)
    let (window, editor, _) = try makeEditor()
    defer { window.close() }
    let motionLayer = try XCTUnwrap(editor.layer)
    motionLayer.speed = 0
    for _ in 0..<4 {
      enter(editor)
      XCTAssertEqual(motionLayer.animationKeys()?.filter { $0 == key }.count, 1)
      enter(editor)
      XCTAssertEqual(motionLayer.animationKeys()?.filter { $0 == key }.count, 1)
    }
    enter(editor)
    editor.debugReplaceText("close")
    XCTAssertNil(motionLayer.animation(forKey: key), "Filtering to a smaller box settles the palette")
    XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.cancelOperation(_:))))
    XCTAssertNotNil(motionLayer.animation(forKey: key), "Escape back to search uses the same mode transition")
    enter(editor)
    XCTAssertNotNil(motionLayer.animation(forKey: key))
    XCTAssertTrue(editor.reanchor(anchorRect: .init(x: 64, y: 48, width: 360, height: 456),
      accentColor: "#8F8DFF", appearance: "light"))
    XCTAssertNil(motionLayer.animation(forKey: key))
    enter(editor); enter(editor)
    XCTAssertNotNil(motionLayer.animation(forKey: key))
    XCTAssertTrue(editor.reanchor(anchorRect: .init(x: 64, y: 48, width: 360, height: 456),
      accentColor: "#348A70", appearance: "dark"))
    XCTAssertNil(motionLayer.animation(forKey: key))
    enter(editor); enter(editor)
    XCTAssertNotNil(motionLayer.animation(forKey: key))
    editor.dismissActiveSession()
    XCTAssertNil(motionLayer.animation(forKey: key))
    XCTAssertTrue(editor.isHidden)
    XCTAssertFalse(window.isVisible)
  }

  func testThemeHaloKeepsItsHueAndMasksOutTheGlassCardWithRoomForThePeakBloom() throws {
    for dark in [false, true] {
      let theme = RadiusNativeOmniboxPanelTheme(dark: dark, commandPalette: true, actionsAccent: accent)
      XCTAssertEqual(theme.shadow.red, accent.red)
      XCTAssertEqual(theme.shadow.green, accent.green)
      XCTAssertEqual(theme.shadow.blue, accent.blue)
      XCTAssertEqual(theme.shadow.alpha, dark ? 0.44 : 0.32)
      XCTAssertEqual(RadiusNativeOmniboxPanelTheme(dark: dark, commandPalette: true).shadow,
        .black.withAlpha(0.28))
      let paint = RadiusNativeOmniboxPanelPaintView(frame: .init(x: 0, y: 0, width: 768, height: 328))
      paint.update(card: card, theme: theme, increasedContrast: false)
      let halo = try glow(in: paint)
      XCTAssertEqual(halo.frame, card.insetBy(dx: -80, dy: -80))
      XCTAssertGreaterThan(RadiusNativeOmniboxGlowView.gutter,
        RadiusNativeOmniboxGlowView.peakRadius * 1.5 + RadiusNativeOmniboxGlowView.peakSpread)
      XCTAssertEqual(halo.glowLayer.shadowColor, accent.chromeCGColor)
      XCTAssertEqual(halo.glowLayer.shadowOpacity, Float(theme.shadow.alpha))
      let mask = try XCTUnwrap(halo.layer?.mask as? CAShapeLayer)
      XCTAssertEqual(mask.fillRule, .evenOdd)
      let center = CGPoint(x: halo.bounds.midX, y: halo.bounds.midY)
      XCTAssertFalse(try XCTUnwrap(mask.path).contains(center, using: .evenOdd))
      XCTAssertTrue(try XCTUnwrap(mask.path).contains(CGPoint(x: 40, y: center.y), using: .evenOdd))
      XCTAssertNil(halo.hitTest(center))
    }
  }

  func testHaloBloomsBeyondItsRestingRadiusThenRetractsOnEntryAndFadesOnExit() throws {
    let (window, editor, paint) = try makeEditor()
    defer { editor.dismissActiveSession(); window.close() }
    let halo = try glow(in: paint)
    halo.glowLayer.speed = 0
    for entering in [true, false] {
      let previous = RadiusNativeOmniboxGlowState(radius: 35, spread: 2, opacity: 0.2)
      // Explicit starting values exercise an interrupted transition, not a new
      // animation from a hard-coded zero that would flash during rapid Tab.
      halo.update(card: card, theme: .init(dark: false, commandPalette: true, actionsAccent: entering ? accent : nil))
      halo.animate(from: previous, entering: entering)
      let group = try XCTUnwrap(halo.glowLayer.animation(forKey: RadiusNativeOmniboxGlowView.animationKey) as? CAAnimationGroup)
      XCTAssertEqual(group.duration, 0.22)
      XCTAssertTrue(group.isRemovedOnCompletion)
      let animations = try XCTUnwrap(group.animations as? [CAKeyframeAnimation])
      let radius = try XCTUnwrap(animations.first { $0.keyPath == "shadowRadius" })
      XCTAssertEqual(radius.values as? [CGFloat], [35, 44, 28])
      XCTAssertEqual(radius.keyTimes, [0, 0.55, 1])
      let paths = try XCTUnwrap(animations.first { $0.keyPath == "shadowPath" }?.values as? [CGPath])
      XCTAssertEqual(paths.map { $0.boundingBoxOfPath.width }, [card.width + 4, card.width + 12, card.width])
      let opacity = try XCTUnwrap(animations.first { $0.keyPath == "shadowOpacity" }?.values as? [Float])
      XCTAssertEqual(opacity.first, previous.opacity)
      XCTAssertEqual(opacity.last, entering ? Float(0.32) : 0)
      XCTAssertEqual(halo.glowLayer.shadowRadius, 28, "The model is always at its final resting value")
      halo.settle()
      XCTAssertNil(halo.glowLayer.animation(forKey: RadiusNativeOmniboxGlowView.animationKey))
    }
  }

  func testRealThemedPanelsKeepFocusAndRenderLightDarkAndNarrow() throws {
    for dark in [false, true] {
      for (name, accent, width) in [("lavender", "#8F8DFF", 720.0), ("green", "#348A70", 360.0)] {
        let (window, editor, paint) = try makeEditor(accent: accent, dark: dark, width: width)
        defer { editor.dismissActiveSession(); window.close() }
        enter(editor)
        paint.settle()
        let canvas = try XCTUnwrap(window.contentView)
        canvas.layoutSubtreeIfNeeded()
        if let directory = ProcessInfo.processInfo.environment["RADIUS_ACTIONS_MOTION_IMAGES"] {
          try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
          let bitmap = try XCTUnwrap(canvas.bitmapImageRepForCachingDisplay(in: canvas.bounds))
          canvas.cacheDisplay(in: canvas.bounds, to: bitmap)
          try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to:
            URL(fileURLWithPath: directory).appendingPathComponent("actions-shadow-\(name)-\(dark ? "dark" : "light").png"))
        }
        XCTAssertTrue(editor.debugTextFieldIsFirstResponder)
        XCTAssertFalse(window.isVisible)
      }
    }
  }
}
