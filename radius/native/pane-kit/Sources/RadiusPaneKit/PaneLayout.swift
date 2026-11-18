import Foundation

/// Shared short-interaction token. Browser-shell configuration aliases this value.
public enum PaneTiming {
  public static let interactionDurationMilliseconds: Double = 80
  public static let interactionDuration = interactionDurationMilliseconds / 1_000
}

public enum PaneAxis: String, Codable, Sendable { case horizontal, vertical }
public enum PaneDropZone: String, Codable, CaseIterable, Sendable {
  case center, left, right, top, bottom
  var axis: PaneAxis { self == .left || self == .right ? .horizontal : .vertical }
  var insertsBefore: Bool { self == .left || self == .top }
}

/// A projection of host-owned state. No browser handles, content, or ownership live here.
public indirect enum PaneNode: Codable, Equatable, Sendable {
  case pane(String)
  case split(id: String, axis: PaneAxis, children: [PaneNode], weights: [Double])

  public var id: String {
    switch self { case .pane(let id), .split(let id, _, _, _): return id }
  }
  public var paneIDs: [String] {
    switch self {
    case .pane(let id): return [id]
    case .split(_, _, let children, _): return children.flatMap(\.paneIDs)
    }
  }
}

public enum PaneLayoutError: Error, Equatable {
  case invalidNode(String), duplicateID(String), invalidWeights(String), excessiveDepth
  case invalidGeometry, insufficientSpace, staleRevision, invalidMove, unsupportedVersion
}

public struct PaneSnapshot: Codable, Equatable, Sendable {
  public let layoutID: String
  public let revision: UInt64
  public let root: PaneNode
  public let focusedPaneID: String?

  public init(layoutID: String, revision: UInt64, root: PaneNode, focusedPaneID: String? = nil) throws {
    var ids = Set<String>()
    func validate(_ node: PaneNode, depth: Int) throws {
      guard depth <= 64 else { throw PaneLayoutError.excessiveDepth }
      guard !node.id.isEmpty else { throw PaneLayoutError.invalidNode(node.id) }
      guard ids.insert(node.id).inserted else { throw PaneLayoutError.duplicateID(node.id) }
      if case .split(let id, _, let children, let weights) = node {
        guard children.count >= 2 else { throw PaneLayoutError.invalidNode(id) }
        guard weights.count == children.count, weights.allSatisfy({ $0.isFinite && $0 > 0 }),
          weights.reduce(0, +).isFinite else { throw PaneLayoutError.invalidWeights(id) }
        for child in children { try validate(child, depth: depth + 1) }
      }
    }
    guard !layoutID.isEmpty else { throw PaneLayoutError.invalidNode(layoutID) }
    try validate(root, depth: 0)
    if let focusedPaneID, !root.paneIDs.contains(focusedPaneID) { throw PaneLayoutError.invalidNode(focusedPaneID) }
    self.layoutID = layoutID; self.revision = revision; self.root = root; self.focusedPaneID = focusedPaneID
  }

  private enum CodingKeys: String, CodingKey { case formatVersion, layoutID, revision, root, focusedPaneID }
  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    guard try c.decode(Int.self, forKey: .formatVersion) == 1 else { throw PaneLayoutError.unsupportedVersion }
    try self.init(layoutID: c.decode(String.self, forKey: .layoutID), revision: c.decode(UInt64.self, forKey: .revision),
      root: c.decode(PaneNode.self, forKey: .root), focusedPaneID: c.decodeIfPresent(String.self, forKey: .focusedPaneID))
  }
  public func encode(to encoder: Encoder) throws {
    var c = encoder.container(keyedBy: CodingKeys.self)
    try c.encode(1, forKey: .formatVersion); try c.encode(layoutID, forKey: .layoutID)
    try c.encode(revision, forKey: .revision); try c.encode(root, forKey: .root)
    try c.encodeIfPresent(focusedPaneID, forKey: .focusedPaneID)
  }
}

public struct PaneMoveIntent: Equatable, Sendable {
  public let sessionID: UUID
  public let layoutID: String
  public let expectedRevision: UInt64
  public let sourceID: String
  public let targetID: String
  public let zone: PaneDropZone
  public init(sessionID: UUID = UUID(), layoutID: String, expectedRevision: UInt64,
              sourceID: String, targetID: String, zone: PaneDropZone) {
    self.sessionID = sessionID; self.layoutID = layoutID; self.expectedRevision = expectedRevision
    self.sourceID = sourceID; self.targetID = targetID; self.zone = zone
  }
}

public enum PanePreview {
  /// Cross-slot insertion projection only; the browser owns the actual move.
  public static func inserting(_ sourceID: String, beside targetID: String,
                               zone: PaneDropZone, in snapshot: PaneSnapshot) throws -> PaneSnapshot {
    guard !snapshot.root.paneIDs.contains(sourceID), snapshot.root.paneIDs.contains(targetID) else {
      throw PaneLayoutError.invalidMove
    }
    func replace(_ node: PaneNode) -> PaneNode {
      switch node {
      case .pane(let id):
        guard id == targetID else { return node }
        if zone == .center { return .pane(sourceID) }
        return .split(id: "sidebar-insertion-" + sourceID, axis: zone.axis,
          children: zone.insertsBefore ? [.pane(sourceID), node] : [node, .pane(sourceID)], weights: [1, 1])
      case .split(let id, let axis, let children, let weights):
        return .split(id: id, axis: axis, children: children.map(replace), weights: weights)
      }
    }
    return try .init(layoutID: snapshot.layoutID, revision: snapshot.revision, root: replace(snapshot.root))
  }

  /// Preview the visible slot after extracting one pane. Native focus is
  /// unchanged: extracting the focused pane makes that pane its own slot.
  /// Otherwise collapse its old branch and retain the remaining focused slot.
  public static func extracting(_ sourceID: String, from snapshot: PaneSnapshot) throws -> PaneSnapshot {
    guard snapshot.root.paneIDs.count > 1, snapshot.root.paneIDs.contains(sourceID) else {
      throw PaneLayoutError.invalidMove
    }
    let root: PaneNode
    if snapshot.focusedPaneID == sourceID { root = .pane(sourceID) }
    else {
      guard let remaining = removing(sourceID, from: snapshot.root) else { throw PaneLayoutError.invalidMove }
      root = remaining
    }
    return try .init(layoutID: snapshot.layoutID, revision: snapshot.revision,
      root: root, focusedPaneID: snapshot.focusedPaneID)
  }

  private static func removing(_ sourceID: String, from node: PaneNode) -> PaneNode? {
    switch node {
    case .pane(let id): return id == sourceID ? nil : node
    case .split(let id, let axis, let children, let weights):
      let remaining = zip(children, weights).compactMap { child, weight -> (PaneNode, Double)? in
        removing(sourceID, from: child).map { ($0, weight) }
      }
      if remaining.count == 1 { return remaining[0].0 }
      guard !remaining.isEmpty else { return nil }
      return .split(id: id, axis: axis, children: remaining.map(\.0), weights: remaining.map(\.1))
    }
  }

  public static func resizing(_ snapshot: PaneSnapshot, splitID: String, weights: [Double]) throws -> PaneSnapshot {
    var found = false
    func replace(_ node: PaneNode) -> PaneNode {
      guard case .split(let id, let axis, let children, let existing) = node else { return node }
      if id == splitID { found = true }
      return .split(id: id, axis: axis, children: children.map(replace), weights: id == splitID ? weights : existing)
    }
    let root = replace(snapshot.root)
    guard found else { throw PaneLayoutError.invalidMove }
    return try .init(layoutID: snapshot.layoutID, revision: snapshot.revision, root: root,
                     focusedPaneID: snapshot.focusedPaneID)
  }

  /// Pure preview only. A browser host MUST translate the intent to its native transaction,
  /// never install this tree as browser truth. Non-browser hosts may accept the projection.
  public static func project(_ intent: PaneMoveIntent, in snapshot: PaneSnapshot) throws -> PaneSnapshot {
    guard intent.layoutID == snapshot.layoutID, intent.expectedRevision == snapshot.revision else {
      throw PaneLayoutError.staleRevision
    }
    let ids = snapshot.root.paneIDs
    guard intent.sourceID != intent.targetID, ids.contains(intent.sourceID), ids.contains(intent.targetID) else {
      throw PaneLayoutError.invalidMove
    }
    func swapped(_ node: PaneNode) -> PaneNode {
      switch node {
      case .pane(let id): return .pane(id == intent.sourceID ? intent.targetID : id == intent.targetID ? intent.sourceID : id)
      case .split(let id, let axis, let children, let weights):
        return .split(id: id, axis: axis, children: children.map(swapped), weights: weights)
      }
    }
    func inserting(_ node: PaneNode) -> PaneNode {
      switch node {
      case .pane(let id):
        guard id == intent.targetID else { return node }
        let pair: [PaneNode] = intent.zone.insertsBefore ? [.pane(intent.sourceID), node] : [node, .pane(intent.sourceID)]
        return .split(id: "pane-preview-\(intent.sessionID)", axis: intent.zone.axis, children: pair, weights: [1, 1])
      case .split(let id, let axis, let children, let weights):
        return .split(id: id, axis: axis, children: children.map(inserting), weights: weights)
      }
    }
    let root: PaneNode
    if intent.zone == .center { root = swapped(snapshot.root) }
    else {
      guard let remaining = removing(intent.sourceID, from: snapshot.root) else { throw PaneLayoutError.invalidMove }
      root = inserting(remaining)
    }
    return try PaneSnapshot(layoutID: snapshot.layoutID, revision: snapshot.revision, root: root,
                            focusedPaneID: snapshot.focusedPaneID)
  }
}
