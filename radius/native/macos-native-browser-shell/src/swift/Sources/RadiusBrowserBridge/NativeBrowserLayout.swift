import CElectronNativeBrowser
import Foundation

/// Exact engine identity. Swift String equality normalizes Unicode; native
/// layout IDs are byte identities and must not merge NFC/NFD spellings.
public struct NativeBrowserLayoutID: Hashable, Sendable {
  public let value: String
  private let utf8: Data
  init(value: String, utf8: Data) { self.value = value; self.utf8 = utf8 }
  public static func == (lhs: Self, rhs: Self) -> Bool { lhs.utf8 == rhs.utf8 }
  public func hash(into hasher: inout Hasher) { hasher.combine(utf8) }
}

public enum NativeBrowserLayoutKind: UInt32, Sendable {
  case leaf = 0, horizontal = 1, vertical = 2
}

public struct NativeBrowserLayoutChild: Equatable, Sendable {
  public let nodeIndex: Int
  /// Nil means engine sizes absent. Explicit weights remain unnormalized.
  public let size: Double?
}

public struct NativeBrowserLayoutNode: Equatable, Sendable {
  public let id: NativeBrowserLayoutID
  public let metadataJSON: String?
  public let kind: NativeBrowserLayoutKind
  public let webContentsID: Int32?
  public let children: [NativeBrowserLayoutChild]
}

public struct NativeBrowserLayoutSlot: Equatable, Sendable {
  public let id: NativeBrowserLayoutID
  public let metadataJSON: String?
  public let rootNodeIndex: Int
}

/// Flat immutable engine forest: no synthesized split geometry or second tab
/// model. Child indices refer to nodes; slot and child arrays retain exact order.
public struct NativeBrowserLayout: Equatable, Sendable {
  public let snapshot: NativeBrowserSnapshot
  public let slots: [NativeBrowserLayoutSlot]
  public let nodes: [NativeBrowserLayoutNode]
  public let activeSlotIndex: Int?
  public let focusedNodeIndex: Int?
  public let tabIDsInOrder: [Int32]
}

// Copy all C-owned values before release. No pointer crosses into a worker.
struct NativeBrowserLayoutWire: Sendable {
  struct Text: Sendable {
    let offset: UInt64
    let length: UInt64
    init(_ value: ElectronNativeBrowserTextV1) { offset = value.offset; length = value.length }
  }
  struct Slot: Sendable {
    let id: Text, metadata: Text
    let root: UInt32, reserved: UInt32
  }
  struct Node: Sendable {
    let id: Text, metadata: Text
    let first: UInt32, count: UInt32, kind: UInt32
    let tabID: Int32
  }
  struct Child: Sendable {
    let node: UInt32, hasSize: UInt32
    let size: Double
  }
  let snapshot: NativeBrowserSnapshot
  let slots: [Slot]
  let nodes: [Node]
  let children: [Child]
  let bytes: Data
  let active: Int32, focused: Int32

  init(view: ElectronNativeBrowserLayoutViewV1, owner: UUID) throws {
    let maximum = UInt64(ELECTRON_NATIVE_BROWSER_MAX_LAYOUT_NODES)
    guard view.state.reserved == 0,
          view.state.tab_count == 0 || (view.state.model_revision > 0 && view.presentation_revision > 0),
          view.slot_count <= maximum,
          view.node_count <= maximum, view.child_count <= maximum,
          view.slot_count <= UInt64(view.state.tab_count),
          view.utf8_length <= UInt64(ELECTRON_NATIVE_BROWSER_MAX_LAYOUT_TEXT_BYTES),
          view.slot_count == 0 || view.slots != nil,
          view.node_count == 0 || view.nodes != nil,
          view.child_count == 0 || view.children != nil,
          view.utf8_length == 0 || view.utf8 != nil else { throw NativeBrowserClientError.invalidABI }
    snapshot = NativeBrowserSnapshot(view.state, owner: owner, presentationRevision: view.presentation_revision)
    slots = UnsafeBufferPointer(start: view.slots, count: Int(view.slot_count)).map {
      Slot(id: Text($0.id), metadata: Text($0.metadata_json), root: $0.root_node_index, reserved: $0.reserved)
    }
    nodes = UnsafeBufferPointer(start: view.nodes, count: Int(view.node_count)).map {
      Node(id: Text($0.id), metadata: Text($0.metadata_json), first: $0.first_child,
           count: $0.child_count, kind: $0.kind, tabID: $0.web_contents_id)
    }
    children = UnsafeBufferPointer(start: view.children, count: Int(view.child_count)).map {
      Child(node: $0.node_index, hasSize: $0.has_size, size: $0.size)
    }
    bytes = view.utf8_length == 0 ? Data() : Data(bytes: view.utf8!, count: Int(view.utf8_length))
    active = view.active_slot_index; focused = view.focused_node_index
  }

  func decode() throws -> NativeBrowserLayout {
    try Task.checkCancellation()
    func text(_ value: Text) throws -> (String, Data) {
      guard value.offset <= UInt64(bytes.count), value.length <= UInt64(bytes.count) - value.offset else {
        throw NativeBrowserClientError.invalidABI
      }
      let data = bytes.subdata(in: Int(value.offset)..<Int(value.offset + value.length))
      guard let decoded = String(data: data, encoding: .utf8) else { throw NativeBrowserClientError.invalidABI }
      return (decoded, data)
    }
    var ids = Set<NativeBrowserLayoutID>()
    func identity(_ value: Text) throws -> NativeBrowserLayoutID {
      let (string, data) = try text(value)
      let id = NativeBrowserLayoutID(value: string, utf8: data)
      guard !data.isEmpty, ids.insert(id).inserted else { throw NativeBrowserClientError.invalidABI }
      return id
    }
    func metadata(_ value: Text) throws -> String? {
      let (string, _) = try text(value)
      return value.length == 0 ? nil : string
    }
    let decodedSlots = try slots.map { slot in
      guard slot.reserved == 0, slot.root < nodes.count else { throw NativeBrowserClientError.invalidABI }
      return try NativeBrowserLayoutSlot(id: identity(slot.id), metadataJSON: metadata(slot.metadata), rootNodeIndex: Int(slot.root))
    }
    var usedEdges = Set<Int>()
    let decodedNodes = try nodes.map { node in
      try Task.checkCancellation()
      guard let kind = NativeBrowserLayoutKind(rawValue: node.kind),
            UInt64(node.first) <= UInt64(children.count),
            UInt64(node.count) <= UInt64(children.count) - UInt64(node.first),
            (kind == .leaf && node.tabID > 0 && node.count == 0 && node.first == 0) ||
              (kind != .leaf && node.tabID == -1 && node.count >= 2) else {
        throw NativeBrowserClientError.invalidABI
      }
      let edges = try (Int(node.first)..<Int(node.first + node.count)).map { index in
        let child = children[index]
        guard usedEdges.insert(index).inserted, child.node < nodes.count, child.hasSize <= 1,
              child.hasSize == 0 ? child.size == 0 : child.size.isFinite && child.size > 0 else {
          throw NativeBrowserClientError.invalidABI
        }
        return NativeBrowserLayoutChild(nodeIndex: Int(child.node), size: child.hasSize == 1 ? child.size : nil)
      }
      guard edges.allSatisfy({ ($0.size == nil) == (edges.first?.size == nil) }) else {
        throw NativeBrowserClientError.invalidABI
      }
      return try NativeBrowserLayoutNode(id: identity(node.id), metadataJSON: metadata(node.metadata),
        kind: kind, webContentsID: kind == .leaf ? node.tabID : nil, children: edges)
    }
    guard usedEdges.count == children.count else { throw NativeBrowserClientError.invalidABI }
    // Iterative walk rejects cycles, shared children, unreachable nodes, repeated
    // tabs, wrong focus and excessive depth without recursive Swift stack use.
    var seen = Set<Int>(), tabs = Set<Int32>(), order = [Int32]()
    var focusSlot: Int?
    for (slotIndex, slot) in decodedSlots.enumerated() {
      var stack = [(slot.rootNodeIndex, 1)]
      while let (index, depth) = stack.popLast() {
        try Task.checkCancellation()
        guard depth <= Int(ELECTRON_NATIVE_BROWSER_MAX_LAYOUT_DEPTH), seen.insert(index).inserted else {
          throw NativeBrowserClientError.invalidABI
        }
        let node = decodedNodes[index]
        if let tab = node.webContentsID {
          guard tabs.insert(tab).inserted else { throw NativeBrowserClientError.invalidABI }
          order.append(tab)
          if index == focused { focusSlot = slotIndex }
        }
        stack.append(contentsOf: node.children.reversed().map { ($0.nodeIndex, depth + 1) })
      }
    }
    guard seen.count == nodes.count, order.count == snapshot.tabCount else { throw NativeBrowserClientError.invalidABI }
    if slots.isEmpty {
      guard active == -1, focused == -1, snapshot.activeWebContentsID == -1 else { throw NativeBrowserClientError.invalidABI }
    } else {
      guard active >= 0, active < slots.count, focused >= 0, focused < nodes.count,
            focusSlot == Int(active), decodedNodes[Int(focused)].webContentsID == snapshot.activeWebContentsID else {
        throw NativeBrowserClientError.invalidABI
      }
    }
    return NativeBrowserLayout(snapshot: snapshot, slots: decodedSlots, nodes: decodedNodes,
      activeSlotIndex: active < 0 ? nil : Int(active), focusedNodeIndex: focused < 0 ? nil : Int(focused), tabIDsInOrder: order)
  }
}
