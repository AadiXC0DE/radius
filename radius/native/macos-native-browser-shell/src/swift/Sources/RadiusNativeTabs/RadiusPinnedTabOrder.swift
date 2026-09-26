import Foundation

/// Presentation-only tile boundaries derived from the authoritative layout.
/// A split is one tile, not one insertion position per leaf.
enum RadiusPinnedTabOrder {
  static func tiles(in state: RadiusNativeBrowserShellState, excluding: Set<Int> = []) -> [[Int]] {
    let grouped = Set(state.tabGroups.flatMap(\.tabIds))
    let eligible = Set(state.tabs.lazy.filter { $0.pinned && !grouped.contains($0.tabId)
      && !excluding.contains($0.tabId) }.map(\.tabId))
    var slotByTab: [Int: [Int]] = [:]
    for slot in state.splitLayout.slots {
      let ids = slot.root.tabIds.filter(eligible.contains)
      for id in ids { slotByTab[id] = ids }
    }
    var seen = Set<Int>()
    var result: [[Int]] = []
    for tab in state.tabs where eligible.contains(tab.tabId) && !seen.contains(tab.tabId) {
      let ids = (slotByTab[tab.tabId] ?? [tab.tabId]).filter { !seen.contains($0) }
      result.append(ids)
      seen.formUnion(ids)
    }
    return result
  }
}
