import CElectronNativeBrowser
import Foundation

/// One shown-state group placement. The engine expands source split membership,
/// unpins on join and commits group/order together; Swift retains only arguments.
public struct NativeBrowserGrouping: Sendable {
  let owner: UUID
  let command: ElectronNativeBrowserGroupMoveV1
  public var commandID: UInt64 { command.command_id }
}
