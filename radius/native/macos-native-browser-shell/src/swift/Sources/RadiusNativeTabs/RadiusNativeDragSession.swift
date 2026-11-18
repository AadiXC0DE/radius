import CoreGraphics
import Foundation
import RadiusPaneKit

/// Shared interaction lifecycle. Geometry resolvers propose destinations;
/// native adapters commit them. Neither a timer nor a renderer owns this state.
final class RadiusNativeDragSession {
  enum Source { case pane, sidebar, incoming }
  enum Artifact { case none, paneMiniature, sidebarRow, floatingWindow }
  enum Commit: Equatable { case panes, sidebar, window }
  let id: String
  let source: Source
  let tabIDs: [Int]
  init(id: String = UUID().uuidString, source: Source = .pane, tabIDs: [Int] = []) {
    self.id = id; self.source = source; self.tabIDs = tabIDs
  }
  enum Phase: Equatable {
    case idle, pressed, preparing(release: CGPoint?), dragging
    case committing(Commit), settling(Commit), returning
  }
  enum Destination: Equatable {
    case content(PaneMoveIntent?)
    case newTabSplit(RadiusNativeSingletonSplit)
    case paneInsertion(RadiusNativeSidebarPaneDrop?)
    // Invalid sidebar sections retain the row shape but cannot commit.
    case sidebar(preview: RadiusNativePaneSidebarDrop?, drop: RadiusNativePaneSidebarDrop?)
    case tabStrip(RadiusTabDragPlacement)
    case group(index: Int, pinned: Bool, section: Int)
    case incomingSidebar(index: Int)
    case outsideWindow
    var sidebarPreview: RadiusNativePaneSidebarDrop? {
      if case .sidebar(let preview, _) = self { return preview }; return nil
    }
    var sidebarDrop: RadiusNativePaneSidebarDrop? {
      if case .sidebar(_, let drop) = self { return drop }; return nil
    }
    var isSidebar: Bool {
      switch self { case .sidebar, .tabStrip, .group, .incomingSidebar: return true; default: return false }
    }
    var intent: PaneMoveIntent? { if case .content(let intent) = self { return intent }; return nil }
    func samePlacement(as other: Self) -> Bool {
      switch (self, other) {
      case (.content(let a), .content(let b)): return a == b
      case (.newTabSplit(let a), .newTabSplit(let b)): return a == b
      case (.paneInsertion(let a), .paneInsertion(let b)): return a == b
      case (.sidebar(_, let a), .sidebar(_, let b)): return a == b
      case (.tabStrip(let a), .tabStrip(let b)): return a == b
      case (.group(let a, let b, let c), .group(let x, let y, let z)): return a == x && b == y && c == z
      case (.incomingSidebar(let a), .incomingSidebar(let b)): return a == b
      case (.outsideWindow, .outsideWindow): return true
      default: return false
      }
    }
    var isActionable: Bool {
      switch self {
      case .tabStrip, .group, .incomingSidebar, .outsideWindow, .newTabSplit: return true
      case .paneInsertion(let drop): return drop != nil
      default: return intent != nil || sidebarDrop != nil
      }
    }
    var commit: Commit { if self == .outsideWindow { return .window }; return isSidebar ? .sidebar : .panes }
    var usesFloatingPreview: Bool {
      switch self { case .outsideWindow, .paneInsertion: return true; default: return false }
    }
  }
  private(set) var phase: Phase = .idle
  private(set) var destination: Destination = .content(nil)
  private(set) var floatingClaimed = false
  var artifact: Artifact {
    guard presenting else { return .none }
    if floatingClaimed { return .floatingWindow }
    // Retained pane surfaces may still settle, but the pointer avatar ends at
    // release/cancel. Surface readiness is not ownership of a drag artifact.
    if source == .pane && phase != .dragging { return .none }
    if destination.isSidebar || source != .pane { return .sidebarRow }
    return .paneMiniature
  }
  var acceptsPointer: Bool {
    switch phase { case .pressed, .preparing, .dragging: return true; default: return false }
  }
  var presenting: Bool {
    switch phase { case .dragging, .committing, .settling, .returning: return true; default: return false }
  }
  var committing: Bool { if case .committing = phase { return true }; return false }
  var awaitingSidebar: Bool { phase == .settling(.sidebar) }
  var pendingRelease: CGPoint? { if case .preparing(let point) = phase { return point }; return nil }
  @discardableResult func press() -> Bool {
    guard phase == .idle else { return false }; phase = .pressed; return true
  }
  func prepare() { if phase == .pressed { phase = .preparing(release: nil) } }
  @discardableResult func prepared() -> Bool {
    guard case .preparing = phase else { return false }; phase = .dragging; return true
  }
  func queueRelease(_ point: CGPoint) {
    guard case .preparing = phase else { return }; phase = .preparing(release: point)
  }
  /// True means one semantic placement change: request exactly one haptic.
  @discardableResult func accept(_ next: Destination) -> Bool {
    guard phase == .dragging else { return false }
    // Dock/lift feedback remains with the successful floating handoff, not a
    // proposed outside-window target. All insertion feedback shares this edge.
    let haptic = next.isActionable && next != .outsideWindow && destination != .outsideWindow
      && !next.samePlacement(as: destination)
    destination = next
    return haptic
  }
  @discardableResult func beginCommit(_ kind: Commit, retiringPreview: () -> Void = {}) -> Bool {
    guard phase == .dragging, destination.isActionable,
      kind == destination.commit else { return false }
    switch (source, kind) {
    case (.pane, .panes), (.pane, .sidebar), (.pane, .window), (.sidebar, .panes), (.sidebar, .sidebar), (.sidebar, .window), (.incoming, .sidebar): break
    default: return false
    }
    phase = .committing(kind)
    // Retiring a claimed floating preview may synchronously reenter cleanup.
    // Establish semantic ownership before it can turn a local drop into return.
    retiringPreview()
    return true
  }
  func committed() {
    guard case .committing(let kind) = phase else { return }; phase = .settling(kind)
  }
  func returnToSource() {
    guard phase != .idle else { return }
    phase = .returning; destination = .content(nil)
  }
  @discardableResult func claimFloating() -> Bool {
    guard !floatingClaimed, source != .incoming, destination.usesFloatingPreview,
      phase == .dragging || phase == .committing(.window) || phase == .settling(.window) else { return false }
    floatingClaimed = true; return true
  }
  func releaseFloating() { floatingClaimed = false }
  func reset() { phase = .idle; destination = .content(nil); floatingClaimed = false }
}

/// One local gesture per native shell. Retired operations can finish their
/// own resources, but can never reset or claim a newer operation's pixels.
final class RadiusNativeDragCoordinator {
  private(set) var current: RadiusNativeDragSession?
  var ownsSidebarSelection: Bool {
    guard let current else { return false }
    return current.artifact == .sidebarRow || current.artifact == .floatingWindow
  }
  func begin(source: RadiusNativeDragSession.Source, id: String = UUID().uuidString,
    tabIDs: [Int] = []) -> RadiusNativeDragSession? {
    guard current == nil else { return nil }
    let session = RadiusNativeDragSession(id: id, source: source, tabIDs: tabIDs)
    guard session.press() else { return nil }
    current = session
    return session
  }
  func owns(_ session: RadiusNativeDragSession) -> Bool { current === session }
  func finish(_ session: RadiusNativeDragSession) {
    if owns(session) { current = nil }
  }
  func reset() { current?.reset(); current = nil }
}

/// Fresh committed geometry, never projected row frames or a partial row's
/// membership. The six-point exit/slot bands are spatial hysteresis, not delay.
struct RadiusNativePaneSidebarGeometry {
  static let hysteresis: CGFloat = 6
  let bounds: CGRect
  let items: [RadiusTabPresentationItem]
  func destination(at point: CGPoint, sourceTabID: Int,
    previous: RadiusNativeDragSession.Destination) -> RadiusNativeDragSession.Destination? {
    let region = previous.isSidebar ? bounds.insetBy(dx: -Self.hysteresis, dy: -Self.hysteresis) : bounds
    guard !bounds.isEmpty, region.contains(point) else { return nil }
    let sample = CGPoint(x: min(bounds.maxX - 0.001, max(bounds.minX, point.x)),
      y: min(bounds.maxY - 0.001, max(bounds.minY, point.y)))
    var drop = RadiusNativePaneSidebarDrop.resolve(point: sample, bounds: bounds,
      items: items, sourceTabID: sourceTabID)
    if let candidate = drop, let accepted = previous.sidebarDrop,
      candidate != accepted, accepted.acceptanceBounds.insetBy(dx: -Self.hysteresis, dy: -Self.hysteresis).contains(sample),
      items.contains(where: { $0.tabIds.contains(accepted.targetTabID) }) {
      drop = accepted
    }
    return .sidebar(preview: drop ?? previous.sidebarPreview, drop: drop)
  }
}
