import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeOmniboxSelectionHighlightTests: XCTestCase {
  private func descendants(_ view: NSView) -> [NSView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }

  private func window() -> NSWindow {
    _ = NSApplication.shared
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 850, height: 600),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    return window
  }

  func testGlidesOnTheTabClockIn80msAndRetargetsFromItsCurrentFrame() {
    let window = window()
    defer { window.close() }
    var time = 0.0
    let clock = RadiusRowAnimationClock(now: { time }, automaticallyDriven: false)
    let highlight = RadiusNativeOmniboxSelectionHighlight(rowClock: clock)
    window.contentView?.addSubview(highlight)
    func move(_ y: CGFloat, reduced: Bool = false, animated: Bool = true) {
      highlight.update(frame: .init(x: 0, y: y, width: 300, height: 44),
        color: NSColor.blue.withAlphaComponent(0.38).cgColor, borderColor: NSColor.blue.cgColor,
        borderWidth: 0, animated: animated, reducedMotion: reduced)
    }
    move(0)
    XCTAssertEqual(clock.activeCount, 0, "First presentation does not fly in from another row")
    move(96)
    XCTAssertEqual(highlight.frame.minY, 0)
    XCTAssertEqual(clock.activeCount, 1)
    time = 0.02; clock.advance()
    let intermediate = highlight.frame
    XCTAssertGreaterThan(intermediate.minY, 0)
    XCTAssertLessThan(intermediate.minY, 96)
    move(48)
    XCTAssertEqual(highlight.frame, intermediate, "Retarget without jumping back to the old row")
    XCTAssertEqual(clock.activeCount, 1, "Rapid input never leaves multiple highlights or timers")
    time = 0.04; clock.advance()
    XCTAssertLessThan(highlight.frame.minY, intermediate.minY)
    move(48, animated: false)
    XCTAssertEqual(clock.activeCount, 1, "Metadata/layout refresh preserves an in-flight glide")
    time = 0.100001; clock.advance()
    XCTAssertEqual(highlight.frame.minY, 48)
    XCTAssertEqual(clock.activeCount, 0, "The glide ends at the shared 80 ms duration")
    XCTAssertEqual(RadiusNativeMotionConfiguration.interactionDurationMilliseconds, 80)
    XCTAssertNil(highlight.hitTest(.zero))
    XCTAssertFalse(highlight.isAccessibilityElement())
    XCTAssertFalse(window.isVisible)
  }

  func testReducedMotionDismissalAndDetachmentSettleWithoutStaleAnimation() {
    let window = window()
    defer { window.close() }
    var time = 0.0
    let clock = RadiusRowAnimationClock(now: { time }, automaticallyDriven: false)
    let highlight = RadiusNativeOmniboxSelectionHighlight(rowClock: clock)
    window.contentView?.addSubview(highlight)
    func move(_ y: CGFloat, reduced: Bool = false) {
      highlight.update(frame: .init(x: 0, y: y, width: 300, height: 44),
        color: NSColor.blue.cgColor, borderColor: NSColor.white.cgColor, borderWidth: 1,
        animated: true, reducedMotion: reduced)
    }
    move(0); move(96)
    time = 0.02; clock.advance()
    move(96, reduced: true)
    XCTAssertEqual(highlight.frame.minY, 96)
    XCTAssertEqual(clock.activeCount, 0)
    XCTAssertEqual(highlight.layer?.borderWidth, 1)
    move(0)
    highlight.reset()
    XCTAssertTrue(highlight.isHidden)
    XCTAssertEqual(clock.activeCount, 0)
    move(48)
    XCTAssertEqual(highlight.frame.minY, 48, "Reopening has no travel from a previous session")
    XCTAssertEqual(clock.activeCount, 0)
    move(96)
    highlight.removeFromSuperview()
    XCTAssertTrue(highlight.isHidden)
    XCTAssertEqual(clock.activeCount, 0)
  }

  func testActionsAndSearchGlideWithoutMovingRowsDelayingInputOrStealingFocus() throws {
    try XCTSkipIf(NSWorkspace.shared.accessibilityDisplayShouldReduceMotion)
    for palette in [false, true] {
      for actionsMode in [false, true] {
        for dark in [false, true] {
          let window = window()
          defer { window.close() }
          var time = 0.0
          let clock = RadiusRowAnimationClock(now: { time }, automaticallyDriven: false)
          let editor = RadiusNativeOmniboxEditorView(frame: .zero, selectionClock: clock)
          editor.commandPalette = palette
          window.contentView?.addSubview(editor)
          defer { editor.dismissActiveSession() }
          let items: [RadiusNativeOmniboxSuggestion] = (0..<4).map { index in
            actionsMode
              ? .init(id: "row-\(index)", title: "Action \(index)", type: "radius-command", actionId: "action.\(index)")
              : .init(id: "row-\(index)", title: "Result \(index)", url: "https://example.test/\(index)")
          }
          var events: [RadiusNativeOmniboxInputEvent] = []
          let request = RadiusNativeOmniboxShowRequest(promptId: "glide",
            anchorRect: .init(x: 40, y: 60, width: 720, height: 456), initialValue: actionsMode ? "" : "test",
            appearance: dark ? "dark" : "light", suggestions: actionsMode ? [] : items,
            actions: actionsMode ? items : [], actionsTabEnabled: true, initialActionsMode: actionsMode)
          XCTAssertTrue(editor.show(request: request, onInput: { events.append($0) }, onResolve: { _ in }))
          if !actionsMode {
            editor.debugReplaceText("test")
            XCTAssertTrue(editor.update(.init(suggestions: items)))
          }
          let rows = descendants(editor).filter { !$0.isHidden && $0.accessibilityIdentifier().hasPrefix("radius.omnibar.suggestion.") }
          XCTAssertEqual(rows.count, 4)
          guard rows.count == 4 else { return }
          let highlight = try XCTUnwrap(descendants(editor).compactMap { $0 as? RadiusNativeOmniboxSelectionHighlight }.first)
          func hover(_ index: Int) throws {
            let row = rows[index]
            let point = row.convert(CGPoint(x: 30, y: row.bounds.midY), to: nil)
            row.mouseMoved(with: try XCTUnwrap(NSEvent.mouseEvent(with: .mouseMoved, location: point,
              modifierFlags: [], timestamp: time, windowNumber: window.windowNumber, context: nil,
              eventNumber: 1, clickCount: 0, pressure: 0)))
          }
          try hover(0)
          let frames = rows.map(\.frame)
          XCTAssertEqual(highlight.frame, frames[0])
          try hover(2)
          XCTAssertEqual(editor.debugSelectedIndex, 2, "Selection is immediate, never delayed by motion")
          XCTAssertEqual(events.last?.selectedSuggestion?.id, "row-2")
          XCTAssertEqual(highlight.frame, frames[0])
          XCTAssertEqual(clock.activeCount, 1)
          time = 0.02; clock.advance()
          XCTAssertGreaterThan(highlight.frame.minY, frames[0].minY)
          XCTAssertLessThan(highlight.frame.minY, frames[2].minY)
          try capture(editor, name: "\(palette)-\(actionsMode)-\(dark)-20ms")
          let midway = highlight.frame
          editor.debugMoveSelection(by: -1)
          XCTAssertEqual(editor.debugSelectedIndex, 1)
          XCTAssertEqual(highlight.frame, midway)
          XCTAssertTrue(editor.debugTextFieldIsFirstResponder)
          time = 0.100001; clock.advance()
          XCTAssertEqual(highlight.frame, frames[1])
          XCTAssertEqual(clock.activeCount, 0)
          try capture(editor, name: "\(palette)-\(actionsMode)-\(dark)-settled")
          XCTAssertEqual(rows.map(\.frame), frames)
          XCTAssertTrue(rows.allSatisfy { $0.layer?.backgroundColor?.alpha == 0 })
          let list = try XCTUnwrap(highlight.superview)
          XCTAssertEqual((list.accessibilityChildren() as? [NSView])?.count, 4)
          XCTAssertFalse(list.accessibilityChildren()?.contains { ($0 as? NSView) === highlight } ?? true)
          XCTAssertNil(highlight.hitTest(.zero))
          editor.debugReplaceText("nothing-matches")
          XCTAssertTrue(editor.debugTextValue.contains("nothing-matches"))
          XCTAssertTrue(editor.debugTextFieldIsFirstResponder)
          editor.dismissActiveSession()
          XCTAssertTrue(highlight.isHidden)
          XCTAssertEqual(clock.activeCount, 0)
          XCTAssertFalse(window.isVisible)
        }
      }
    }
  }

  private func capture(_ editor: NSView, name: String) throws {
    guard let directory = ProcessInfo.processInfo.environment["RADIUS_SELECTION_GLIDE_RENDER_DIR"] else { return }
    let bitmap = try XCTUnwrap(editor.bitmapImageRepForCachingDisplay(in: editor.bounds))
    editor.cacheDisplay(in: editor.bounds, to: bitmap)
    try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
      .write(to: URL(fileURLWithPath: directory).appendingPathComponent(name + ".png"))
  }
}
