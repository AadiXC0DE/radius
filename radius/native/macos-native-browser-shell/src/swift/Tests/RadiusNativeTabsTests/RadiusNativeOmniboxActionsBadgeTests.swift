import AppKit
import XCTest

@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeOmniboxActionsBadgeTests: XCTestCase {
  private func descendants(_ view: NSView) -> [NSView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }

  private func view(_ id: String, in editor: NSView) throws -> NSView {
    try XCTUnwrap(descendants(editor).first { $0.accessibilityIdentifier() == id })
  }

  private func makeEditor(accent: String = "#8F8DFF", dark: Bool = false,
    width: Double = 720, scope: RadiusNativeOmniboxScopeIdentity? = nil) throws -> (NSWindow, RadiusNativeOmniboxEditorView) {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 900, height: 650),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let editor = RadiusNativeOmniboxEditorView(frame: .zero)
    editor.commandPalette = true
    window.contentView?.addSubview(editor)
    let request = RadiusNativeOmniboxShowRequest(promptId: "badge",
      anchorRect: .init(x: 40, y: 40, width: width, height: 456), initialValue: "",
      accentColor: accent, appearance: dark ? "dark" : "light", scope: scope,
      actions: [
        .init(id: "close", title: "Close Tab", type: "radius-command", affordance: "⌘W", actionId: "tabs.close"),
        .init(id: "restore", title: "Reopen Closed Tab", type: "radius-command", actionId: "tabs.reopen-closed"),
        .init(id: "next", title: "Next Tab", type: "radius-command", actionId: "tabs.next"),
        .init(id: "previous", title: "Previous Tab", type: "radius-command", actionId: "tabs.previous"),
      ], actionsTabEnabled: true, initialActionsMode: scope == nil)
    XCTAssertTrue(editor.show(request: request, onInput: { _ in }, onResolve: { _ in }))
    editor.layoutSubtreeIfNeeded()
    return (window, editor)
  }

  func testBadgeUsesProfileAccentAndPaddedCapsuleWithNoSeparator() throws {
    for dark in [false, true] {
      for (name, accent) in [("lavender", "#8F8DFF"), ("terracotta", "#CB644B"), ("green", "#348A70")] {
        let (window, editor) = try makeEditor(accent: accent, dark: dark)
        defer { window.close() }
        let badge = try view("radius.omnibar.actions-badge", in: editor)
        let label = try XCTUnwrap(badge.subviews.compactMap { $0 as? NSTextField }.first)
        let input = try view("radius.omnibar.input", in: editor)
        XCTAssertFalse(badge.isHidden)
        XCTAssertEqual(badge.frame.height, 24)
        XCTAssertEqual(badge.layer?.cornerRadius, 12)
        XCTAssertGreaterThanOrEqual(badge.frame.width, 60)
        XCTAssertLessThanOrEqual(badge.frame.width, 72)
        XCTAssertEqual(label.frame.minX, RadiusNativeOmniboxActionsBadge.horizontalPadding)
        XCTAssertEqual(badge.bounds.maxX - label.frame.maxX, RadiusNativeOmniboxActionsBadge.horizontalPadding)
        XCTAssertGreaterThanOrEqual(label.frame.width, ceil(try XCTUnwrap(label.cell).cellSize.width),
          "The complete Actions label must fit without truncation")
        XCTAssertEqual(label.frame.midY, badge.bounds.midY, accuracy: 0.5)
        XCTAssertEqual(label.stringValue, "Actions")
        XCTAssertEqual(label.font, .systemFont(ofSize: 13, weight: .semibold))
        XCTAssertEqual(label.textColor, NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast ? NSColor.black : NSColor.white)
        XCTAssertEqual(input.frame.minX - badge.frame.maxX, 10)
        XCTAssertTrue(try view("radius.omnibar.scope-separator", in: editor).isHidden)
        XCTAssertTrue(try view("radius.omnibar.scope-label", in: editor).isHidden)
        equal(try XCTUnwrap(badge.layer?.backgroundColor), NSColor.radiusHex(accent, fallback: .black))
        XCTAssertNil(badge.hitTest(.init(x: 20, y: 12)), "The badge is not a mode-switch button")
        XCTAssertTrue(editor.debugTextFieldIsFirstResponder)
        try render(editor, name: "actions-badge-\(name)-\(dark ? "dark" : "light")")
        XCTAssertFalse(window.isVisible)
      }
    }
  }

  func testLiveThemeChangesRecolorAnOpenBadgeWithoutChangingQueryOrFocus() throws {
    let (window, editor) = try makeEditor()
    defer { window.close() }
    editor.debugReplaceText("tab")
    let badge = try view("radius.omnibar.actions-badge", in: editor)
    let input = try XCTUnwrap(try view("radius.omnibar.input", in: editor) as? NSTextField)
    let selection = input.currentEditor()?.selectedRange
    let frame = badge.frame
    XCTAssertTrue(editor.reanchor(anchorRect: .init(x: 40, y: 40, width: 720, height: 456),
      accentColor: "#CB644B", appearance: "dark"))
    equal(try XCTUnwrap(badge.layer?.backgroundColor), NSColor.radiusHex("#CB644B", fallback: .black))
    XCTAssertEqual(editor.debugTextValue, "tab")
    XCTAssertEqual(input.currentEditor()?.selectedRange, selection)
    XCTAssertEqual(badge.frame, frame)
    XCTAssertTrue(editor.debugTextFieldIsFirstResponder)
    XCTAssertTrue(editor.update(.init(appearance: "light", suggestions: [])))
    equal(try XCTUnwrap(badge.layer?.backgroundColor), NSColor.radiusHex("#CB644B", fallback: .black))
    XCTAssertEqual(editor.debugTextValue, "tab")
    XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.insertTab(_:))))
    XCTAssertTrue(badge.isHidden)
    XCTAssertEqual(input.frame.minX, 46)
    XCTAssertTrue(editor.debugPerformCommand(#selector(NSResponder.insertTab(_:))))
    XCTAssertFalse(badge.isHidden)
    XCTAssertEqual(badge.frame, frame)
  }

  func testKeywordScopesKeepTheirPlainLabelAndSeparator() throws {
    let (window, editor) = try makeEditor(scope: .init(keyword: "@tabs", label: "Tabs", placeholder: "Search tabs"))
    defer { window.close() }
    XCTAssertTrue(try view("radius.omnibar.actions-badge", in: editor).isHidden)
    XCTAssertFalse(try view("radius.omnibar.scope-separator", in: editor).isHidden)
    let scope = try view("radius.omnibar.scope-label", in: editor)
    let input = try view("radius.omnibar.input", in: editor)
    XCTAssertFalse(scope.isHidden)
    XCTAssertEqual(input.frame.minX - scope.frame.maxX, 27)
    XCTAssertNil(scope.layer?.backgroundColor)
  }

  func testNarrowMenuKeepsBadgeAndInputSeparate() throws {
    let (window, editor) = try makeEditor(width: 320)
    defer { window.close() }
    let badge = try view("radius.omnibar.actions-badge", in: editor)
    let input = try view("radius.omnibar.input", in: editor)
    XCTAssertEqual(input.frame.minX - badge.frame.maxX, 10)
    XCTAssertGreaterThan(input.frame.width, 170)
    XCTAssertEqual(try XCTUnwrap(input.superview).bounds.maxX - input.frame.maxX, 14)
    try render(editor, name: "actions-badge-narrow")
  }

  func testPaleThemesAndAccessibilityRetainLegibilityWithoutDecorativeTransparency() throws {
    let badge = RadiusNativeOmniboxActionsBadge(frame: .init(x: 0, y: 0, width: 68, height: 24))
    let label = try XCTUnwrap(badge.subviews.compactMap { $0 as? NSTextField }.first)
    for highContrast in [false, true] {
      for reduced in [false, true] {
        badge.update(title: "Actions", accent: .init(red: 0.97, green: 0.91, blue: 0.65),
          accessibility: .init(increasedContrast: highContrast, reduceMotion: true, reduceTransparency: reduced))
        XCTAssertEqual(label.textColor, .black)
        XCTAssertEqual(badge.layer?.backgroundColor?.alpha, 1)
        XCTAssertEqual(badge.layer?.shadowOpacity, highContrast || reduced ? 0 : 0.20)
      }
    }
  }

  private func equal(_ cgColor: CGColor, _ expected: NSColor, file: StaticString = #filePath, line: UInt = #line) {
    let color = NSColor(cgColor: cgColor)!.usingColorSpace(.sRGB)!
    let expected = expected.usingColorSpace(.sRGB)!
    XCTAssertEqual(color.redComponent, expected.redComponent, accuracy: 0.001, file: file, line: line)
    XCTAssertEqual(color.greenComponent, expected.greenComponent, accuracy: 0.001, file: file, line: line)
    XCTAssertEqual(color.blueComponent, expected.blueComponent, accuracy: 0.001, file: file, line: line)
  }

  private func render(_ view: NSView, name: String) throws {
    guard let directory = ProcessInfo.processInfo.environment["RADIUS_ACTIONS_BADGE_SCREENSHOT_DIR"] else { return }
    let bitmap = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
    view.cacheDisplay(in: view.bounds, to: bitmap)
    try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
      .write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
  }
}
