import CElectronNativeBrowser
import Foundation

/// Native creation expands requested sources to complete split collections.
/// nil placement means Chromium's native default; explicit placement is an
/// exact index after removing the expanded sources. Swift does not group rows.
public struct NativeBrowserGroupCreation: Sendable {
  let owner: UUID
  public let commandID: UInt64
  let modelRevision: UInt64
  let layoutRevision: UInt64
  let ids: [Int32]
  let index: Int32?
  let properties: NativeBrowserGroupProperties
  let title: [UInt8]

  func withCommand<T>(_ body: (UnsafePointer<ElectronNativeBrowserGroupCreateV1>) throws -> T) rethrows -> T {
    try ids.withUnsafeBufferPointer { ids in
      try title.withUnsafeBufferPointer { bytes in
        var command = ElectronNativeBrowserGroupCreateV1(command_id:commandID,
          expected_model_revision:modelRevision,expected_layout_revision:layoutRevision,
          web_contents_ids:ids.baseAddress,count:UInt64(ids.count),
          title:bytes.baseAddress.map {UnsafeRawPointer($0).assumingMemoryBound(to:CChar.self)},
          title_length:UInt64(bytes.count),index:index ?? -1,fields:properties.fields,
          color:properties.color?.rawValue ?? 0,collapsed:properties.collapsed == true ? 1 : 0)
        return try withUnsafePointer(to:&command,body)
      }
    }
  }
}

public struct NativeBrowserGroupCreationOutcome {
  public let command: NativeBrowserCommandOutcome
  /// A known identity survives failure after creation. Missing identity is not
  /// proof of no mutation; consult command.changed and never retry blindly.
  public let createdNativeGroupID: Int32?
  public var succeeded: Bool { command.succeeded && createdNativeGroupID != nil }
}
