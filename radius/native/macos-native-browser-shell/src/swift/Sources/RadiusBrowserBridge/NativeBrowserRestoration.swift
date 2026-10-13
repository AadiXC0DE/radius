import CElectronNativeBrowser
import Foundation
import os

public struct NativeBrowserRestorationOptions: Sendable {
  public var maxTabs: UInt32 = 500
  public var allowPopups = true
  public var allowChromeHistory = false
  public var allowChromeSettings = false
  public var allowChromeWebUI = false
  public init() {}
  var flags: UInt32 {
    (allowPopups ? UInt32(ELECTRON_NATIVE_RESTORE_ALLOW_POPUPS) : 0) |
    (allowChromeHistory ? UInt32(ELECTRON_NATIVE_RESTORE_ALLOW_CHROME_HISTORY) : 0) |
    (allowChromeSettings ? UInt32(ELECTRON_NATIVE_RESTORE_ALLOW_CHROME_SETTINGS) : 0) |
    (allowChromeWebUI ? UInt32(ELECTRON_NATIVE_RESTORE_ALLOW_CHROME_WEBUI) : 0)
  }
}

/// Immutable native values only, never a host/browser/view pointer. The native
/// ABI permits borrowing/releasing on any thread. A system Sendable lock owns
/// the pointer; no unchecked Sendable class or integer-address transfer.
final class NativeBrowserRestoreValue: Sendable {
  typealias Release = @convention(c) (OpaquePointer?) -> Void
  private let storage: OSAllocatedUnfairLock<OpaquePointer?>
  private let release: Release
  init(_ pointer: OpaquePointer, release: @escaping Release) {
    storage = OSAllocatedUnfairLock(uncheckedState: pointer); self.release = release
  }
  func borrow<Result>(_ body: (OpaquePointer) throws -> Result) rethrows -> Result {
    try withExtendedLifetime(self) {
      // Never hold the lock during a browser call: it can synchronously reenter.
      let pointer = storage.withLockUnchecked { $0! }
      return try body(pointer)
    }
  }
  deinit {
    let storage = storage, release = release
    Task.detached {
      let pointer = storage.withLockUnchecked { value in
        let result = value; value = nil; return result
      }
      if let pointer { release(pointer) }
    }
  }
}

/// Preparation retains the original observation fences. Neither replay nor
/// partial failure authorizes allocating a new command ID or recreating tabs.
public struct NativeBrowserRestoration: Sendable {
  let owner: UUID
  public let commandID: UInt64
  let modelRevision, layoutRevision: UInt64
  let plan: NativeBrowserRestoreValue
  public let sourceKeys: [NativeBrowserSessionKey]
  public let options: NativeBrowserRestorationOptions
  func withCommand<Result>(_ body: (UnsafePointer<ElectronNativeBrowserRestoreV1>) throws -> Result) rethrows -> Result {
    try plan.borrow { pointer in
      var command = ElectronNativeBrowserRestoreV1(command_id: commandID,
        expected_model_revision: modelRevision, expected_layout_revision: layoutRevision,
        plan: pointer, max_tabs: options.maxTabs, flags: options.flags)
      return try withUnsafePointer(to: &command, body)
    }
  }
}

public struct NativeBrowserRestorationDiagnostics: Decodable, Sendable {
  public struct Tab: Decodable, Sendable {
    public let index: Int
    public let webContentsId: Int32?
    public let restoreMode: String?
    public let skippedReason: String?
    public let requestedNavigationEntryCount: Int?
    public let restoredNavigationEntryCount: Int?
    public let requestedActiveNavigationIndex: Int?
    public let restoredActiveNavigationIndex: Int?
  }
  public let requestedTabCount, attemptedTabCount, restoredTabCount, skippedTabCount: Int
  public let requestedGroupCount, restoredGroupCount, skippedGroupCount: Int
  public let requestedOpenerCount, restoredOpenerCount, skippedOpenerCount: Int
  public let requestedLayout, restoredLayout: Bool
  public let layoutError: String?
  public let tabs: [Tab]

  func validate(ids: [Int32?]) -> Bool {
    guard requestedTabCount == ids.count, tabs.count == ids.count,
          (0...requestedTabCount).contains(attemptedTabCount),
          restoredTabCount == ids.compactMap({ $0 }).count,
          skippedTabCount == requestedTabCount - restoredTabCount,
          (0...10000).contains(requestedGroupCount), (0...10000).contains(restoredGroupCount), (0...10000).contains(skippedGroupCount),
          requestedGroupCount == restoredGroupCount + skippedGroupCount,
          (0...5000).contains(requestedOpenerCount), (0...5000).contains(restoredOpenerCount), (0...5000).contains(skippedOpenerCount),
          requestedOpenerCount == restoredOpenerCount + skippedOpenerCount else { return false }
    return tabs.enumerated().allSatisfy { index, tab in
      tab.index == index && tab.webContentsId == ids[index]
    }
  }
}

public enum NativeBrowserRestorationDiagnosticsFailure: Equatable, Sendable {
  case nativeStatus(UInt32)
  case invalidPayload
}

public struct NativeBrowserRestorationOutcome: Sendable {
  public let command: NativeBrowserCommandOutcome
  public let enteredEngine: Bool
  public let sourceKeys: [NativeBrowserSessionKey]
  /// Index-aligned with sourceKeys iff enteredEngine, including nil holes.
  /// Empty before engine entry. Never install as a newer native observation.
  public let restoredIDs: [Int32?]
  public let diagnostics: NativeBrowserRestorationDiagnostics?
  /// Exact bounded native JSON, including group/opener/lifecycle details not
  /// represented by the convenience fields above. Not a browser projection.
  public let diagnosticsJSON: Data?
  public let diagnosticsFailure: NativeBrowserRestorationDiagnosticsFailure?
  public var succeeded: Bool { command.succeeded && enteredEngine && diagnostics != nil && diagnosticsFailure == nil }
}

extension NativeBrowserRestoreValue {
  typealias Prepare = @convention(c) (UnsafePointer<UInt8>?, UInt64, UnsafeMutablePointer<OpaquePointer?>?) -> UInt32
  typealias View = @convention(c) (OpaquePointer?) -> UnsafePointer<ElectronNativeBrowserRestoreResultViewV1>?

  static func prepare(_ session: NativeBrowserRestorationSession, using prepare: Prepare,
                      release: @escaping Release) throws -> NativeBrowserRestoreValue {
    try Task.checkCancellation()
    let bytes = try session.encodeForPreparation()
    var pointer: OpaquePointer?
    let status = bytes.withUnsafeBytes { prepare($0.bindMemory(to: UInt8.self).baseAddress, UInt64($0.count), &pointer) }
    let owned = pointer.map { NativeBrowserRestoreValue($0, release: release) }
    guard status == UInt32(ELECTRON_NATIVE_BROWSER_OK) else { throw NativeBrowserFailure(status) }
    guard let owned else { throw NativeBrowserClientError.invalidABI }
    try Task.checkCancellation()
    return owned
  }

  func decode(using view: View, status: UInt32, owner: UUID,
              keys: [NativeBrowserSessionKey]) throws -> NativeBrowserRestorationOutcome {
    try borrow { pointer in
      guard let borrowed = view(pointer) else { throw NativeBrowserClientError.invalidABI }
      let value = borrowed.pointee, command = value.command
      guard value.struct_size >= MemoryLayout<ElectronNativeBrowserRestoreResultViewV1>.size,
            value.abi_version == UInt32(ELECTRON_NATIVE_BROWSER_ABI_V1),
            command.status == status, command.changed <= 1, command.replayed <= 1, command.reserved == 0,
            value.has_data <= 1, value.tab_count <= 5000,
            value.diagnostics_length <= UInt64(ELECTRON_NATIVE_BROWSER_MAX_RESTORE_BYTES),
            value.tab_count == 0 || value.restored_ids_by_tab_index != nil,
            value.diagnostics_length == 0 || value.diagnostics_json != nil,
            value.has_data != 0 || (value.tab_count == 0 && value.diagnostics_length == 0 && command.changed == 0),
            status != UInt32(ELECTRON_NATIVE_BROWSER_OK) || value.has_data != 0,
            value.has_data == 0 || value.tab_count == keys.count else { throw NativeBrowserClientError.invalidABI }
      let rawIDs = Array(UnsafeBufferPointer(start: value.restored_ids_by_tab_index, count: Int(value.tab_count)))
      let positive = rawIDs.filter { $0 > 0 }
      guard rawIDs.allSatisfy({ $0 >= 0 }), Set(positive).count == positive.count,
            positive.isEmpty || command.changed != 0,
            status != UInt32(ELECTRON_NATIVE_BROWSER_OK) || positive.count == rawIDs.count else {
        throw NativeBrowserClientError.invalidABI
      }
      let ids = rawIDs.map { $0 > 0 ? $0 : nil }
      let data = value.diagnostics_length == 0 ? nil : Data(bytes: value.diagnostics_json!, count: Int(value.diagnostics_length))
      var diagnostics: NativeBrowserRestorationDiagnostics?
      var failure: NativeBrowserRestorationDiagnosticsFailure?
      if value.diagnostics_status != UInt32(ELECTRON_NATIVE_BROWSER_OK) {
        failure = .nativeStatus(value.diagnostics_status)
      } else if value.has_data != 0 {
        if let data, let decoded = try? JSONDecoder().decode(NativeBrowserRestorationDiagnostics.self, from: data),
           decoded.validate(ids: ids), status != UInt32(ELECTRON_NATIVE_BROWSER_OK) ||
            (decoded.skippedTabCount == 0 && decoded.skippedGroupCount == 0 && decoded.skippedOpenerCount == 0 &&
             (!decoded.requestedLayout || decoded.restoredLayout)) {
          diagnostics = decoded
        } else { failure = .invalidPayload }
      }
      let validState = status == UInt32(ELECTRON_NATIVE_BROWSER_OK) || status == UInt32(ELECTRON_NATIVE_BROWSER_STALE_REVISION)
      return .init(command: .init(status: status, changed: command.changed != 0, replayed: command.replayed != 0,
        snapshot: validState ? NativeBrowserSnapshot(command.state, owner: owner) : nil),
        enteredEngine: value.has_data != 0, sourceKeys: keys, restoredIDs: ids,
        diagnostics: diagnostics, diagnosticsJSON: data, diagnosticsFailure: failure)
    }
  }
}
