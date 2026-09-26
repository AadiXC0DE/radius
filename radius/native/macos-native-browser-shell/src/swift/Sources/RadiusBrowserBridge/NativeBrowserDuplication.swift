import CElectronNativeBrowser
import Foundation

/// Owned, replayable intent. The fork resolves source placement/membership and
/// clones Chromium history; this carries neither a URL nor a Swift tab model.
public struct NativeBrowserDuplication: Sendable {
  let owner: UUID
  public let commandID: UInt64
  public let sourceWebContentsID: Int32
  public let active: Bool
  let modelRevision: UInt64
  let layoutRevision: UInt64

  func withCommand<Result>(_ body: (UnsafePointer<ElectronNativeBrowserDuplicateV1>) throws -> Result) rethrows -> Result {
    var command = ElectronNativeBrowserDuplicateV1(command_id: commandID,
      expected_model_revision: modelRevision, expected_layout_revision: layoutRevision,
      web_contents_id: sourceWebContentsID,
      flags: active ? UInt32(ELECTRON_NATIVE_DUPLICATE_ACTIVE) : 0)
    return try withUnsafePointer(to: &command, body)
  }
}
