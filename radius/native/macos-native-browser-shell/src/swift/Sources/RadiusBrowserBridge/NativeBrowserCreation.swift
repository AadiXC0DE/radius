import CElectronNativeBrowser
import Foundation

public struct NativeBrowserCreateOptions: Equatable, Sendable {
  public var url: String
  public var index: Int32?
  public var openerWebContentsID: Int32?
  public var nativeGroupID: Int32?
  public var active: Bool
  public var pinned: Bool
  public var muted: Bool

  public init(url: String = "about:blank", index: Int32? = nil,
              openerWebContentsID: Int32? = nil, nativeGroupID: Int32? = nil,
              active: Bool = true, pinned: Bool = false, muted: Bool = false) {
    self.url = url
    self.index = index
    self.openerWebContentsID = openerWebContentsID
    self.nativeGroupID = nativeGroupID
    self.active = active
    self.pinned = pinned
    self.muted = muted
  }

  func validatedBytes() throws -> [UInt8] {
    guard !url.isEmpty, url.utf8.count <= Int(ELECTRON_NATIVE_BROWSER_MAX_URL_BYTES),
          !url.utf8.contains(0), index.map({ $0 >= 0 }) ?? true,
          openerWebContentsID.map({ $0 > 0 }) ?? true,
          nativeGroupID.map({ $0 > 0 }) ?? true else {
      throw NativeBrowserFailure(UInt32(ELECTRON_NATIVE_BROWSER_INVALID_ARGUMENT))
    }
    // Chromium owns URL parsing/canonicalization and pin/group constraints.
    return Array(url.utf8)
  }
}

public struct NativeBrowserCreation: Sendable {
  let owner: UUID
  public let commandID: UInt64
  public let afterWebContentsID: Int32?
  let modelRevision: UInt64
  let layoutRevision: UInt64
  let options: NativeBrowserCreateOptions
  let urlBytes: [UInt8]

  func withCommand<Result>(_ body: (UnsafePointer<ElectronNativeBrowserCreateV1>) throws -> Result) rethrows -> Result {
    try urlBytes.withUnsafeBufferPointer { bytes in
      var flags: UInt32 = 0
      if options.active { flags |= UInt32(ELECTRON_NATIVE_CREATE_ACTIVE) }
      if options.pinned { flags |= UInt32(ELECTRON_NATIVE_CREATE_PINNED) }
      if options.muted { flags |= UInt32(ELECTRON_NATIVE_CREATE_MUTED) }
      var command = ElectronNativeBrowserCreateV1(command_id: commandID,
        expected_model_revision: modelRevision, expected_layout_revision: layoutRevision,
        url: bytes.baseAddress, url_length: UInt64(bytes.count), index: options.index ?? -1,
        opener_web_contents_id: options.openerWebContentsID ?? -1,
        native_group_id: options.nativeGroupID ?? -1, flags: flags)
      return try withUnsafePointer(to: &command, body)
    }
  }
}

public struct NativeBrowserCreationOutcome {
  public let command: NativeBrowserCommandOutcome
  // Non-nil can accompany a closed-window/readback error: creation committed.
  // Never retry with a fresh command id merely because command.status != OK.
  public let createdWebContentsID: Int32?
  public var succeeded: Bool { command.succeeded && createdWebContentsID != nil }
}
