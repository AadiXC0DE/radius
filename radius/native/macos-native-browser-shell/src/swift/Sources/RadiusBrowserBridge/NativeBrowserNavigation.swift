import CElectronNativeBrowser
import Foundation

public struct NativeBrowserNavigationFlags: OptionSet, Sendable {
  public let rawValue: UInt32
  public init(rawValue: UInt32) { self.rawValue = rawValue }
  public static let loading = Self(rawValue: UInt32(ELECTRON_NATIVE_NAV_LOADING))
  public static let canGoBack = Self(rawValue: UInt32(ELECTRON_NATIVE_NAV_CAN_GO_BACK))
  public static let canGoForward = Self(rawValue: UInt32(ELECTRON_NATIVE_NAV_CAN_GO_FORWARD))
  // A button can be enabled when direct traversal is disallowed by Chromium's
  // history intervention. Preserve both facts; never simulate index +/- 1.
  public static let backButtonEnabled = Self(rawValue: UInt32(ELECTRON_NATIVE_NAV_BACK_BUTTON_ENABLED))
  public static let forwardButtonEnabled = Self(rawValue: UInt32(ELECTRON_NATIVE_NAV_FORWARD_BUTTON_ENABLED))
  public static let initial = Self(rawValue: UInt32(ELECTRON_NATIVE_NAV_INITIAL))
}

public struct NativeBrowserNavigationEntryFlags: OptionSet, Sendable {
  public let rawValue: UInt32
  public init(rawValue: UInt32) { self.rawValue = rawValue }
  public static let initial = Self(rawValue: UInt32(ELECTRON_NATIVE_NAV_ENTRY_INITIAL))
  public static let hasPostData = Self(rawValue: UInt32(ELECTRON_NATIVE_NAV_ENTRY_HAS_POST_DATA))
  public static let error = Self(rawValue: UInt32(ELECTRON_NATIVE_NAV_ENTRY_ERROR))
}

public struct NativeBrowserNavigationEntry: Equatable, Sendable {
  public let id: Int32
  public let index: Int32
  public let flags: NativeBrowserNavigationEntryFlags
  public let transition: UInt32
  public let httpStatusCode: Int32
  public let title: String
  public let url: String
  public let virtualURL: String
  public let originalURL: String
  public let faviconURL: String
}

/// Immutable controller observation, not a Swift navigation/history model.
/// A decoded result may already be older than a newer window invalidation.
public struct NativeBrowserNavigation: Equatable, Sendable {
  public let snapshot: NativeBrowserSnapshot
  public let webContentsID: Int32
  public let navigationRevision: UInt64
  public let presentationRevision: UInt64
  public let document: NativeBrowserToken?
  public let flags: NativeBrowserNavigationFlags
  public let currentIndex: Int32?
  public let committedIndex: Int32?
  public let pendingIndex: Int32?
  public let pendingEntryID: Int32?
  public let committedURL: String
  public let visibleURL: String
  public let pendingURL: String
  public let entries: [NativeBrowserNavigationEntry]
}

// Only owned scalar/byte values cross into the decoding worker. Native handles
// and borrowed spans are released synchronously on the calling main actor.
struct NativeBrowserNavigationWire: Sendable {
  struct Text: Sendable {
    let offset: UInt64
    let length: UInt64
    init(_ span: ElectronNativeBrowserTextV1) { offset = span.offset; length = span.length }
  }
  struct Entry: Sendable {
    let id: Int32
    let index: Int32
    let flags: UInt32
    let transition: UInt32
    let httpStatus: Int32
    let reserved: UInt32
    let title: Text
    let url: Text
    let virtualURL: Text
    let originalURL: Text
    let faviconURL: Text
  }
  let snapshot: NativeBrowserSnapshot
  let id: Int32
  let navigationRevision: UInt64
  let presentationRevision: UInt64
  let document: NativeBrowserToken
  let flags: UInt32
  let currentIndex: Int32
  let committedIndex: Int32
  let pendingIndex: Int32
  let pendingID: Int32
  let committedURL: Text
  let visibleURL: Text
  let pendingURL: Text
  let entries: [Entry]
  let utf8: Data

  init(view: ElectronNativeBrowserNavigationViewV1, owner: UUID, requestedID: Int32) throws {
    guard requestedID > 0, view.web_contents_id == requestedID,
          view.state.model_revision > 0, view.state.layout_revision > 0,
          view.state.reserved == 0, view.navigation_revision > 0,
          view.presentation_revision > 0, view.window_presentation_revision > 0,
          view.entry_count <= UInt64(ELECTRON_NATIVE_BROWSER_MAX_NAVIGATION_ENTRIES),
          view.utf8_length <= UInt64(ELECTRON_NATIVE_BROWSER_MAX_NAVIGATION_TEXT_BYTES),
          view.entry_count == 0 || view.entries != nil,
          view.utf8_length == 0 || view.utf8 != nil else {
      throw NativeBrowserClientError.invalidABI
    }
    snapshot = NativeBrowserSnapshot(view.state, owner: owner,
                                     presentationRevision: view.window_presentation_revision)
    id = view.web_contents_id
    navigationRevision = view.navigation_revision
    presentationRevision = view.presentation_revision
    document = NativeBrowserToken(view.document)
    flags = view.flags
    currentIndex = view.current_index
    committedIndex = view.committed_index
    pendingIndex = view.pending_index
    pendingID = view.pending_entry_id
    committedURL = Text(view.committed_url)
    visibleURL = Text(view.visible_url)
    pendingURL = Text(view.pending_url)
    entries = UnsafeBufferPointer(start: view.entries, count: Int(view.entry_count)).map {
      Entry(id: $0.entry_id, index: $0.index, flags: $0.flags, transition: $0.transition,
        httpStatus: $0.http_status_code, reserved: $0.reserved, title: Text($0.title),
        url: Text($0.url), virtualURL: Text($0.virtual_url),
        originalURL: Text($0.original_url), faviconURL: Text($0.favicon_url))
    }
    utf8 = view.utf8_length == 0 ? Data() : Data(bytes: view.utf8!, count: Int(view.utf8_length))
  }

  func decode() throws -> NativeBrowserNavigation {
    try Task.checkCancellation()
    func text(_ span: Text) throws -> String {
      let count = UInt64(utf8.count)
      guard span.offset <= count, span.length <= count - span.offset,
            let value = String(data: utf8.subdata(in: Int(span.offset)..<Int(span.offset + span.length)),
                               encoding: .utf8) else { throw NativeBrowserClientError.invalidABI }
      return value
    }
    func validIndex(_ index: Int32) -> Bool {
      index >= -1 && (index == -1 || Int(index) < entries.count)
    }
    guard flags & ~UInt32(63) == 0, validIndex(currentIndex),
          validIndex(committedIndex), validIndex(pendingIndex), pendingID >= -1,
          pendingID != -1 || pendingIndex == -1,
          currentIndex == (pendingIndex >= 0 ? pendingIndex : committedIndex) else {
      throw NativeBrowserClientError.invalidABI
    }
    var ids = Set<Int32>()
    let decoded = try entries.enumerated().map { offset, entry in
      try Task.checkCancellation()
      guard entry.id >= 0, ids.insert(entry.id).inserted,
            entry.index == Int32(offset), entry.flags & ~UInt32(7) == 0,
            entry.reserved == 0, entry.httpStatus >= 0 else {
        throw NativeBrowserClientError.invalidABI
      }
      return NativeBrowserNavigationEntry(id: entry.id, index: entry.index,
        flags: .init(rawValue: entry.flags), transition: entry.transition, httpStatusCode: entry.httpStatus,
        title: try text(entry.title), url: try text(entry.url), virtualURL: try text(entry.virtualURL),
        originalURL: try text(entry.originalURL), faviconURL: try text(entry.faviconURL))
    }
    if pendingIndex >= 0 && decoded[Int(pendingIndex)].id != pendingID {
      throw NativeBrowserClientError.invalidABI
    }
    let pending = try text(pendingURL)
    guard pendingID != -1 || pending.isEmpty else { throw NativeBrowserClientError.invalidABI }
    return NativeBrowserNavigation(snapshot: snapshot, webContentsID: id,
      navigationRevision: navigationRevision, presentationRevision: presentationRevision,
      document: document.isEmpty ? nil : document, flags: .init(rawValue: flags),
      currentIndex: currentIndex < 0 ? nil : currentIndex,
      committedIndex: committedIndex < 0 ? nil : committedIndex,
      pendingIndex: pendingIndex < 0 ? nil : pendingIndex,
      pendingEntryID: pendingID < 0 ? nil : pendingID,
      committedURL: try text(committedURL), visibleURL: try text(visibleURL), pendingURL: pending,
      entries: decoded)
  }
}
