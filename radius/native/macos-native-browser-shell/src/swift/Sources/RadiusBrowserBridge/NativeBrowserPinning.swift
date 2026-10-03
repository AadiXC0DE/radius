import CElectronNativeBrowser
import Foundation

/// Immutable shown-state request. The fork expands a source pane to its native
/// split collection and performs pin/group/order changes as one fenced command.
public struct NativeBrowserPinning: Sendable {
  let owner: UUID
  let command: ElectronNativeBrowserPinV1
  public var commandID: UInt64 { command.command_id }
}
