import AppKit
import QuartzCore

public struct PaneResizeIntent: Sendable {
  public let layoutID: String
  public let expectedRevision: UInt64
  public let splitID: String
  public let weights: [Double]
}

/// Native view host for ordinary AppKit/SwiftUI content. Browser compositor surfaces
/// must use their native host adapter; do not reparent Electron guests into these cards.
@available(macOS 14.0, *)
@MainActor public final class PaneHostView: NSView {
  public var onMoveRequested: ((PaneMoveIntent) -> Void)?
  public var onResizeRequested: ((PaneResizeIntent) -> Void)?
  public var onFocusRequested: ((String) -> Void)?
  public var onLayoutSettled: (() -> Void)?
  public var contentProvider: ((String) -> NSView)?
  public var titleProvider: ((String) -> String)?
  public var reducedMotion = false { didSet { if reducedMotion { settle() } } }
  public private(set) var snapshot: PaneSnapshot?
  public private(set) var geometry: PaneGeometry?
  public private(set) var drag = PaneDragSession()
  public private(set) var pendingMove: PaneMoveIntent?
  public private(set) var displayedFrames: [String: CGRect] = [:]
  public var contentViewCount: Int { cards.count }
  public var isAnimating: Bool { motion.isAnimating }
  private var cards: [String: PaneCard] = [:]
  private var dividers: [PaneDividerHandle] = []
  private var motion = PaneMotion()
  private var displayLink: CADisplayLink?
  private var tickTarget: PaneTickTarget?
  private var escapeMonitor: Any?
  private var pinnedSizes: [String: CGSize] = [:]
  private var lastIntent: PaneMoveIntent?
  private var lastBounds: CGRect = .null
  private var resizeStart: PaneSnapshot?
  private var resizePreview: PaneSnapshot?
  private var resizeDivider: PaneDivider?
  private let indicator = PanePassiveView()
  private let ghost = PanePassiveView()
  private let ghostLabel = NSTextField(labelWithString: "")
  private weak var previousResponder: NSResponder?

  deinit {
    // NSView lifetime is main-thread confined. Avoid Swift 6.2's isolated-deinit
    // back-deployment thunk (which crashes on the supported macOS 15 runtime).
    MainActor.assumeIsolated {
      displayLink?.invalidate()
      if let escapeMonitor { NSEvent.removeMonitor(escapeMonitor) }
    }
  }

  public override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    layer?.backgroundColor = NSColor.windowBackgroundColor.cgColor
    for view in [indicator, ghost] {
      view.wantsLayer = true; view.layer?.cornerRadius = 10; view.isHidden = true
      addSubview(view)
    }
    indicator.layer?.backgroundColor = NSColor.controlAccentColor.withAlphaComponent(0.16).cgColor
    indicator.layer?.borderColor = NSColor.controlAccentColor.cgColor; indicator.layer?.borderWidth = 2
    ghost.layer?.backgroundColor = NSColor.windowBackgroundColor.cgColor
    ghost.layer?.borderColor = NSColor.separatorColor.cgColor; ghost.layer?.borderWidth = 1
    ghost.layer?.shadowOpacity = 0.22; ghost.layer?.shadowRadius = 12
    ghostLabel.font = .systemFont(ofSize: 13, weight: .semibold)
    ghostLabel.frame = CGRect(x: 12, y: 10, width: 170, height: 20)
    ghost.addSubview(ghostLabel)
    setAccessibilityRole(.group); setAccessibilityLabel("Pane workspace")
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  public override var isFlipped: Bool { true }
  public override var acceptsFirstResponder: Bool { true }

  /// Call only with accepted host state. Same-revision conflicts and stale updates fail.
  public func apply(_ next: PaneSnapshot, animated: Bool = true) throws {
    if let old = snapshot, old.layoutID == next.layoutID {
      guard next.revision >= old.revision, next.revision != old.revision || next == old else {
        throw PaneLayoutError.staleRevision
      }
    }
    let resolved = try PaneGeometry.resolve(next, in: bounds)
    clearInteraction()
    snapshot = next; geometry = resolved; lastBounds = bounds
    for id in resolved.order where cards[id] == nil {
      let card = PaneCard(id: id, host: self, content: contentProvider?(id) ?? NSView())
      cards[id] = card; addSubview(card, positioned: .below, relativeTo: indicator)
    }
    for (id, card) in cards {
      if resolved.frames[id] != nil { card.isHidden = false }
      card.header.title = titleProvider?(id) ?? id
      card.header.setAccessibilityLabel(card.header.title)
      card.layer?.borderColor = (id == next.focusedPaneID ? NSColor.controlAccentColor : .separatorColor).cgColor
    }
    rebuildDividers(resolved)
    present(resolved, animated: animated)
  }

  public override func layout() {
    super.layout()
    guard lastBounds != bounds else { return }
    lastBounds = bounds
    clearInteraction()
    guard let snapshot, let resolved = try? PaneGeometry.resolve(snapshot, in: bounds) else {
      // Do not leave stale interactive targets over an undersized container.
      geometry = nil; dividers.forEach { $0.removeFromSuperview() }; dividers.removeAll()
      cards.values.forEach { $0.isHidden = true }; return
    }
    geometry = resolved; cards.values.forEach { $0.isHidden = false }
    rebuildDividers(resolved); present(resolved, animated: false)
  }

  public override func viewWillMove(toWindow newWindow: NSWindow?) {
    if newWindow !== window { cancelInteraction(); settle() }
    super.viewWillMove(toWindow: newWindow)
  }
  public override func viewDidHide() {
    super.viewDidHide(); cancelInteraction(); settle()
  }
  public override func keyDown(with event: NSEvent) {
    if event.keyCode == 53 { cancelInteraction() } else { super.keyDown(with: event) }
  }

  public func beginDrag(paneID: String, at point: CGPoint) throws {
    guard pendingMove == nil else { throw PaneLayoutError.invalidMove }
    guard let snapshot, let geometry else { throw PaneLayoutError.invalidGeometry }
    clearInteraction()
    try drag.begin(sourceID: paneID, at: point, snapshot: snapshot, geometry: geometry)
    pinnedSizes = cards.mapValues { $0.content.frame.size }
    previousResponder = window?.firstResponder; window?.makeFirstResponder(self)
    installEscapeMonitor()
  }

  public func updateDrag(to point: CGPoint) {
    guard let snapshot, let geometry else { return }
    drag.update(to: point)
    guard drag.phase == .dragging else { return }
    ghostLabel.stringValue = titleProvider?(drag.sourceID ?? "") ?? drag.sourceID ?? "Pane"
    ghost.frame = CGRect(x: point.x + 12, y: point.y + 12, width: 194, height: 40)
    ghost.isHidden = false
    let intent = drag.intent
    if intent != lastIntent {
      lastIntent = intent
      if let intent, let projected = try? PanePreview.project(intent, in: snapshot),
        let previewGeometry = try? PaneGeometry.resolve(projected, in: bounds) {
        indicator.frame = drag.target?.indicator ?? .zero; indicator.isHidden = false
        present(previewGeometry, animated: true)
      } else {
        indicator.isHidden = true; present(geometry, animated: true)
      }
    }
  }

  public func endDrag(at point: CGPoint) {
    guard drag.phase == .pressed || drag.phase == .dragging else { return }
    guard let snapshot else { cancelInteraction(); return }
    let completion = drag.end(at: point, current: snapshot)
    let contentSizes = pinnedSizes
    cancelInteraction()
    switch completion {
    case .click(let id): onFocusRequested?(id)
    case .move(let intent):
      submitMove(intent, in: snapshot, contentSizes: contentSizes)
    case .cancelled, .noTarget: break
    }
  }

  public func cancelInteraction() {
    clearInteraction()
    if let geometry { present(geometry, animated: true) }
  }

  public func rejectMove(sessionID: UUID) {
    guard pendingMove?.sessionID == sessionID else { return }
    cancelInteraction()
  }

  public func requestMove(paneID: String, toward zone: PaneDropZone) {
    guard pendingMove == nil, resizeStart == nil,
      drag.phase != .pressed, drag.phase != .dragging else { return }
    guard let snapshot, let geometry, let source = geometry.frames[paneID] else { return }
    let candidates = geometry.order.filter { id in
      guard id != paneID, let r = geometry.frames[id] else { return false }
      switch zone {
      case .left: return r.midX < source.midX
      case .right: return r.midX > source.midX
      case .top: return r.midY < source.midY
      case .bottom: return r.midY > source.midY
      case .center: return true
      }
    }
    guard let target = candidates.min(by: { a, b in
      let a = geometry.frames[a]!, b = geometry.frames[b]!
      return hypot(a.midX - source.midX, a.midY - source.midY) < hypot(b.midX - source.midX, b.midY - source.midY)
    }) else { return }
    let intent = PaneMoveIntent(layoutID: snapshot.layoutID, expectedRevision: snapshot.revision,
                               sourceID: paneID, targetID: target, zone: zone)
    submitMove(intent, in: snapshot, contentSizes: cards.mapValues { $0.content.frame.size })
  }

  private func submitMove(_ intent: PaneMoveIntent, in snapshot: PaneSnapshot,
                          contentSizes: [String: CGSize]) {
    guard pendingMove == nil, let request = onMoveRequested,
      let projected = try? PanePreview.project(intent, in: snapshot),
      let resolved = try? PaneGeometry.resolve(projected, in: bounds) else { return }
    // Both input paths acquire the same lease before a possibly synchronous
    // callback. Only accepted state or a matching rejection can release it.
    pendingMove = intent; pinnedSizes = contentSizes
    present(resolved, animated: true)
    request(intent)
  }

  fileprivate func focus(_ id: String) { onFocusRequested?(id) }
  fileprivate func beginResize(_ divider: PaneDivider) -> Bool {
    guard pendingMove == nil, snapshot != nil else { return false }
    clearInteraction(); resizeStart = snapshot; resizePreview = snapshot; resizeDivider = divider
    installEscapeMonitor()
    return true
  }
  fileprivate func resize(delta: CGFloat, commit: Bool) {
    guard let original = resizeStart else { return }
    guard original == snapshot, let divider = resizeDivider,
      let result = PaneDividerResize.resolve(divider: divider, delta: delta),
      let preview = try? PanePreview.resizing(original, splitID: divider.splitID, weights: result.weights),
      let resolved = try? PaneGeometry.resolve(preview, in: bounds) else {
      if commit { cancelInteraction() }; return
    }
    resizePreview = preview
    present(resolved, animated: false)
    // Divider dragging intentionally resizes live content; pane rearrangement does not.
    if commit {
      let intent = PaneResizeIntent(layoutID: original.layoutID, expectedRevision: original.revision,
                                    splitID: divider.splitID, weights: result.weights)
      cancelInteraction(); onResizeRequested?(intent)
    }
  }

  private func clearInteraction() {
    drag.cancel(); pendingMove = nil; pinnedSizes.removeAll(); lastIntent = nil
    resizeStart = nil; resizePreview = nil; resizeDivider = nil
    indicator.isHidden = true; ghost.isHidden = true
    if let escapeMonitor { NSEvent.removeMonitor(escapeMonitor); self.escapeMonitor = nil }
    if let previousResponder, window?.firstResponder === self { window?.makeFirstResponder(previousResponder) }
    previousResponder = nil
  }
  private func installEscapeMonitor() {
    escapeMonitor = NSEvent.addLocalMonitorForEvents(matching: [.keyDown, .leftMouseUp]) { [weak self] event in
      let consumed = MainActor.assumeIsolated {
        guard let self, event.window === self.window else { return false }
        if event.type == .keyDown, event.keyCode == 53 { self.cancelInteraction(); return true }
        return false
      }
      return consumed ? nil : event
    }
  }
  private func rebuildDividers(_ geometry: PaneGeometry) {
    dividers.forEach { $0.removeFromSuperview() }
    dividers = geometry.dividers.map { divider in
      let handle = PaneDividerHandle(divider: divider, host: self)
      addSubview(handle, positioned: .below, relativeTo: indicator); return handle
    }
  }
  private func present(_ geometry: PaneGeometry, animated: Bool) {
    let reduce = reducedMotion || NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    motion.retarget(to: geometry.frames, at: CACurrentMediaTime(), duration: animated ? PaneTiming.interactionDuration : 0,
                    reducedMotion: reduce)
    renderFrame()
    if motion.isAnimating, displayLink == nil, window != nil {
      let target = PaneTickTarget(); target.host = self; tickTarget = target
      let link = super.displayLink(target: target, selector: #selector(PaneTickTarget.tick(_:)))
      self.displayLink = link; link.add(to: .main, forMode: .common)
    }
    if window == nil { settle() }
  }
  fileprivate func renderFrame() {
    let wasAnimating = motion.isAnimating
    let frames = motion.sample(at: CACurrentMediaTime())
    CATransaction.begin(); CATransaction.setDisableActions(true)
    displayedFrames = frames.mapValues(\.frame)
    for (id, presentation) in frames {
      guard let card = cards[id] else { continue }
      card.frame = presentation.frame; card.alphaValue = presentation.opacity
      card.placeContent(size: pinnedSizes[id] ?? CGSize(width: presentation.contentSize.width,
                                                       height: max(0, presentation.contentSize.height - PaneCard.headerHeight)))
    }
    if !motion.isAnimating {
      let currentIDs = Set(snapshot?.root.paneIDs ?? [])
      for id in cards.keys.filter({ !currentIDs.contains($0) }) { cards.removeValue(forKey: id)?.removeFromSuperview() }
    }
    CATransaction.commit()
    if !motion.isAnimating { stopClock(); if wasAnimating { onLayoutSettled?() } }
  }
  private func settle() { motion.settle(); renderFrame(); stopClock() }
  private func stopClock() { displayLink?.invalidate(); displayLink = nil; tickTarget = nil }
}

@available(macOS 14.0, *)
@MainActor private final class PaneTickTarget: NSObject {
  weak var host: PaneHostView?
  @objc func tick(_ link: CADisplayLink) { host?.renderFrame() }
}

@MainActor private final class PanePassiveView: NSView {
  override var isFlipped: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

@available(macOS 14.0, *)
@MainActor private final class PaneCard: NSView {
  static let headerHeight: CGFloat = 36
  let content: NSView
  let header: PaneHeader
  init(id: String, host: PaneHostView, content: NSView) {
    self.content = content; header = PaneHeader(id: id, host: host)
    super.init(frame: .zero)
    wantsLayer = true; layer?.cornerRadius = 10; layer?.masksToBounds = true; layer?.borderWidth = 1
    layer?.backgroundColor = NSColor.controlBackgroundColor.cgColor
    // The content must retain its ordinary hit-testing and responder behavior.
    addSubview(content); addSubview(header)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override var isFlipped: Bool { true }
  func placeContent(size: CGSize) {
    let headerFrame = CGRect(x: 0, y: 0, width: bounds.width, height: Self.headerHeight)
    let contentFrame = CGRect(x: 0, y: Self.headerHeight, width: size.width, height: size.height)
    if header.frame != headerFrame { header.frame = headerFrame }
    if content.frame != contentFrame { content.frame = contentFrame }
  }
}

@available(macOS 14.0, *)
@MainActor private final class PaneHeader: NSView {
  let id: String
  weak var host: PaneHostView?
  var title = "" { didSet { needsDisplay = true } }
  private var draggingHandle = false
  init(id: String, host: PaneHostView) {
    self.id = id; self.host = host; super.init(frame: .zero)
    setAccessibilityIdentifier("radius.pane.grip.\(id)")
    setAccessibilityRole(.button); setAccessibilityHelp("Drag the grip to move this pane. Use move actions with VoiceOver.")
    setAccessibilityCustomActions([PaneDropZone.left, .right, .top, .bottom].map { zone in
      NSAccessibilityCustomAction(name: "Move \(zone.rawValue)") { [weak self] in
        MainActor.assumeIsolated { guard let self else { return false }; self.host?.requestMove(paneID: self.id, toward: zone); return true }
      }
    })
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override var isFlipped: Bool { true }
  override var mouseDownCanMoveWindow: Bool { false }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func accessibilityPerformPress() -> Bool { host?.focus(id); return true }
  override func draw(_ dirtyRect: NSRect) {
    NSColor.windowBackgroundColor.setFill(); bounds.fill()
    let attributes: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 12, weight: .medium), .foregroundColor: NSColor.labelColor]
    ("⠿" as NSString).draw(at: CGPoint(x: 9, y: 9), withAttributes: attributes)
    (title as NSString).draw(in: CGRect(x: 32, y: 10, width: max(0, bounds.width - 44), height: 20), withAttributes: attributes)
  }
  override func mouseDown(with event: NSEvent) {
    draggingHandle = false
    guard let host else { return }
    if convert(event.locationInWindow, from: nil).x < 28 {
      do {
        try host.beginDrag(paneID: id, at: host.convert(event.locationInWindow, from: nil))
        draggingHandle = true
      } catch { return }
    }
    else { host.focus(id) }
  }
  override func mouseDragged(with event: NSEvent) {
    guard draggingHandle, let host else { return }; host.updateDrag(to: host.convert(event.locationInWindow, from: nil))
  }
  override func mouseUp(with event: NSEvent) {
    guard draggingHandle, let host else { return }; draggingHandle = false
    host.endDrag(at: host.convert(event.locationInWindow, from: nil))
  }
}

@available(macOS 14.0, *)
@MainActor private final class PaneDividerHandle: NSView {
  let divider: PaneDivider
  weak var host: PaneHostView?
  private var start: CGPoint?
  init(divider: PaneDivider, host: PaneHostView) {
    self.divider = divider; self.host = host; super.init(frame: divider.frame)
    setAccessibilityRole(.splitter); setAccessibilityLabel("Resize panes")
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override var mouseDownCanMoveWindow: Bool { false }
  override func resetCursorRects() { addCursorRect(bounds, cursor: divider.axis == .horizontal ? .resizeLeftRight : .resizeUpDown) }
  override func mouseDown(with event: NSEvent) {
    start = host?.beginResize(divider) == true ? event.locationInWindow : nil
  }
  private func delta(_ event: NSEvent, start: CGPoint) -> CGFloat {
    divider.axis == .horizontal ? event.locationInWindow.x - start.x : start.y - event.locationInWindow.y
  }
  override func mouseDragged(with event: NSEvent) { if let start { host?.resize(delta: delta(event, start: start), commit: false) } }
  override func mouseUp(with event: NSEvent) {
    if let start { host?.resize(delta: delta(event, start: start), commit: true) }; start = nil
  }
  override func accessibilityPerformIncrement() -> Bool { adjust(1) }
  override func accessibilityPerformDecrement() -> Bool { adjust(-1) }
  private func adjust(_ direction: CGFloat) -> Bool {
    guard let host, host.beginResize(divider) else { return false }
    host.resize(delta: divider.availableLength * 0.05 * direction, commit: true)
    return true
  }
}
