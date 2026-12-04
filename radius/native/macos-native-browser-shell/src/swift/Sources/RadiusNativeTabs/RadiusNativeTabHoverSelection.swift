import Foundation

/// Presentation-only recency, observed from committed shell snapshots. Hovering
/// never changes this order or the engine's active tab / focused split cell.
struct RadiusNativeTabHoverSelection {
  private var activationOrder: [Int] = []

  mutating func observe(activeTabID: Int?, liveTabIDs: [Int]) {
    let live = Set(liveTabIDs)
    activationOrder.removeAll { !live.contains($0) }
    guard let activeTabID, live.contains(activeTabID) else { return }
    activationOrder.removeAll { $0 == activeTabID }
    activationOrder.insert(activeTabID, at: 0)
  }

  func lastActive(in tabIDs: [Int]) -> Int? {
    let candidates = Set(tabIDs)
    return activationOrder.first { candidates.contains($0) }
  }

  func stackedTabIDs(in tabIDs: [Int]) -> [Int] {
    let candidates = Set(tabIDs)
    var selected = Array(activationOrder.lazy.filter { candidates.contains($0) }.prefix(2))
    for id in tabIDs where selected.count < 2 && !selected.contains(id) {
      selected.append(id)
    }
    return selected
  }

  static func displayItems(for request: RadiusNativeTabHoverCardRequest,
                           lastActiveTabID: Int?) -> [RadiusNativeTabHoverCardPreviewItem] {
    guard let panes = request.previewPanes, panes.count > 2 else { return request.items }
    // A never-activated/restored slot has no observed history: keep a stable
    // first-pane title rather than letting the hovered segment choose it.
    let pane = panes.first { $0.tabId == lastActiveTabID } ?? panes[0]
    return [.init(title: pane.title, url: "", host: "",
      symbolName: nil, hostIconName: nil, diffStats: nil)]
  }
}
