import Foundation

/// One owner, one artifact. An old pane leave/thumbnail cannot dismiss or
/// replace an incoming detached-tab preview owned by another session.
struct RadiusNativeSidebarPreviewSession {
  private let coordinator: RadiusNativeDragCoordinator
  private var operation: RadiusNativeDragSession?
  private var ownsOperation = false
  private(set) var placementFeedback = false
  init(coordinator: RadiusNativeDragCoordinator = RadiusNativeDragCoordinator()) {
    self.coordinator = coordinator
  }
  enum Owner { case pane, detachedTab }
  enum State {
    case idle
    case pane(RadiusNativeTearOutTargetPreview)
    case committingPane(RadiusNativeTearOutTargetPreview, layoutRevision: UInt64)
    case detachedTab(RadiusNativeTearOutTargetPreview)
  }
  enum Effect: Equatable { case ignored, reconcile, pointerOnly }
  private(set) var state: State = .idle
  var preview: RadiusNativeTearOutTargetPreview? {
    switch state { case .idle: return nil; case .pane(let p), .committingPane(let p, _), .detachedTab(let p): return p }
  }
  var paneSessionID: String? {
    switch state { case .pane(let p), .committingPane(let p, _): return p.previewSessionId; default: return nil }
  }
  var isCommittingPane: Bool { if case .committingPane = state { return true }; return false }
  mutating func beginPaneCommit(layoutRevision: UInt64) {
    guard case .pane(let preview) = state else { return }
    state = .committingPane(preview, layoutRevision: layoutRevision)
  }
  /// Retire the preview only when the native result contains its standalone row.
  /// Metadata echoes and the old split cannot consume the handoff.
  mutating func consumePaneCommit(rows: [RadiusTabPresentationItem], layoutRevision: UInt64) -> RadiusTabPresentationItem? {
    guard case .committingPane(let preview, let before) = state, layoutRevision > before,
      let row = rows.first(where: { $0.kind == .tab && $0.tabIds == [preview.displayTabId] }) else { return nil }
    reset()
    return row
  }
  mutating func handle(_ event: RadiusNativeTearOutTargetEvent, owner: Owner) -> Effect {
    placementFeedback = false
    switch event.action {
    case .enter:
      guard let next = RadiusNativeTearOutTargetPreview(event: event) else { return .ignored }
      if owner == .pane, case .detachedTab = state { return .ignored }
      let localPane = owner == .pane && coordinator.current?.source == .pane
        && coordinator.current?.id == event.previewSessionId
      // An incoming window cannot interrupt a local pointer gesture. A pane
      // borrows that gesture's lease instead of creating a second session.
      if let current = coordinator.current, !localPane,
        !(ownsOperation && current === operation) { return .ignored }
      if ownsOperation, let operation { operation.reset(); coordinator.finish(operation) }
      if localPane { operation = coordinator.current; ownsOperation = false }
      else {
        guard let incoming = coordinator.begin(source: .incoming, id: event.previewSessionId,
          tabIDs: [next.displayTabId]) else { return .ignored }
        incoming.prepare(); _ = incoming.prepared()
        placementFeedback = incoming.accept(.incomingSidebar(index: next.insertionIndex))
        operation = incoming; ownsOperation = true
      }
      state = owner == .pane ? .pane(next) : .detachedTab(next)
      return .reconcile
    case .update:
      guard !isCommittingPane else { return .ignored }
      guard let current = preview, (paneSessionID != nil) == (owner == .pane),
        let next = current.updating(with: event) else { return .ignored }
      state = owner == .pane ? .pane(next) : .detachedTab(next)
      if ownsOperation { placementFeedback = operation?.accept(.incomingSidebar(index: next.insertionIndex)) == true }
      return next.insertionIndex == current.insertionIndex && next.slotSize == current.slotSize
        ? .pointerOnly : .reconcile
    case .leave, .commit:
      guard preview?.previewSessionId == event.previewSessionId,
        (paneSessionID != nil) == (owner == .pane) else { return .ignored }
      reset()
      return .reconcile
    }
  }
  mutating func reset() {
    if ownsOperation, let operation { operation.reset(); coordinator.finish(operation) }
    operation = nil; ownsOperation = false; state = .idle
  }
}
