import CElectronNativeBrowser
import Foundation

public struct NativeBrowserToken: Hashable, Sendable {
  public let high: UInt64
  public let low: UInt64
  init(_ token: ElectronNativeBrowserTokenV1) { high = token.high; low = token.low }
  var isEmpty: Bool { high == 0 && low == 0 }
}

public struct NativeBrowserTabFlags: OptionSet, Sendable {
  public let rawValue: UInt32
  public init(rawValue: UInt32) { self.rawValue = rawValue }
  public static let pinned = Self(rawValue: UInt32(ELECTRON_NATIVE_TAB_PINNED))
  public static let active = Self(rawValue: UInt32(ELECTRON_NATIVE_TAB_ACTIVE))
  public static let selected = Self(rawValue: UInt32(ELECTRON_NATIVE_TAB_SELECTED))
  public static let loading = Self(rawValue: UInt32(ELECTRON_NATIVE_TAB_LOADING))
  public static let audible = Self(rawValue: UInt32(ELECTRON_NATIVE_TAB_AUDIBLE))
  public static let muted = Self(rawValue: UInt32(ELECTRON_NATIVE_TAB_MUTED))
  public static let discarded = Self(rawValue: UInt32(ELECTRON_NATIVE_TAB_DISCARDED))
  public static let frozen = Self(rawValue: UInt32(ELECTRON_NATIVE_TAB_FROZEN))
  public static let needsAttention = Self(rawValue: UInt32(ELECTRON_NATIVE_TAB_NEEDS_ATTENTION))
  public static let materialized = Self(rawValue: UInt32(ELECTRON_NATIVE_TAB_MATERIALIZED))
}

public struct NativeBrowserTab: Equatable, Sendable {
  public let webContentsID: Int32
  public let flags: NativeBrowserTabFlags
  public let group: NativeBrowserToken?
  public let split: NativeBrowserToken?
  public let title: String
  public let url: String
}

public struct NativeBrowserGroup: Equatable, Sendable {
  public let id: NativeBrowserToken
  public let nativeGroupID: Int32?
  public let collapsed: Bool
  public let color: UInt32
  public let title: String
}

/// Immutable observation in engine order, not a mutable browser-domain model.
public struct NativeBrowserCatalog: Equatable, Sendable {
  public let snapshot: NativeBrowserSnapshot
  public let tabs: [NativeBrowserTab]
  public let groups: [NativeBrowserGroup]
}

// No borrowed pointers or unchecked Sendable wrappers leave capture(). Swift
// owns these values before the native catalog is released. UTF-8 decoding and
// cross-record validation run in a cancellable worker, not in the UI callback.
struct NativeBrowserCatalogWire: Sendable {
  struct Text: Sendable {
    let offset: UInt64
    let length: UInt64
    init(_ span: ElectronNativeBrowserTextV1) { offset = span.offset; length = span.length }
  }
  struct Tab: Sendable {
    let id: Int32
    let flags: UInt32
    let group: NativeBrowserToken
    let split: NativeBrowserToken
    let title: Text
    let url: Text
  }
  struct Group: Sendable {
    let id: NativeBrowserToken
    let nativeID: Int32
    let collapsed: UInt32
    let color: UInt32
    let reserved: UInt32
    let title: Text
  }
  let snapshot: NativeBrowserSnapshot
  let tabs: [Tab]
  let groups: [Group]
  let utf8: Data

  init(view: ElectronNativeBrowserCatalogViewV1, owner: UUID) throws {
    guard view.tab_count == view.state.tab_count,
          view.tab_count <= UInt64(Int.max / MemoryLayout<ElectronNativeBrowserTabV1>.stride),
          view.group_count <= view.tab_count,
          view.group_count <= UInt64(Int.max / MemoryLayout<ElectronNativeBrowserGroupV1>.stride),
          view.utf8_length <= UInt64(Int.max),
          view.tab_count == 0 || view.tabs != nil,
          view.group_count == 0 || view.groups != nil,
          view.utf8_length == 0 || view.utf8 != nil else {
      throw NativeBrowserClientError.invalidABI
    }
    snapshot = NativeBrowserSnapshot(view.state, owner: owner,
                                     presentationRevision: view.presentation_revision)
    tabs = UnsafeBufferPointer(start: view.tabs, count: Int(view.tab_count)).map {
      Tab(id: $0.web_contents_id, flags: $0.flags, group: NativeBrowserToken($0.group),
          split: NativeBrowserToken($0.split), title: Text($0.title), url: Text($0.url))
    }
    groups = UnsafeBufferPointer(start: view.groups, count: Int(view.group_count)).map {
      Group(id: NativeBrowserToken($0.id), nativeID: $0.native_group_id,
            collapsed: $0.collapsed, color: $0.color, reserved: $0.reserved, title: Text($0.title))
    }
    utf8 = view.utf8_length == 0 ? Data() : Data(bytes: view.utf8!, count: Int(view.utf8_length))
  }

  func decode() throws -> NativeBrowserCatalog {
    try Task.checkCancellation()
    func text(_ span: Text) throws -> String {
      let count = UInt64(utf8.count)
      guard span.offset <= count, span.length <= count - span.offset,
            let decoded = String(data: utf8.subdata(in: Int(span.offset)..<Int(span.offset + span.length)),
                                 encoding: .utf8) else {
        throw NativeBrowserClientError.invalidABI
      }
      return decoded
    }
    var groupIDs = Set<NativeBrowserToken>()
    let decodedGroups = try groups.map { group in
      try Task.checkCancellation()
      guard !group.id.isEmpty, groupIDs.insert(group.id).inserted,
            group.nativeID >= -1, group.collapsed <= 1, group.color <= 8, group.reserved == 0 else {
        throw NativeBrowserClientError.invalidABI
      }
      return NativeBrowserGroup(id: group.id, nativeGroupID: group.nativeID < 0 ? nil : group.nativeID,
                                collapsed: group.collapsed == 1, color: group.color, title: try text(group.title))
    }
    var tabIDs = Set<Int32>()
    var activeIDs = [Int32]()
    let decodedTabs = try tabs.map { tab in
      try Task.checkCancellation()
      guard tab.id >= 0, tabIDs.insert(tab.id).inserted,
            tab.group.isEmpty || groupIDs.contains(tab.group) else {
        throw NativeBrowserClientError.invalidABI
      }
      let flags = NativeBrowserTabFlags(rawValue: tab.flags)
      if flags.contains(.active) { activeIDs.append(tab.id) }
      return NativeBrowserTab(webContentsID: tab.id, flags: flags,
                              group: tab.group.isEmpty ? nil : tab.group,
                              split: tab.split.isEmpty ? nil : tab.split,
                              title: try text(tab.title), url: try text(tab.url))
    }
    guard (tabs.isEmpty && activeIDs.isEmpty && snapshot.activeWebContentsID == -1) ||
            (!tabs.isEmpty && activeIDs == [snapshot.activeWebContentsID]) else {
      throw NativeBrowserClientError.invalidABI
    }
    return NativeBrowserCatalog(snapshot: snapshot, tabs: decodedTabs, groups: decodedGroups)
  }
}
