import CElectronNativeBrowser
import Foundation

/// One immutable same-container reorder request. The fork, not Swift, validates
/// pin/group/split boundaries and owns committed order and selection.
public struct NativeBrowserReordering: Sendable {
  let owner: UUID
  public let commandID: UInt64
  let modelRevision: UInt64
  let layoutRevision: UInt64
  let ids: [Int32]
  let index: Int32

  func withCommand<Result>(_ body: (UnsafePointer<ElectronNativeBrowserReorderV1>) throws -> Result) rethrows -> Result {
    try ids.withUnsafeBufferPointer { ids in
      var command = ElectronNativeBrowserReorderV1(command_id: commandID,
        expected_model_revision: modelRevision, expected_layout_revision: layoutRevision,
        web_contents_ids: ids.baseAddress, count: UInt64(ids.count), index: index, reserved: 0)
      return try withUnsafePointer(to: &command, body)
    }
  }
}
