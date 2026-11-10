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

  func testSelectionMovesImmediatelyAndResetsOnDismissalAndDetachment() {
    let window = window()
    defer { window.close() }
    let highlight = RadiusNativeOmniboxSelectionHighlight()
    window.contentView?.addSubview(highlight)
    func move(_ y: CGFloat) {
      let frame = CGRect(x: 0, y: y, width: 300, height: 44)
      highlight.update(frame: frame, color: NSColor.blue.cgColor,
        borderColor: NSColor.white.cgColor, borderWidth: 1)
      XCTAssertEqual(highlight.frame, frame)
      XCTAssertTrue(highlight.layer?.animationKeys()?.isEmpty ?? true)
    }
    move(0)
    move(96)
    move(48)
    XCTAssertEqual(highlight.layer?.borderWidth, 1)
    XCTAssertNil(highlight.hitTest(.zero))
    XCTAssertFalse(highlight.isAccessibilityElement())
    highlight.reset()
    XCTAssertTrue(highlight.isHidden)
    move(96)
    XCTAssertFalse(highlight.isHidden)
    highlight.removeFromSuperview()
    XCTAssertTrue(highlight.isHidden)
    XCTAssertFalse(window.isVisible)
  }

  func testActionsAndSearchSelectInstantlyWithMouseAndKeyboard() throws {
    for palette in [false, true] {
      for actionsMode in [false, true] {
        for dark in [false, true] {
          let window = window()
          defer { window.close() }
          let editor = RadiusNativeOmniboxEditorView(frame: .zero)
          editor.commandPalette = palette
          window.contentView?.addSubview(editor)
          defer { editor.dismissActiveSession() }
          let items: [RadiusNativeOmniboxSuggestion] = (0..<4).map { index in
            actionsMode
              ? .init(id: "row-\(index)", title: "Action \(index)", type: "radius-command", actionId: "action.\(index)")
              : .init(id: "row-\(index)", title: "Result \(index)", url: "https://example.test/\(index)")
          }
          var events: [RadiusNativeOmniboxInputEvent] = []
          let request = RadiusNativeOmniboxShowRequest(promptId: "instant-selection",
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
          func hover(_ index: Int, x: CGFloat = 30) throws {
            let row = rows[index]
            let point = row.convert(CGPoint(x: x, y: row.bounds.midY), to: nil)
            row.mouseMoved(with: try XCTUnwrap(NSEvent.mouseEvent(with: .mouseMoved, location: point,
              modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber, context: nil,
              eventNumber: 1, clickCount: 0, pressure: 0)))
          }
          try hover(0)
          let frames = rows.map(\.frame)
          XCTAssertEqual(highlight.frame, frames[0])
          try hover(2)
          XCTAssertEqual(editor.debugSelectedIndex, 2, "Selection is immediate, never delayed by motion")
          XCTAssertEqual(events.last?.selectedSuggestion?.id, "row-2")
          XCTAssertEqual(highlight.frame, frames[2])
          for delta in [-1, 1, -1, -1, 1, 1] {
            editor.debugMoveSelection(by: delta)
            let index = try XCTUnwrap(editor.debugSelectedIndex)
            XCTAssertEqual(highlight.frame, frames[index], "Arrow keys move the highlight before returning")
            XCTAssertTrue(highlight.layer?.animationKeys()?.isEmpty ?? true)
            XCTAssertTrue(editor.debugTextFieldIsFirstResponder)
          }
          try hover(2, x: 31)
          XCTAssertEqual(highlight.frame, frames[2])
          try hover(3)
          XCTAssertEqual(highlight.frame, frames[3])
          try capture(editor, name: "\(palette)-\(actionsMode)-\(dark)-instant")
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
