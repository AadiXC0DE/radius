import Foundation

/// Accessibility list topology, independent of titles, favicons, loading and
/// selection. View identity also detects a replacement that reuses a row ID.
struct RadiusNativeSidebarAccessibilityKey: Equatable {
  private struct Segment: Equatable {
    let id: String
    let tabID: Int
  }
  private struct Row: Equatable {
    let id: String
    let view: ObjectIdentifier?
    let kind: RadiusTabPresentationKind
    let tabIDs: [Int]
    let segments: [Segment]
    let y: CGFloat

    init(_ item: RadiusTabPresentationItem, view: ObjectIdentifier?) {
      id = item.id; self.view = view; kind = item.kind; tabIDs = item.tabIds
      segments = item.segments.map { Segment(id: $0.id, tabID: $0.tabId) }
      y = item.frame.minY
    }
  }
  private struct Chrome: Equatable {
    let id: String
    let view: ObjectIdentifier?
    let kind: RadiusSidebarChromeKind
    let y: CGFloat
  }
  private let pinned: [Row]
  private let rows: [Row]
  private let chrome: [Chrome]

  init(scene: RadiusSidebarScene, rowIdentity: (String) -> ObjectIdentifier?,
       chromeIdentity: (String) -> ObjectIdentifier?) {
    pinned = scene.pinnedRows.map { Row($0, view: rowIdentity($0.id)) }
    rows = scene.rows.map { Row($0, view: rowIdentity($0.id)) }
    chrome = scene.chromeItems.map {
      Chrome(id: $0.id, view: chromeIdentity($0.id), kind: $0.kind, y: $0.frame.minY)
    }
  }
}
