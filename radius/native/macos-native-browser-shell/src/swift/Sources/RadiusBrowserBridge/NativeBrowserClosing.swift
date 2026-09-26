import CElectronNativeBrowser
import Foundation

/// An immutable, owner-bound close request. Its receipt shares the create and
/// activation sequence, and a cancelled/rejected request cannot be replayed as
/// a second close. Browser state remains in the fork.
public struct NativeBrowserClosing: Sendable {
  let owner: UUID
  public let commandID: UInt64
  public let webContentsID: Int32
  let modelRevision: UInt64
  let layoutRevision: UInt64

  var command: ElectronNativeBrowserCloseV1 {
    ElectronNativeBrowserCloseV1(command_id: commandID,
      expected_model_revision: modelRevision, expected_layout_revision: layoutRevision,
      web_contents_id: webContentsID, reserved: 0)
  }
}

public struct NativeBrowserBeforeUnloadPrompt: Sendable {
  public let commandID: UInt64
  public let webContentsID: Int32
  public let windowSessionID: Int32
}

@MainActor
final class PendingNativeBrowserClose {
  let request: NativeBrowserClosing
  let confirm: @MainActor (NativeBrowserBeforeUnloadPrompt) async -> Bool
  let continuation: CheckedContinuation<NativeBrowserCommandOutcome, any Error>
  var confirmationTask: Task<Void, Never>?

  init(request: NativeBrowserClosing,
       confirm: @escaping @MainActor (NativeBrowserBeforeUnloadPrompt) async -> Bool,
       continuation: CheckedContinuation<NativeBrowserCommandOutcome, any Error>) {
    self.request = request
    self.confirm = confirm
    self.continuation = continuation
  }
}
