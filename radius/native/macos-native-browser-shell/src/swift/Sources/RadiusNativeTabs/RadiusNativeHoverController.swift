import AppKit

@MainActor
struct RadiusNativeHoverScheduler {
  let now: () -> TimeInterval
  let after: (TimeInterval, @escaping @MainActor () -> Void) -> (() -> Void)

  static var live: Self {
    .init(now: { ProcessInfo.processInfo.systemUptime }, after: { interval, callback in
      let task = Task { @MainActor in
        do { try await Task.sleep(for: .seconds(max(0, interval))) }
        catch { return }
        guard !Task.isCancelled else { return }
        callback()
      }
      return { task.cancel() }
    })
  }
}

/// Window-local transient presentation owner. Timing matches the current Radius
/// presenter (500ms cold / 350ms warm / 140ms grace / 650ms split dwell), not a
/// claim about Dia. No idle polling or browser state mutation occurs here.
@MainActor
final class RadiusNativeHoverController {
  private let services: RadiusNativeHoverServices
  private let scheduler: RadiusNativeHoverScheduler
  private let isCurrent: (RadiusNativeHoverSource) -> Bool
  private let show: (String, RadiusNativeTabHoverCardRequest,
                     @escaping (RadiusNativeTabHoverCardEvent) -> Void) -> Bool
  private let dismiss: (String) -> Void
  private let report: (RadiusNativeHoverSource, any Error) -> Void
  private var generation = UUID()
  private var source: RadiusNativeHoverSource?
  private var visible: (id: String, source: RadiusNativeHoverSource)?
  private var rowHovered = false, cardHovered = false, stopped = false
  private var due: TimeInterval?
  private var lastVisibleAt = -TimeInterval.infinity
  private var cancelShow: (() -> Void)?, cancelHide: (() -> Void)?, cancelSplit: (() -> Void)?
  private var preparations: [UUID: Task<Void, Never>] = [:]
  private var pendingPreparation: (RadiusNativeHoverSource, UUID)?
  private var actions: [UUID: Task<Void, Never>] = [:]

  var targetID: Int32? { source?.context.tabID }
  var isPresented: Bool { visible != nil }

  init(services: RadiusNativeHoverServices, scheduler: RadiusNativeHoverScheduler? = nil,
       isCurrent: @escaping (RadiusNativeHoverSource) -> Bool,
       show: @escaping (String, RadiusNativeTabHoverCardRequest,
                        @escaping (RadiusNativeTabHoverCardEvent) -> Void) -> Bool,
       dismiss: @escaping (String) -> Void,
       report: @escaping (RadiusNativeHoverSource, any Error) -> Void) {
    self.services = services; self.scheduler = scheduler ?? .live; self.isCurrent = isCurrent
    self.show = show; self.dismiss = dismiss; self.report = report
  }

  func enter(_ next: RadiusNativeHoverSource) {
    guard !stopped else { return }
    rowHovered = true
    cancelHide?(); cancelHide = nil
    if source == next { return }
    let sameTab = source?.context.tabID == next.context.tabID
    if !sameTab { cardHovered = false }
    replace(next, keepDeadline: sameTab)
  }

  func refresh(_ next: RadiusNativeHoverSource?) {
    guard !stopped, source != nil else { return }
    guard let next, isCurrent(next) else { hide(); return }
    guard next != source else { return }
    // A grace-period-only row must not become hovered due to a model update.
    if !rowHovered && !cardHovered { hide(); return }
    replace(next, keepDeadline: true)
  }

  private func replace(_ next: RadiusNativeHoverSource, keepDeadline: Bool) {
    generation = UUID()
    cancelShow?(); cancelShow = nil
    cancelSplit?(); cancelSplit = nil
    cancelPreparations()
    source = next
    let now = scheduler.now()
    if !keepDeadline || due == nil {
      due = now + (visible != nil || now - lastVisibleAt <= 0.350 ? 0 : 0.500)
    }
    if visible != nil { due = now }
    let token = generation
    cancelShow = scheduler.after(max(0, (due ?? now) - now)) { [weak self] in
      guard let self, !self.stopped, self.generation == token else { return }
      self.cancelShow = nil
      self.prepare(next, token: token)
    }
  }

  private func prepare(_ source: RadiusNativeHoverSource, token: UUID) {
    // A provider may take time to acknowledge cancellation. Keep at most two
    // queries alive and one latest pending target, rather than creating an
    // unbounded tail of cancelled tasks during rapid row crossings.
    guard preparations.count < 2 else {
      pendingPreparation = (source, token)
      return
    }
    let services = self.services
    preparations[token] = Task { @MainActor [weak self] in
      defer { self?.preparationFinished(token) }
      do {
        let details = try await services.prepare(source.context)
        try Task.checkCancellation()
        guard let self, !self.stopped, self.generation == token,
          self.rowHovered || self.cardHovered, self.isCurrent(source) else { return }
        let request = try source.request(details: details)
        let id = self.visible?.id ?? "native-hover:" + UUID().uuidString
        guard self.show(id, request, { [weak self] event in self?.receive(event, id: id, token: token) }) else {
          throw RadiusNativeHoverError.presentationFailed
        }
        self.visible = (id, source)
      } catch is CancellationError { }
      catch {
        guard let self, !self.stopped, self.generation == token else { return }
        self.hide()
        self.report(source, error)
      }
    }
  }

  private func cancelPreparations() {
    pendingPreparation = nil
    for task in preparations.values { task.cancel() }
  }

  private func preparationFinished(_ token: UUID) {
    preparations.removeValue(forKey: token)
    guard !stopped, let (source, token) = pendingPreparation,
      generation == token, rowHovered || cardHovered, isCurrent(source) else { return }
    pendingPreparation = nil
    prepare(source, token: token)
  }

  func leave(_ tabID: Int32) {
    guard !stopped, source?.context.tabID == tabID else { return }
    rowHovered = false
    cancelShow?(); cancelShow = nil
    cancelPreparations()
    guard visible != nil else { hide(); return }
    guard !cardHovered else { return }
    cancelHide?()
    let token = generation
    cancelHide = scheduler.after(0.140) { [weak self] in
      guard let self, self.generation == token, !self.rowHovered, !self.cardHovered else { return }
      self.hide()
    }
  }

  func hide(resetDelay: Bool = false) {
    generation = UUID()
    cancelShow?(); cancelShow = nil
    cancelHide?(); cancelHide = nil
    cancelSplit?(); cancelSplit = nil
    cancelPreparations()
    source = nil; due = nil; rowHovered = false; cardHovered = false
    if resetDelay { lastVisibleAt = -TimeInterval.infinity }
    if let visible {
      self.visible = nil
      if !resetDelay { lastVisibleAt = scheduler.now() }
      dismiss(visible.id)
    }
  }

  private func receive(_ event: RadiusNativeTabHoverCardEvent, id: String, token: UUID) {
    guard !stopped, generation == token, let visible, visible.id == id else { return }
    guard isCurrent(visible.source) else { hide(); return }
    switch event.action {
    case "card-hover-enter":
      cardHovered = true; cancelHide?(); cancelHide = nil
    case "card-hover-leave":
      cardHovered = false
      if !rowHovered { hide() }
    case "button-hover-leave":
      if event.buttonId == "split" { cancelSplit?(); cancelSplit = nil }
    case "button-hover-enter":
      guard event.buttonId == "split", let rect = event.anchorRect?.cgRect,
        rect.width > 0, rect.height > 0,
        [rect.minX,rect.minY,rect.maxX,rect.maxY].allSatisfy(\.isFinite) else { return }
      cancelSplit?()
      cancelSplit = scheduler.after(0.650) { [weak self] in
        guard let self, self.generation == token, self.isCurrent(visible.source) else { return }
        self.cancelSplit = nil
        self.perform(.showSplitMenu(anchorInScreen: rect), source: visible.source)
      }
    case "button-click":
      let action: RadiusNativeHoverAction
      switch event.buttonId {
      case "pin":
        guard let tab = visible.source.context.observation.catalog.tabs.first(where: {
          $0.webContentsID == visible.source.context.tabID
        }) else { hide(); return }
        action = .setPinned(!tab.flags.contains(.pinned))
      case "bookmark": action = .toggleBookmark
      case "split": action = .splitWithActiveOrNewTab
      case "comment": action = .openChat
      default: return
      }
      perform(action, source: visible.source)
    default: return
    }
  }

  private func perform(_ action: RadiusNativeHoverAction, source: RadiusNativeHoverSource) {
    guard !stopped, isCurrent(source) else { hide(); return }
    hide()
    guard actions.count < 8 else { report(source, RadiusNativeBrowserBindingError.tooManyCommands); return }
    let id = UUID(), services = self.services
    actions[id] = Task { @MainActor [weak self] in
      defer { self?.actions.removeValue(forKey: id) }
      do {
        try Task.checkCancellation()
        // Recheck after the task hop; don't rebase to a newer observation.
        guard self?.isCurrent(source) == true else { throw RadiusNativeHoverError.invalidSource }
        try await services.perform(action, source.context)
      } catch is CancellationError { }
      catch { if let self, !self.stopped { self.report(source, error) } }
    }
  }

  func shutdown() async {
    stopped = true
    let preparations = Array(self.preparations.values), actions = Array(actions.values)
    hide()
    for action in actions { action.cancel() }
    for preparation in preparations { await preparation.value }
    for action in actions { await action.value }
  }
}
