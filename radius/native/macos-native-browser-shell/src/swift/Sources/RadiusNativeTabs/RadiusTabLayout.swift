import CoreGraphics
import Foundation

public enum RadiusTabPresentationKind: String, Equatable, Sendable {
  case groupHeader
  case pinnedTab
  case tab
}

public struct RadiusTabPresentationItem: Equatable, Identifiable, Sendable {
  public let id: String
  public let kind: RadiusTabPresentationKind
  public let tabIds: [Int]
  public let groupId: String?
  public let title: String
  public let active: Bool
  public let pinned: Bool
  public let collapsed: Bool
  public let frame: CGRect

  public init(
    id: String,
    kind: RadiusTabPresentationKind,
    tabIds: [Int],
    groupId: String?,
    title: String,
    active: Bool,
    pinned: Bool,
    collapsed: Bool,
    frame: CGRect
  ) {
    self.id = id
    self.kind = kind
    self.tabIds = tabIds
    self.groupId = groupId
    self.title = title
    self.active = active
    self.pinned = pinned
    self.collapsed = collapsed
    self.frame = frame
  }
}

public enum RadiusTabMotionInstruction: Equatable, Sendable {
  case insert(id: String, from: CGRect, to: CGRect)
  case move(id: String, from: CGRect, to: CGRect)
  case remove(id: String, from: CGRect, to: CGRect)
  case hold(id: String, frame: CGRect)
}

public enum RadiusTabLayoutEngine {
  public static func presentationItems(
    state: RadiusNativeBrowserShellState,
    contentWidth: CGFloat
  ) -> [RadiusTabPresentationItem] {
    let metrics = state.metrics
    let tabsById = Dictionary(uniqueKeysWithValues: state.tabs.map { ($0.tabId, $0) })
    let tabOrder = Dictionary(uniqueKeysWithValues: state.tabs.enumerated().map { ($1.tabId, $0) })
    let groupsByTabId = state.tabGroups.reduce(into: [Int: RadiusNativeTabGroup]()) { result, group in
      for tabId in group.tabIds { result[tabId] = group }
    }

    let slotTabIds: [[Int]]
    if state.splitLayout.slots.isEmpty {
      slotTabIds = state.tabs.map { [$0.tabId] }
    } else {
      let represented = Set(state.splitLayout.slots.flatMap { $0.root.tabIds })
      slotTabIds = state.splitLayout.slots.map { $0.root.tabIds } +
        state.tabs.filter { !represented.contains($0.tabId) }.map { [$0.tabId] }
    }

    let sortedSlots = slotTabIds.sorted { left, right in
      let leftRank = left.compactMap { tabOrder[$0] }.min() ?? Int.max
      let rightRank = right.compactMap { tabOrder[$0] }.min() ?? Int.max
      return leftRank < rightRank
    }

    var orderedDescriptors: [(kind: RadiusTabPresentationKind, tabIds: [Int], group: RadiusNativeTabGroup?)] = []
    var emittedGroups = Set<String>()

    func appendGroup(_ group: RadiusNativeTabGroup) {
      guard emittedGroups.insert(group.id).inserted else { return }
      orderedDescriptors.append((.groupHeader, group.tabIds, group))
      guard !group.collapsed else { return }
      let groupIDs = Set(group.tabIds)
      orderedDescriptors.append(contentsOf: sortedSlots.compactMap { candidate in
        guard candidate.contains(where: groupIDs.contains) else { return nil }
        return (.tab, candidate, group)
      })
    }

    let pinnedSlots = sortedSlots.filter { ids in
      guard let tab = ids.compactMap({ tabsById[$0] }).first else { return false }
      return tab.pinned && groupsByTabId[tab.tabId] == nil
    }
    for group in state.tabGroups where group.pinned {
      appendGroup(group)
    }
    for ids in sortedSlots {
      guard let representative = ids.compactMap({ tabsById[$0] }).first else { continue }
      if representative.pinned && groupsByTabId[representative.tabId] == nil { continue }
      let group = ids.compactMap { groupsByTabId[$0] }.first
      if let group {
        if !group.pinned { appendGroup(group) }
      } else {
        orderedDescriptors.append((.tab, ids, nil))
      }
    }
    for group in state.tabGroups where !group.pinned {
      appendGroup(group)
    }

    var items: [RadiusTabPresentationItem] = []
    var y = CGFloat(metrics.listTopInset)

    if !pinnedSlots.isEmpty {
      let leftInset = CGFloat(metrics.normalLeftInset)
      let rightInset = CGFloat(metrics.normalRightInset)
      let spacing = CGFloat(metrics.pinnedTileSpacing)
      let availableWidth = max(0, contentWidth - leftInset - rightInset)
      let minimumWidth = max(1, CGFloat(metrics.pinnedTileMinimumWidth))
      let columnCount = max(1, Int(floor((availableWidth + spacing) / (minimumWidth + spacing))))
      let tileWidth = max(1, (availableWidth - CGFloat(columnCount - 1) * spacing) / CGFloat(columnCount))
      let tileHeight = CGFloat(metrics.pinnedTileHeight)
      for (index, ids) in pinnedSlots.enumerated() {
        guard let tab = ids.compactMap({ tabsById[$0] }).first else { continue }
        let column = index % columnCount
        let row = index / columnCount
        let frame = CGRect(
          x: leftInset + CGFloat(column) * (tileWidth + spacing),
          y: y + CGFloat(row) * (tileHeight + spacing),
          width: tileWidth,
          height: tileHeight
        )
        items.append(RadiusTabPresentationItem(
          id: "slot:\(ids.map(String.init).joined(separator: ":"))",
          kind: .pinnedTab,
          tabIds: ids,
          groupId: nil,
          title: tab.title.isEmpty ? "New Tab" : tab.title,
          active: ids.contains(state.activeTabId ?? -1),
          pinned: true,
          collapsed: false,
          frame: frame
        ))
      }
      let rowCount = Int(ceil(Double(pinnedSlots.count) / Double(columnCount)))
      y += CGFloat(rowCount) * tileHeight
        + CGFloat(max(0, rowCount - 1)) * spacing
        + CGFloat(metrics.pinnedSectionBottomInset)
    }

    items.append(contentsOf: orderedDescriptors.compactMap { descriptor in
      let isGroupHeader = descriptor.kind == .groupHeader
      let height = CGFloat(isGroupHeader ? metrics.groupHeaderHeight : metrics.rowHeight)
      let leftInset = CGFloat(
        isGroupHeader || descriptor.group == nil
          ? metrics.normalLeftInset
          : metrics.groupedLeftInset
      )
      let rightInset = CGFloat(
        isGroupHeader
          ? metrics.groupHeaderRightInset
          : descriptor.group == nil ? metrics.normalRightInset : metrics.groupedRightInset
      )
      let frame = CGRect(
        x: leftInset,
        y: y,
        width: max(0, contentWidth - leftInset - rightInset),
        height: height
      )
      y += height + CGFloat(metrics.rowSpacing)

      if isGroupHeader, let group = descriptor.group {
        return RadiusTabPresentationItem(
          id: "group:\(group.id)",
          kind: .groupHeader,
          tabIds: group.tabIds,
          groupId: group.id,
          title: group.name,
          active: group.tabIds.contains(state.activeTabId ?? -1),
          pinned: group.pinned,
          collapsed: group.collapsed,
          frame: frame
        )
      }

      guard let tab = descriptor.tabIds.compactMap({ tabsById[$0] }).first else { return nil }
      let splitTitle: String
      if descriptor.tabIds.count > 1 {
        let titles = descriptor.tabIds.compactMap { tabsById[$0]?.title }.filter { !$0.isEmpty }
        splitTitle = titles.isEmpty ? "Split Tab" : titles.joined(separator: "  ·  ")
      } else {
        splitTitle = tab.title.isEmpty ? "New Tab" : tab.title
      }
      return RadiusTabPresentationItem(
        id: "slot:\(descriptor.tabIds.map(String.init).joined(separator: ":"))",
        kind: .tab,
        tabIds: descriptor.tabIds,
        groupId: descriptor.group?.id,
        title: splitTitle,
        active: descriptor.tabIds.contains(state.activeTabId ?? -1),
        pinned: tab.pinned || descriptor.group?.pinned == true,
        collapsed: false,
        frame: frame
      )
    })
    return items
  }

  public static func contentHeight(
    for items: [RadiusTabPresentationItem],
    metrics: RadiusNativeTabMetrics
  ) -> CGFloat {
    guard let last = items.last else { return 1 }
    return last.frame.maxY + CGFloat(metrics.listBottomInset)
  }

  public static func motionPlan(
    previous: [RadiusTabPresentationItem],
    next: [RadiusTabPresentationItem]
  ) -> [RadiusTabMotionInstruction] {
    let previousByID = Dictionary(uniqueKeysWithValues: previous.map { ($0.id, $0) })
    let nextByID = Dictionary(uniqueKeysWithValues: next.map { ($0.id, $0) })
    var instructions: [RadiusTabMotionInstruction] = []

    for item in next {
      guard let old = previousByID[item.id] else {
        instructions.append(.insert(
          id: item.id,
          from: item.frame.offsetBy(dx: 0, dy: min(12, item.frame.height)),
          to: item.frame
        ))
        continue
      }
      if old.frame.equalTo(item.frame) {
        instructions.append(.hold(id: item.id, frame: item.frame))
      } else {
        instructions.append(.move(id: item.id, from: old.frame, to: item.frame))
      }
    }

    for item in previous where nextByID[item.id] == nil {
      instructions.append(.remove(
        id: item.id,
        from: item.frame,
        to: item.frame.offsetBy(dx: 0, dy: -min(12, item.frame.height))
      ))
    }
    return instructions
  }
}
