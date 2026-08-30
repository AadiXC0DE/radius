import AppKit
import Foundation

public struct RadiusNativeTab: Codable, Equatable, Identifiable, Sendable {
  public var id: Int { tabId }

  public let tabId: Int
  public let title: String
  public let url: String
  public let active: Bool
  public let pinned: Bool
  public let loading: Bool
  public let audible: Bool
  public let muted: Bool
  public let favicons: [String]

  public init(
    tabId: Int,
    title: String,
    url: String = "",
    active: Bool = false,
    pinned: Bool = false,
    loading: Bool = false,
    audible: Bool = false,
    muted: Bool = false,
    favicons: [String] = []
  ) {
    self.tabId = tabId
    self.title = title
    self.url = url
    self.active = active
    self.pinned = pinned
    self.loading = loading
    self.audible = audible
    self.muted = muted
    self.favicons = favicons
  }

  private enum CodingKeys: String, CodingKey {
    case tabId
    case title
    case url
    case active
    case pinned
    case loading
    case audible
    case muted
    case favicons
  }

  public init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    tabId = try values.decode(Int.self, forKey: .tabId)
    title = try values.decodeIfPresent(String.self, forKey: .title) ?? "New Tab"
    url = try values.decodeIfPresent(String.self, forKey: .url) ?? ""
    active = try values.decodeIfPresent(Bool.self, forKey: .active) ?? false
    pinned = try values.decodeIfPresent(Bool.self, forKey: .pinned) ?? false
    loading = try values.decodeIfPresent(Bool.self, forKey: .loading) ?? false
    audible = try values.decodeIfPresent(Bool.self, forKey: .audible) ?? false
    muted = try values.decodeIfPresent(Bool.self, forKey: .muted) ?? false
    favicons = try values.decodeIfPresent([String].self, forKey: .favicons) ?? []
  }
}

public struct RadiusNativeTabGroup: Codable, Equatable, Identifiable, Sendable {
  public let id: String
  public let name: String
  public let tabIds: [Int]
  public let collapsed: Bool
  public let color: String?
  public let pinned: Bool
  public let kind: String?
  public let managed: Bool

  public init(
    id: String,
    name: String,
    tabIds: [Int],
    collapsed: Bool = false,
    color: String? = nil,
    pinned: Bool = false,
    kind: String? = nil,
    managed: Bool = false
  ) {
    self.id = id
    self.name = name
    self.tabIds = tabIds
    self.collapsed = collapsed
    self.color = color
    self.pinned = pinned
    self.kind = kind
    self.managed = managed
  }

  private enum CodingKeys: String, CodingKey {
    case id
    case name
    case tabIds
    case collapsed
    case color
    case pinned
    case kind
    case managed
  }

  public init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    id = try values.decode(String.self, forKey: .id)
    name = try values.decodeIfPresent(String.self, forKey: .name) ?? "Tab Group"
    tabIds = try values.decodeIfPresent([Int].self, forKey: .tabIds) ?? []
    collapsed = try values.decodeIfPresent(Bool.self, forKey: .collapsed) ?? false
    color = try values.decodeIfPresent(String.self, forKey: .color)
    pinned = try values.decodeIfPresent(Bool.self, forKey: .pinned) ?? false
    kind = try values.decodeIfPresent(String.self, forKey: .kind)
    managed = try values.decodeIfPresent(Bool.self, forKey: .managed) ?? false
  }
}

public enum RadiusNativeSplitAxis: String, Codable, Sendable {
  case horizontal
  case vertical
}

public indirect enum RadiusNativeTabSlotNode: Codable, Equatable, Sendable {
  case leaf(id: String, tabId: Int)
  case split(
    id: String,
    axis: RadiusNativeSplitAxis,
    children: [RadiusNativeTabSlotNode],
    sizes: [Double]?
  )

  public var tabIds: [Int] {
    switch self {
    case .leaf(_, let tabId):
      return [tabId]
    case .split(_, _, let children, _):
      return children.flatMap(\.tabIds)
    }
  }

  private enum CodingKeys: String, CodingKey {
    case kind
    case id
    case tabId
    case axis
    case children
    case sizes
  }

  private enum Kind: String, Codable {
    case leaf
    case split
  }

  public init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    switch try values.decode(Kind.self, forKey: .kind) {
    case .leaf:
      self = .leaf(
        id: try values.decode(String.self, forKey: .id),
        tabId: try values.decode(Int.self, forKey: .tabId)
      )
    case .split:
      self = .split(
        id: try values.decode(String.self, forKey: .id),
        axis: try values.decode(RadiusNativeSplitAxis.self, forKey: .axis),
        children: try values.decode([RadiusNativeTabSlotNode].self, forKey: .children),
        sizes: try values.decodeIfPresent([Double].self, forKey: .sizes)
      )
    }
  }

  public func encode(to encoder: Encoder) throws {
    var values = encoder.container(keyedBy: CodingKeys.self)
    switch self {
    case .leaf(let id, let tabId):
      try values.encode(Kind.leaf, forKey: .kind)
      try values.encode(id, forKey: .id)
      try values.encode(tabId, forKey: .tabId)
    case .split(let id, let axis, let children, let sizes):
      try values.encode(Kind.split, forKey: .kind)
      try values.encode(id, forKey: .id)
      try values.encode(axis, forKey: .axis)
      try values.encode(children, forKey: .children)
      try values.encodeIfPresent(sizes, forKey: .sizes)
    }
  }
}

public struct RadiusNativeTabSlot: Codable, Equatable, Identifiable, Sendable {
  public let id: String
  public let root: RadiusNativeTabSlotNode

  public init(id: String, root: RadiusNativeTabSlotNode) {
    self.id = id
    self.root = root
  }
}

public struct RadiusNativeTabLayout: Codable, Equatable, Sendable {
  public let slots: [RadiusNativeTabSlot]
  public let activeSlotId: String?
  public let focusedCellId: String?

  public init(
    slots: [RadiusNativeTabSlot] = [],
    activeSlotId: String? = nil,
    focusedCellId: String? = nil
  ) {
    self.slots = slots
    self.activeSlotId = activeSlotId
    self.focusedCellId = focusedCellId
  }

  private enum CodingKeys: String, CodingKey {
    case slots
    case activeSlotId
    case focusedCellId
  }

  public init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    slots = try values.decodeIfPresent([RadiusNativeTabSlot].self, forKey: .slots) ?? []
    activeSlotId = try values.decodeIfPresent(String.self, forKey: .activeSlotId)
    focusedCellId = try values.decodeIfPresent(String.self, forKey: .focusedCellId)
  }
}

public struct RadiusNativeTabMetrics: Codable, Equatable, Sendable {
  public var sidebarWidth: Double
  public var sidebarMinimumWidth: Double
  public var sidebarMaximumWidth: Double
  public var toolbarHeight: Double
  public var sidebarHeaderHeight: Double
  public var listTopInset: Double
  public var listBottomInset: Double
  public var normalLeftInset: Double
  public var normalRightInset: Double
  public var groupedLeftInset: Double
  public var groupedRightInset: Double
  public var groupHeaderRightInset: Double
  public var rowHeight: Double
  public var rowSpacing: Double
  public var rowCornerRadius: Double
  public var groupHeaderHeight: Double
  public var pinnedTileHeight: Double
  public var pinnedTileMinimumWidth: Double
  public var pinnedTileSpacing: Double
  public var pinnedTileCornerRadius: Double
  public var pinnedSectionBottomInset: Double

  public static let radiusDefaults = RadiusNativeTabMetrics(
    sidebarWidth: 220,
    sidebarMinimumWidth: 180,
    sidebarMaximumWidth: 360,
    toolbarHeight: 52,
    sidebarHeaderHeight: 52,
    listTopInset: 8,
    listBottomInset: 4,
    normalLeftInset: 8,
    normalRightInset: 2,
    groupedLeftInset: 32,
    groupedRightInset: 6,
    groupHeaderRightInset: 8,
    rowHeight: 34,
    rowSpacing: 4,
    rowCornerRadius: 12,
    groupHeaderHeight: 34,
    pinnedTileHeight: 40,
    pinnedTileMinimumWidth: 50,
    pinnedTileSpacing: 6,
    pinnedTileCornerRadius: 11,
    pinnedSectionBottomInset: 6
  )

  private enum CodingKeys: String, CodingKey {
    case sidebarWidth
    case sidebarMinimumWidth
    case sidebarMaximumWidth
    case toolbarHeight
    case sidebarHeaderHeight
    case listTopInset
    case listBottomInset
    case normalLeftInset
    case normalRightInset
    case groupedLeftInset
    case groupedRightInset
    case groupHeaderRightInset
    case rowHeight
    case rowSpacing
    case rowCornerRadius
    case groupHeaderHeight
    case pinnedTileHeight
    case pinnedTileMinimumWidth
    case pinnedTileSpacing
    case pinnedTileCornerRadius
    case pinnedSectionBottomInset
  }

  public init(
    sidebarWidth: Double,
    sidebarMinimumWidth: Double,
    sidebarMaximumWidth: Double,
    toolbarHeight: Double,
    sidebarHeaderHeight: Double,
    listTopInset: Double,
    listBottomInset: Double,
    normalLeftInset: Double,
    normalRightInset: Double,
    groupedLeftInset: Double,
    groupedRightInset: Double,
    groupHeaderRightInset: Double,
    rowHeight: Double,
    rowSpacing: Double,
    rowCornerRadius: Double,
    groupHeaderHeight: Double,
    pinnedTileHeight: Double,
    pinnedTileMinimumWidth: Double,
    pinnedTileSpacing: Double,
    pinnedTileCornerRadius: Double,
    pinnedSectionBottomInset: Double
  ) {
    self.sidebarWidth = sidebarWidth
    self.sidebarMinimumWidth = sidebarMinimumWidth
    self.sidebarMaximumWidth = sidebarMaximumWidth
    self.toolbarHeight = toolbarHeight
    self.sidebarHeaderHeight = sidebarHeaderHeight
    self.listTopInset = listTopInset
    self.listBottomInset = listBottomInset
    self.normalLeftInset = normalLeftInset
    self.normalRightInset = normalRightInset
    self.groupedLeftInset = groupedLeftInset
    self.groupedRightInset = groupedRightInset
    self.groupHeaderRightInset = groupHeaderRightInset
    self.rowHeight = rowHeight
    self.rowSpacing = rowSpacing
    self.rowCornerRadius = rowCornerRadius
    self.groupHeaderHeight = groupHeaderHeight
    self.pinnedTileHeight = pinnedTileHeight
    self.pinnedTileMinimumWidth = pinnedTileMinimumWidth
    self.pinnedTileSpacing = pinnedTileSpacing
    self.pinnedTileCornerRadius = pinnedTileCornerRadius
    self.pinnedSectionBottomInset = pinnedSectionBottomInset
  }

  public init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    let defaults = Self.radiusDefaults
    sidebarWidth = try values.decodeIfPresent(Double.self, forKey: .sidebarWidth) ?? defaults.sidebarWidth
    sidebarMinimumWidth = try values.decodeIfPresent(Double.self, forKey: .sidebarMinimumWidth) ?? defaults.sidebarMinimumWidth
    sidebarMaximumWidth = try values.decodeIfPresent(Double.self, forKey: .sidebarMaximumWidth) ?? defaults.sidebarMaximumWidth
    toolbarHeight = try values.decodeIfPresent(Double.self, forKey: .toolbarHeight) ?? defaults.toolbarHeight
    sidebarHeaderHeight = try values.decodeIfPresent(Double.self, forKey: .sidebarHeaderHeight) ?? defaults.sidebarHeaderHeight
    listTopInset = try values.decodeIfPresent(Double.self, forKey: .listTopInset) ?? defaults.listTopInset
    listBottomInset = try values.decodeIfPresent(Double.self, forKey: .listBottomInset) ?? defaults.listBottomInset
    normalLeftInset = try values.decodeIfPresent(Double.self, forKey: .normalLeftInset) ?? defaults.normalLeftInset
    normalRightInset = try values.decodeIfPresent(Double.self, forKey: .normalRightInset) ?? defaults.normalRightInset
    groupedLeftInset = try values.decodeIfPresent(Double.self, forKey: .groupedLeftInset) ?? defaults.groupedLeftInset
    groupedRightInset = try values.decodeIfPresent(Double.self, forKey: .groupedRightInset) ?? defaults.groupedRightInset
    groupHeaderRightInset = try values.decodeIfPresent(Double.self, forKey: .groupHeaderRightInset) ?? defaults.groupHeaderRightInset
    rowHeight = try values.decodeIfPresent(Double.self, forKey: .rowHeight) ?? defaults.rowHeight
    rowSpacing = try values.decodeIfPresent(Double.self, forKey: .rowSpacing) ?? defaults.rowSpacing
    rowCornerRadius = try values.decodeIfPresent(Double.self, forKey: .rowCornerRadius) ?? defaults.rowCornerRadius
    groupHeaderHeight = try values.decodeIfPresent(Double.self, forKey: .groupHeaderHeight) ?? defaults.groupHeaderHeight
    pinnedTileHeight = try values.decodeIfPresent(Double.self, forKey: .pinnedTileHeight) ?? defaults.pinnedTileHeight
    pinnedTileMinimumWidth = try values.decodeIfPresent(Double.self, forKey: .pinnedTileMinimumWidth) ?? defaults.pinnedTileMinimumWidth
    pinnedTileSpacing = try values.decodeIfPresent(Double.self, forKey: .pinnedTileSpacing) ?? defaults.pinnedTileSpacing
    pinnedTileCornerRadius = try values.decodeIfPresent(Double.self, forKey: .pinnedTileCornerRadius) ?? defaults.pinnedTileCornerRadius
    pinnedSectionBottomInset = try values.decodeIfPresent(Double.self, forKey: .pinnedSectionBottomInset) ?? defaults.pinnedSectionBottomInset
  }
}

public struct RadiusNativeMotionConfiguration: Codable, Equatable, Sendable {
  public var rowDurationMilliseconds: Double
  public var fastDurationMilliseconds: Double
  public var collapseDurationMilliseconds: Double
  public var springResponse: Double
  public var springDampingRatio: Double
  public var dragLiftScale: Double
  public var dragLiftShadowOpacity: Double
  public var reducedMotion: Bool

  public static let radiusDefaults = RadiusNativeMotionConfiguration(
    rowDurationMilliseconds: 200,
    fastDurationMilliseconds: 120,
    collapseDurationMilliseconds: 220,
    springResponse: 0.30,
    springDampingRatio: 0.82,
    dragLiftScale: 1.015,
    dragLiftShadowOpacity: 0.18,
    reducedMotion: false
  )

  private enum CodingKeys: String, CodingKey {
    case rowDurationMilliseconds
    case fastDurationMilliseconds
    case collapseDurationMilliseconds
    case springResponse
    case springDampingRatio
    case dragLiftScale
    case dragLiftShadowOpacity
    case reducedMotion
  }

  public init(
    rowDurationMilliseconds: Double,
    fastDurationMilliseconds: Double,
    collapseDurationMilliseconds: Double,
    springResponse: Double,
    springDampingRatio: Double,
    dragLiftScale: Double,
    dragLiftShadowOpacity: Double,
    reducedMotion: Bool
  ) {
    self.rowDurationMilliseconds = rowDurationMilliseconds
    self.fastDurationMilliseconds = fastDurationMilliseconds
    self.collapseDurationMilliseconds = collapseDurationMilliseconds
    self.springResponse = springResponse
    self.springDampingRatio = springDampingRatio
    self.dragLiftScale = dragLiftScale
    self.dragLiftShadowOpacity = dragLiftShadowOpacity
    self.reducedMotion = reducedMotion
  }

  public init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    let defaults = Self.radiusDefaults
    rowDurationMilliseconds = try values.decodeIfPresent(Double.self, forKey: .rowDurationMilliseconds) ?? defaults.rowDurationMilliseconds
    fastDurationMilliseconds = try values.decodeIfPresent(Double.self, forKey: .fastDurationMilliseconds) ?? defaults.fastDurationMilliseconds
    collapseDurationMilliseconds = try values.decodeIfPresent(Double.self, forKey: .collapseDurationMilliseconds) ?? defaults.collapseDurationMilliseconds
    springResponse = try values.decodeIfPresent(Double.self, forKey: .springResponse) ?? defaults.springResponse
    springDampingRatio = try values.decodeIfPresent(Double.self, forKey: .springDampingRatio) ?? defaults.springDampingRatio
    dragLiftScale = try values.decodeIfPresent(Double.self, forKey: .dragLiftScale) ?? defaults.dragLiftScale
    dragLiftShadowOpacity = try values.decodeIfPresent(Double.self, forKey: .dragLiftShadowOpacity) ?? defaults.dragLiftShadowOpacity
    reducedMotion = try values.decodeIfPresent(Bool.self, forKey: .reducedMotion) ?? defaults.reducedMotion
  }
}

public struct RadiusNativeBrowserShellState: Codable, Equatable, Sendable {
  public let shellId: String
  public let profileName: String
  public let accentColor: String
  public let dark: Bool
  public let sidebarCollapsed: Bool
  public let activeTabId: Int?
  public let activeUrl: String
  public let activeAddressDisplayValue: String
  public let activeAddressEditValue: String
  public let canGoBack: Bool
  public let canGoForward: Bool
  public let loading: Bool
  public let tabs: [RadiusNativeTab]
  public let tabGroups: [RadiusNativeTabGroup]
  public let splitLayout: RadiusNativeTabLayout
  public let metrics: RadiusNativeTabMetrics
  public let motion: RadiusNativeMotionConfiguration

  private enum CodingKeys: String, CodingKey {
    case shellId
    case profileName
    case accentColor
    case dark
    case sidebarCollapsed
    case activeTabId
    case activeUrl
    case activeAddressDisplayValue
    case activeAddressEditValue
    case canGoBack
    case canGoForward
    case loading
    case tabs
    case tabGroups
    case splitLayout
    case metrics
    case motion
  }

  public init(
    shellId: String,
    profileName: String = "Profile",
    accentColor: String = "#7c5cff",
    dark: Bool = false,
    sidebarCollapsed: Bool = false,
    activeTabId: Int? = nil,
    activeUrl: String = "",
    activeAddressDisplayValue: String = "",
    activeAddressEditValue: String = "",
    canGoBack: Bool = false,
    canGoForward: Bool = false,
    loading: Bool = false,
    tabs: [RadiusNativeTab] = [],
    tabGroups: [RadiusNativeTabGroup] = [],
    splitLayout: RadiusNativeTabLayout = .init(),
    metrics: RadiusNativeTabMetrics = .radiusDefaults,
    motion: RadiusNativeMotionConfiguration = .radiusDefaults
  ) {
    self.shellId = shellId
    self.profileName = profileName
    self.accentColor = accentColor
    self.dark = dark
    self.sidebarCollapsed = sidebarCollapsed
    self.activeTabId = activeTabId
    self.activeUrl = activeUrl
    self.activeAddressDisplayValue = activeAddressDisplayValue
    self.activeAddressEditValue = activeAddressEditValue
    self.canGoBack = canGoBack
    self.canGoForward = canGoForward
    self.loading = loading
    self.tabs = tabs
    self.tabGroups = tabGroups
    self.splitLayout = splitLayout
    self.metrics = metrics
    self.motion = motion
  }

  public init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    shellId = try values.decodeIfPresent(String.self, forKey: .shellId) ?? ""
    profileName = try values.decodeIfPresent(String.self, forKey: .profileName) ?? "Profile"
    accentColor = try values.decodeIfPresent(String.self, forKey: .accentColor) ?? "#7c5cff"
    dark = try values.decodeIfPresent(Bool.self, forKey: .dark) ?? false
    sidebarCollapsed = try values.decodeIfPresent(Bool.self, forKey: .sidebarCollapsed) ?? false
    activeTabId = try values.decodeIfPresent(Int.self, forKey: .activeTabId)
    activeUrl = try values.decodeIfPresent(String.self, forKey: .activeUrl) ?? ""
    activeAddressDisplayValue = try values.decodeIfPresent(
      String.self,
      forKey: .activeAddressDisplayValue
    ) ?? activeUrl
    activeAddressEditValue = try values.decodeIfPresent(
      String.self,
      forKey: .activeAddressEditValue
    ) ?? activeUrl
    canGoBack = try values.decodeIfPresent(Bool.self, forKey: .canGoBack) ?? false
    canGoForward = try values.decodeIfPresent(Bool.self, forKey: .canGoForward) ?? false
    loading = try values.decodeIfPresent(Bool.self, forKey: .loading) ?? false
    tabs = try values.decodeIfPresent([RadiusNativeTab].self, forKey: .tabs) ?? []
    tabGroups = try values.decodeIfPresent([RadiusNativeTabGroup].self, forKey: .tabGroups) ?? []
    splitLayout = try values.decodeIfPresent(RadiusNativeTabLayout.self, forKey: .splitLayout) ?? .init()
    metrics = try values.decodeIfPresent(RadiusNativeTabMetrics.self, forKey: .metrics) ?? .radiusDefaults
    motion = try values.decodeIfPresent(RadiusNativeMotionConfiguration.self, forKey: .motion) ?? .radiusDefaults
  }
}

extension NSColor {
  static func radiusHex(_ value: String, fallback: NSColor) -> NSColor {
    var hex = value.trimmingCharacters(in: .whitespacesAndNewlines)
    if hex.hasPrefix("#") { hex.removeFirst() }
    guard hex.count == 6, let rgb = UInt64(hex, radix: 16) else { return fallback }
    return NSColor(
      srgbRed: CGFloat((rgb >> 16) & 0xff) / 255,
      green: CGFloat((rgb >> 8) & 0xff) / 255,
      blue: CGFloat(rgb & 0xff) / 255,
      alpha: 1
    )
  }
}
