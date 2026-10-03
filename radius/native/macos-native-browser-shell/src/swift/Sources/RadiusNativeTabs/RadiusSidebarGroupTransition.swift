import CoreGraphics
import Foundation

/// Chooses presentation timing only. The accepted native scene is never delayed
/// or changed: membership, selection and hit targets remain native-owned.
enum RadiusSidebarGroupTransition {
  static func isStructuralChange(from previous: RadiusSidebarScene?, to next: RadiusSidebarScene) -> Bool {
    guard let previous else { return false }
    let before = previous.pinnedRows + previous.rows
    let after = next.pinnedRows + next.rows
    let oldHeaders = before.filter { $0.kind == .groupHeader }
    let newHeaders = after.filter { $0.kind == .groupHeader }
    if oldHeaders.map(\.id) != newHeaders.map(\.id) { return true }
    for (old, new) in zip(oldHeaders, newHeaders) {
      if old.pinned != new.pinned || old.collapsed != new.collapsed { return true }
    }
    let oldRows = Dictionary(uniqueKeysWithValues: before.map { ($0.id, $0) })
    if after.contains(where: { item in
      guard item.kind == .tab || item.kind == .pinnedTab,
        let old = oldRows[item.id] else { return false }
      return old.groupId != item.groupId
    }) { return true }
    let oldSections = previous.chromeItems.filter { $0.kind == .sectionHeader }
    let newSections = next.chromeItems.filter { $0.kind == .sectionHeader }
    return oldSections.map(\.id) != newSections.map(\.id)
      || zip(oldSections, newSections).contains { $0.collapsed != $1.collapsed }
  }

  /// A new container grows from its existing member, not the document's (0,0).
  /// Use *presented* frames so a second attachment during a move cannot jump.
  static func sourceFrame(groupID: String, rows: [RadiusTabPresentationItem],
                          presentedFrames: [String: CGRect], fallback: CGRect) -> CGRect {
    let members = rows.filter { $0.groupId == groupID && $0.kind == .tab }
      .compactMap { presentedFrames[$0.id] }
      .filter { !$0.isEmpty && !$0.isInfinite && !$0.isNull }
    return members.reduce(nil as CGRect?) { result, frame in result?.union(frame) ?? frame } ?? fallback
  }
}
