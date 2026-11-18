import AppKit
import RadiusPaneKit

@main struct PaneLab {
  @MainActor static func main() throws {
    guard #available(macOS 14.0, *) else { print("PaneLab requires macOS 14+"); return }
    let app = NSApplication.shared
    let smoke = CommandLine.arguments.contains("--smoke")
    app.setActivationPolicy(smoke ? .prohibited : .regular)
    let delegate = LabDelegate(smoke: smoke)
    app.delegate = delegate
    withExtendedLifetime(delegate) { app.run() }
  }
}

@available(macOS 14.0, *)
@MainActor final class LabDelegate: NSObject, NSApplicationDelegate {
  let smoke: Bool
  var window: NSWindow!
  var host: PaneHostView!
  var accepted: PaneSnapshot!
  var contents: [String: NSView] = [:]
  var failures: [String] = []
  var commits = 0
  init(smoke: Bool) { self.smoke = smoke }

  func applicationDidFinishLaunching(_ notification: Notification) {
    do {
      let env = ProcessInfo.processInfo.environment
      let x = Double(env["CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_X"] ?? "100") ?? 100
      let y = Double(env["CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_Y"] ?? "100") ?? 100
      let width = min(1120, Double(env["CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_WIDTH"] ?? "1280")! - 40)
      let height = min(740, Double(env["CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_HEIGHT"] ?? "900")! - 80)
      window = NSWindow(contentRect: CGRect(x: x + 20, y: y + 40, width: width, height: height),
                        styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
      window.title = "Radius PaneKit · drag the grips · edge = insert · center = swap"
      window.isReleasedWhenClosed = false
      host = PaneHostView(frame: CGRect(x: 0, y: 0, width: width, height: height))
      host.autoresizingMask = [.width, .height]
      window.contentView = host
      host.contentProvider = { [weak self] id in
        let scroll = NSScrollView(); scroll.hasVerticalScroller = true
        let text = NSTextView(frame: CGRect(x: 0, y: 0, width: 500, height: 1000))
        text.isEditable = true; text.isVerticallyResizable = true; text.isHorizontallyResizable = false
        text.autoresizingMask = [.width]; text.textContainer?.widthTracksTextView = true
        text.font = .monospacedSystemFont(ofSize: 13, weight: .regular)
        text.textContainerInset = CGSize(width: 18, height: 18)
        text.string = "\(id.uppercased())\n\nLive editable content — this view keeps its identity.\n\n" + (1...40).map { "\($0)  Keep typing, scrolling, and rearranging." }.joined(separator: "\n")
        scroll.documentView = text; self?.contents[id] = scroll; return scroll
      }
      host.titleProvider = { ["a": "Editor", "b": "Terminal", "c": "Preview", "d": "Notes"][$0] ?? $0 }
      accepted = try .init(layoutID: "pane-lab", revision: 1,
        root: .split(id: "columns", axis: .horizontal, children: [
          .split(id: "left", axis: .vertical, children: [.pane("a"), .pane("b")], weights: [1, 1]),
          .split(id: "right", axis: .vertical, children: [.pane("c"), .pane("d")], weights: [1, 1]),
        ], weights: [1, 1]), focusedPaneID: "a")
      host.onMoveRequested = { [weak self] intent in
        guard let self else { return }
        do { self.commit(try PanePreview.project(intent, in: self.accepted), focused: intent.sourceID) }
        catch { self.failures.append("move: \(error)") }
      }
      host.onResizeRequested = { [weak self] intent in
        guard let self, intent.layoutID == self.accepted.layoutID, intent.expectedRevision == self.accepted.revision else { return }
        do { self.commit(try PanePreview.resizing(self.accepted, splitID: intent.splitID, weights: intent.weights)) }
        catch { self.failures.append("resize: \(error)") }
      }
      host.onFocusRequested = { [weak self] id in guard let self else { return }; self.commit(self.accepted, focused: id) }
      try host.apply(accepted, animated: false)
      if smoke {
        guard env["CODEX_VIRTUAL_DISPLAY_ID"] != nil else { throw LabError.missingDisplay }
        let lease = CGRect(x: x, y: y, width: Double(env["CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_WIDTH"]!)!, height: Double(env["CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_HEIGHT"]!)!)
        guard lease.contains(window.frame) else { throw LabError.notContained }
        window.orderFrontRegardless()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { self.startSmoke() }
      } else { window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true) }
    } catch { print("FAIL: \(error)"); NSApp.stop(nil); exit(1) }
  }
  enum LabError: Error { case missingDisplay, notContained }
  func commit(_ projected: PaneSnapshot, focused: String? = nil) {
    do {
      accepted = try .init(layoutID: accepted.layoutID, revision: accepted.revision + 1,
        root: projected.root, focusedPaneID: focused ?? projected.focusedPaneID)
      try host.apply(accepted); commits += 1
    } catch { failures.append("commit: \(error)") }
  }
  func startSmoke() {
    let original = contents.mapValues(ObjectIdentifier.init)
    guard let source = host.geometry?.frames["a"], let target = host.geometry?.frames["d"] else { failures.append("geometry"); finish(); return }
    let down = CGPoint(x: source.minX + 12, y: source.minY + 18)
    let destination = CGPoint(x: target.midX, y: target.midY)
    // Deliver native mouse events to the actual grip view, without global pointer input.
    guard let grip = host.hitTest(host.convert(down, to: host.superview)),
      grip.accessibilityIdentifier() == "radius.pane.grip.a" else {
      failures.append("native grip hit-test"); finish(); return
    }
    func event(_ type: NSEvent.EventType, _ point: CGPoint) -> NSEvent {
      NSEvent.mouseEvent(with: type, location: host.convert(point, to: nil), modifierFlags: [],
        timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
        context: nil, eventNumber: 1, clickCount: 1, pressure: 1)!
    }
    grip.mouseDown(with: event(.leftMouseDown, down))
    grip.mouseDragged(with: event(.leftMouseDragged, destination))
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) {
      if self.commits != 0 { self.failures.append("hover committed state") }
      if self.contents.mapValues(ObjectIdentifier.init) != original { self.failures.append("hover recreated content") }
      grip.mouseUp(with: event(.leftMouseUp, destination))
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) {
        if self.commits != 1 { self.failures.append("expected one commit") }
        if self.accepted.root.paneIDs != ["d", "b", "c", "a"] { self.failures.append("swap order") }
        if self.contents.mapValues(ObjectIdentifier.init) != original { self.failures.append("commit recreated content") }
        self.exerciseEdgeAndCancel(original: original)
      }
    }
  }
  func exerciseEdgeAndCancel(original: [String: ObjectIdentifier]) {
    do {
      let source = host.geometry!.frames["a"]!, target = host.geometry!.frames["c"]!
      let point = CGPoint(x: target.minX + 10, y: target.midY)
      try host.beginDrag(paneID: "a", at: CGPoint(x: source.minX + 12, y: source.minY + 18))
      host.updateDrag(to: point); host.cancelInteraction(); host.endDrag(at: point)
      if commits != 1 { failures.append("cancel committed") }
      let sizes = contents.mapValues { $0.frame.size }
      try host.beginDrag(paneID: "a", at: CGPoint(x: source.minX + 12, y: source.minY + 18))
      host.updateDrag(to: CGPoint(x: target.midX, y: target.midY))
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.025) {
        self.host.updateDrag(to: point)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) {
          if self.contents.mapValues({ $0.frame.size }) != sizes { self.failures.append("hover resized live content") }
          self.host.endDrag(at: point)
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) {
            if self.commits != 2 { self.failures.append("edge drop commit") }
            if self.contents.mapValues(ObjectIdentifier.init) != original { self.failures.append("edge recreated content") }
            if let divider = self.host.geometry?.dividers.first {
              let p = CGPoint(x: divider.frame.midX, y: divider.frame.midY)
              let handle = self.host.hitTest(self.host.convert(p, to: self.host.superview))
              if handle?.accessibilityPerformIncrement() != true { self.failures.append("divider accessibility") }
            }
            if self.commits != 3 { self.failures.append("resize commit") }
            self.host.reducedMotion = true
            self.finish()
          }
        }
      }
    } catch { failures.append("edge/cancel: \(error)"); finish() }
  }
  func finish() {
    if let path = ProcessInfo.processInfo.environment["PANE_LAB_SCREENSHOT"],
      let bitmap = host.bitmapImageRepForCachingDisplay(in: host.bounds) {
      host.cacheDisplay(in: host.bounds, to: bitmap)
      try? bitmap.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: path))
    }
    print("PaneLab native event smoke: commits=\(commits), liveViews=\(contents.count), failures=\(failures)")
    host.cancelInteraction(); window.close()
    exit(failures.isEmpty ? 0 : 1)
  }
  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}
