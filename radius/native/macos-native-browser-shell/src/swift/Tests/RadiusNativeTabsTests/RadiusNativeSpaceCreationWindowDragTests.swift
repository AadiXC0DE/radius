import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeSpaceCreationWindowDragTests: XCTestCase {
  private final class DragWindow: NSWindow {
    var reportsVisible = false
    var dragEvents: [NSEvent] = []
    override var isVisible: Bool { reportsVisible }
    var actuallyVisible: Bool { super.isVisible }
    override func performDrag(with event: NSEvent) { dragEvents.append(event) }
  }

  private func descendants(_ view: NSView) -> [NSView] { view.subviews.flatMap { [$0] + descendants($0) } }

  private func withDraft(height: CGFloat = 780,
    _ body: (RadiusNativeBrowserShellController, DragWindow, NSView,
      RadiusNativeSpaceCreationView, RadiusNativeSpaceCreationCanvasView, () -> [[String: Any]]) throws -> Void
  ) throws {
    _ = NSApplication.shared
    let window = DragWindow(contentRect: .init(x: 0, y: 0, width: 1000, height: height),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let content = try XCTUnwrap(window.contentView)
    let source = NSView(frame: content.bounds); content.addSubview(source)
    let suite = "SpaceCreationWindowDrag.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    let state = RadiusNativeBrowserShellState(shellId: suite,
      spaces: [.init(id: "work", name: "Work", color: "#7DAFEF", active: true)],
      spaceCreation: .init(profileId: "work", profiles: [.init(id: "work", name: "Default")]),
      activeTabId: 11, sidebarWidth: 320,
      singlePaneLayout: .init(enabled: true, targetWebContentsId: 11),
      tabs: [.init(tabId: 11, title: "Retained page", url: "https://page.test", active: true)])
    var intents: [[String: Any]] = []
    let controller = RadiusNativeBrowserShellController(sourceView: source, state: state,
      intentHandler: { intents.append($0) }, sidebarPreferenceStore: .init(defaults: defaults))
    controller.debugSetReducedMotion(true)
    XCTAssertTrue(controller.attach())
    let plus = try XCTUnwrap(descendants(content).first { $0 is RadiusNativeAddSpaceButton } as? NSButton)
    plus.sendAction(try XCTUnwrap(plus.action), to: plus.target)
    content.layoutSubtreeIfNeeded()
    let form = try XCTUnwrap(descendants(content).compactMap { $0 as? RadiusNativeSpaceCreationView }.first)
    let canvas = try XCTUnwrap(descendants(content).compactMap { $0 as? RadiusNativeSpaceCreationCanvasView }.first)
    window.reportsVisible = true
    defer {
      window.reportsVisible = false
      controller.detach(); window.close(); defaults.removePersistentDomain(forName: suite)
    }
    try body(controller, window, content, form, canvas, { intents })
    XCTAssertFalse(window.actuallyVisible, "Never show a window or move the user's pointer")
  }

  private func event(in view: NSView, at point: CGPoint? = nil,
    type: NSEvent.EventType = .leftMouseDown, flags: NSEvent.ModifierFlags = []) throws -> NSEvent {
    try XCTUnwrap(NSEvent.mouseEvent(with: type,
      location: view.convert(point ?? .init(x: view.bounds.midX, y: view.bounds.midY), to: nil),
      modifierFlags: flags, timestamp: 1, windowNumber: view.window!.windowNumber,
      context: nil, eventNumber: 1, clickCount: 1, pressure: 1))
  }

  private func hit(_ content: NSView, _ event: NSEvent) -> NSView? {
    content.hitTest(content.superview.map { $0.convert(event.locationInWindow, from: nil) }
      ?? content.convert(event.locationInWindow, from: nil))
  }

  func testDraftBackgroundArtworkAndLabelsHandOriginalPressToAppKit() throws {
    for height: CGFloat in [420, 780] {
      try withDraft(height: height) { _, window, content, form, canvas, intents in
        let draft = form.draftId, frames = [form.frame, canvas.frame], initialIntents = intents().count
        let top = RadiusNativeSpaceCreationLayout.topInset
        var targets: [(NSView, CGPoint)] = [(form, .init(x: 8, y: 8)),
          (form, .init(x: 8, y: form.createButton.frame.minY - 4)),
          (form, .init(x: form.bounds.midX, y: form.createButton.frame.maxY + 3)),
          (canvas, .init(x: canvas.bounds.midX, y: canvas.bounds.midY))]
        let document = try XCTUnwrap(form.bodyScroll.documentView)
        for y in [top + 24, top + 70, top + 116] {
          let point = CGPoint(x: document.bounds.midX, y: y)
          if document.visibleRect.contains(point) { targets.append((document, point)) }
        }
        for (view, point) in targets {
          let down = try event(in: view, at: point)
          let receiver = try XCTUnwrap(hit(content, down))
          let count = window.dragEvents.count
          XCTAssertTrue(receiver.acceptsFirstMouse(for: down))
          XCTAssertTrue(receiver.shouldDelayWindowOrdering(for: down))
          receiver.mouseDown(with: down)
          XCTAssertEqual(window.dragEvents.count, count + 1, "\(type(of: receiver)) should hand off background input")
          XCTAssertTrue(window.dragEvents.last === down, "AppKit receives the original mouseDown")
        }
        XCTAssertEqual(form.draftId, draft)
        XCTAssertEqual([form.frame, canvas.frame], frames)
        XCTAssertEqual(intents().count, initialIntents)
      }
    }
  }

  func testControlsFieldEditorAndScrollbarRemainExcludedFromWindowDragging() throws {
    try withDraft(height: 420) { _, window, content, form, canvas, _ in
      form.bodyScroll.autohidesScrollers = false
      content.layoutSubtreeIfNeeded()
      let controls: [NSView] = [form.nameField, form.profilePicker, form.themePicker,
        form.profileInfoButton, form.createButton, form.cancelButton]
        + [form.bodyScroll.verticalScroller].compactMap { $0 }
      for control in controls {
        control.scrollToVisible(control.bounds)
        content.layoutSubtreeIfNeeded()
        let down = try event(in: control)
        let receiver = try XCTUnwrap(hit(content, down))
        XCTAssertTrue(receiver === control || receiver.isDescendant(of: control), "Preserve \(type(of: control)) input")
        form.mouseDown(with: down); canvas.mouseDown(with: down)
        XCTAssertTrue(window.dragEvents.isEmpty, "Forwarded control events must never drag the window")
      }
      XCTAssertTrue(window.makeFirstResponder(form.nameField))
      let editor = try XCTUnwrap(form.nameField.currentEditor())
      let down = try event(in: form.nameField)
      XCTAssertTrue(hit(content, down) === editor)
      form.mouseDown(with: down)
      XCTAssertTrue(window.dragEvents.isEmpty, "Text-selection drags remain in the editor")
    }
  }

  func testDraftDragHonorsWindowPolicyOverlaysAndTeardown() throws {
    try withDraft { controller, window, content, form, canvas, _ in
      let down = try event(in: canvas)
      for type in [NSEvent.EventType.rightMouseDown, .leftMouseDragged, .leftMouseUp] {
        canvas.mouseDown(with: try event(in: canvas, type: type))
      }
      canvas.mouseDown(with: try event(in: canvas, flags: [.control]))
      window.isMovable = false; canvas.mouseDown(with: down); window.isMovable = true
      window.reportsVisible = false; canvas.mouseDown(with: down); window.reportsVisible = true
      let overlay = NSView(frame: canvas.convert(canvas.bounds, to: content))
      content.addSubview(overlay, positioned: .above, relativeTo: nil)
      canvas.mouseDown(with: down)
      XCTAssertTrue(window.dragEvents.isEmpty)
      overlay.removeFromSuperview()
      hit(content, down)?.mouseDown(with: down)
      XCTAssertTrue(window.dragEvents.last === down)
      form.cancelButton.sendAction(try XCTUnwrap(form.cancelButton.action), to: form.cancelButton.target)
      canvas.mouseDown(with: down)
      XCTAssertEqual(window.dragEvents.count, 1, "The retained page is not draggable after Cancel")
      controller.detach()
      canvas.mouseDown(with: down)
      XCTAssertEqual(window.dragEvents.count, 1)
    }
  }

  func testWheelOnDraggableBodyStillScrollsTheShortForm() throws {
    try withDraft(height: 420) { _, window, content, form, _, _ in
      let document = try XCTUnwrap(form.bodyScroll.documentView)
      let visible = document.bounds.intersection(document.visibleRect)
      let down = try event(in: document, at: .init(x: visible.minX + 8, y: visible.midY))
      let receiver = try XCTUnwrap(hit(content, down))
      XCTAssertTrue(receiver === document, "Blank body input stays in the native scroll responder chain")
      let before = form.bodyScroll.contentView.bounds.origin.y
      let cg = try XCTUnwrap(CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1,
        wheel1: -80, wheel2: 0, wheel3: 0))
      cg.setIntegerValueField(.scrollWheelEventScrollPhase, value: Int64(NSEvent.Phase.began.rawValue))
      let wheel = try XCTUnwrap(NSEvent(cgEvent: cg))
      receiver.scrollWheel(with: wheel)
      RunLoop.main.run(until: Date().addingTimeInterval(0.05))
      XCTAssertGreaterThan(form.bodyScroll.contentView.bounds.origin.y, before)
      XCTAssertTrue(window.dragEvents.isEmpty, "Scrolling never starts a window drag")
    }
  }
}
