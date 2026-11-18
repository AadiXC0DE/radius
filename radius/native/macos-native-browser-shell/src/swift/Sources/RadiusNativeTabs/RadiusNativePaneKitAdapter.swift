import Foundation
import RadiusPaneKit

/// Projects accepted native layout to the presentation library. Intentionally no
/// reverse conversion: preview trees must never bypass the browser transaction API.
public enum RadiusNativePaneKitAdapter {
  public struct Projection: Sendable {
    public let snapshot: PaneSnapshot
    public let tabIDsByPaneID: [String: Int]
  }
  public static func project(slot: RadiusNativeTabSlot, revision: UInt64,
                             focusedCellID: String?) throws -> Projection {
    var tabs: [String: Int] = [:]
    func convert(_ node: RadiusNativeTabSlotNode) -> PaneNode {
      switch node {
      case .leaf(let id, let tabID): tabs[id] = tabID; return .pane(id)
      case .split(let id, let axis, let children, let sizes):
        return .split(id: id, axis: axis == .horizontal ? .horizontal : .vertical,
                      children: children.map(convert), weights: sizes ?? Array(repeating: 1, count: children.count))
      }
    }
    let root = convert(slot.root)
    guard Set(tabs.values).count == tabs.count else { throw PaneLayoutError.invalidNode("duplicate browser tab") }
    return try .init(snapshot: .init(layoutID: slot.id, revision: revision, root: root,
                                     focusedPaneID: focusedCellID), tabIDsByPaneID: tabs)
  }
}
