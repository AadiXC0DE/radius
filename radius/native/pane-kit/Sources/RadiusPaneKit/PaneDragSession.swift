import Foundation

public struct PaneDropTarget: Equatable, Sendable {
  public let paneID: String
  public let zone: PaneDropZone
  public let indicator: CGRect
  public init(paneID: String, zone: PaneDropZone, indicator: CGRect) {
    self.paneID = paneID; self.zone = zone; self.indicator = indicator
  }
}

/// Deterministic gesture state. Geometry is captured once at press time: animated
/// neighbors can never move their own hit targets out from under the pointer.
public struct PaneDragSession: Sendable {
  public enum Phase: Equatable, Sendable { case idle, pressed, dragging, ended, cancelled }
  public enum Completion: Equatable, Sendable {
    case click(String), move(PaneMoveIntent), cancelled, noTarget
  }
  public private(set) var phase: Phase = .idle
  public private(set) var target: PaneDropTarget?
  public private(set) var location: CGPoint?
  public private(set) var snapshot: PaneSnapshot?
  public private(set) var sourceID: String?
  public private(set) var sessionID = UUID()
  private var geometry: PaneGeometry?
  private var origin = CGPoint.zero
  private let activationDistance: CGFloat
  private let hysteresis: CGFloat

  public init(activationDistance: CGFloat = 3, hysteresis: CGFloat = 6) {
    self.activationDistance = activationDistance.isFinite ? max(0, activationDistance) : 3
    self.hysteresis = hysteresis.isFinite ? max(0, hysteresis) : 6
  }

  public mutating func begin(sourceID: String, at point: CGPoint, snapshot: PaneSnapshot,
                             geometry: PaneGeometry) throws {
    guard point.x.isFinite, point.y.isFinite, snapshot.root.paneIDs.contains(sourceID),
      Set(geometry.order) == Set(snapshot.root.paneIDs), geometry.order.count == snapshot.root.paneIDs.count,
      Set(geometry.frames.keys) == Set(geometry.order),
      geometry.frames.values.allSatisfy({ $0.isFinitePaneRect && !$0.isEmpty }),
      geometry.frames[sourceID] != nil else { throw PaneLayoutError.invalidGeometry }
    self.snapshot = snapshot; self.geometry = geometry; self.sourceID = sourceID
    origin = point; location = point; phase = .pressed; target = nil; sessionID = UUID()
  }

  @discardableResult public mutating func update(to point: CGPoint) -> PaneDropTarget? {
    guard phase == .pressed || phase == .dragging, point.x.isFinite, point.y.isFinite else { return target }
    location = point
    if phase == .pressed {
      guard hypot(point.x - origin.x, point.y - origin.y) >= activationDistance else { return nil }
      phase = .dragging
    }
    guard let geometry else { return nil }
    target = Self.resolveTarget(at: point, geometry: geometry, excluding: sourceID,
      previous: target, hysteresis: hysteresis)
    return target
  }

  /// Top/bottom must be this many times closer (in normalized terms) than
  /// left/right to win a split sector: side-by-side splits own most of a page,
  /// and stacked splits stay reachable along its top and bottom edges.
  public static let verticalEdgeBias: CGFloat = 2

  /// The split side for a drop that has no centre target. Every point of the
  /// pane is a split target (nearest edge, with `verticalEdgeBias`). A shown
  /// side is kept until another beats it by `margin` points, so a corner does
  /// not depend on which side was entered first and a still pointer never
  /// flickers between sides.
  public static func edgeZone(at point: CGPoint, in frame: CGRect, previous: PaneDropZone?,
                              margin: CGFloat = 12) -> PaneDropZone? {
    guard point.x.isFinite, point.y.isFinite, frame.width > 0, frame.height > 0,
      frame.contains(point) else { return nil }
    let x = (point.x - frame.minX) / frame.width, y = (point.y - frame.minY) / frame.height
    let scores: [(PaneDropZone, CGFloat)] = [(.left, x), (.right, 1 - x),
      (.top, y * verticalEdgeBias), (.bottom, (1 - y) * verticalEdgeBias)]
    let nearest = scores.min { $0.1 < $1.1 }!
    if let previous, let score = scores.first(where: { $0.0 == previous })?.1,
      score - nearest.1 <= margin / min(frame.width, frame.height) { return previous }
    return nearest.0
  }

  /// Shared frozen-geometry resolver for pane-title and sidebar-origin drags.
  /// Pane-title drags can swap onto a pane's centre. Without `allowsCenter`
  /// (a tab dragged in from the sidebar), the whole pane is split sectors.
  public static func resolveTarget(at point: CGPoint, geometry: PaneGeometry,
    excluding sourceID: String?, previous: PaneDropTarget?, hysteresis: CGFloat = 6,
    allowsCenter: Bool = true) -> PaneDropTarget? {
    guard point.x.isFinite, point.y.isFinite else { return nil }
    if !allowsCenter {
      for id in geometry.order where id != sourceID {
        guard let frame = geometry.frames[id], frame.contains(point),
          let zone = edgeZone(at: point, in: frame,
            previous: previous?.paneID == id ? previous?.zone : nil) else { continue }
        return .init(paneID: id, zone: zone, indicator: indicator(zone, in: frame))
      }
      return nil
    }
    // Retain a target only inside its original pane and its expanded zone.
    if let target = previous, target.paneID != sourceID,
      let frame = geometry.frames[target.paneID], frame.contains(point),
      zoneRect(target.zone, in: frame).insetBy(dx: -hysteresis, dy: -hysteresis).contains(point) { return target }
    for id in geometry.order where id != sourceID {
      guard let frame = geometry.frames[id], frame.contains(point) else { continue }
      let x = (point.x - frame.minX) / frame.width, y = (point.y - frame.minY) / frame.height
      let distances: [(PaneDropZone, CGFloat)] = [(.left, x), (.right, 1 - x), (.top, y), (.bottom, 1 - y)]
      let nearest = distances.min { $0.1 < $1.1 }!
      let zone: PaneDropZone = nearest.1 < 0.25 ? nearest.0 : .center
      return .init(paneID: id, zone: zone, indicator: indicator(zone, in: frame))
    }
    return nil
  }

  public var intent: PaneMoveIntent? {
    guard phase == .dragging, let snapshot, let sourceID, let target else { return nil }
    return .init(sessionID: sessionID, layoutID: snapshot.layoutID, expectedRevision: snapshot.revision,
                 sourceID: sourceID, targetID: target.paneID, zone: target.zone)
  }

  public mutating func end(at point: CGPoint, current: PaneSnapshot) -> Completion {
    guard phase == .pressed || phase == .dragging, current == snapshot,
      point.x.isFinite, point.y.isFinite else { cancel(); return .cancelled }
    if phase == .pressed {
      phase = .ended
      return sourceID.map(Completion.click) ?? .cancelled
    }
    update(to: point)
    let move = intent
    phase = .ended; target = nil
    return move.map(Completion.move) ?? .noTarget
  }

  public mutating func cancel() { phase = .cancelled; target = nil }

  private static func zoneRect(_ zone: PaneDropZone, in r: CGRect) -> CGRect {
    switch zone {
    case .center: return r.insetBy(dx: r.width * 0.25, dy: r.height * 0.25)
    case .left: return CGRect(x: r.minX, y: r.minY, width: r.width * 0.25, height: r.height)
    case .right: return CGRect(x: r.maxX - r.width * 0.25, y: r.minY, width: r.width * 0.25, height: r.height)
    case .top: return CGRect(x: r.minX, y: r.minY, width: r.width, height: r.height * 0.25)
    case .bottom: return CGRect(x: r.minX, y: r.maxY - r.height * 0.25, width: r.width, height: r.height * 0.25)
    }
  }
  private static func indicator(_ zone: PaneDropZone, in r: CGRect) -> CGRect {
    switch zone {
    case .center: return r
    case .left: return CGRect(x: r.minX, y: r.minY, width: r.width / 2, height: r.height)
    case .right: return CGRect(x: r.midX, y: r.minY, width: r.width / 2, height: r.height)
    case .top: return CGRect(x: r.minX, y: r.minY, width: r.width, height: r.height / 2)
    case .bottom: return CGRect(x: r.minX, y: r.midY, width: r.width, height: r.height / 2)
    }
  }
}
