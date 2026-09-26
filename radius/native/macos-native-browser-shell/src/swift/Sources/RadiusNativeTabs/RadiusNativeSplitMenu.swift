import AppKit
import Foundation

public enum RadiusNativeSplitMenuAction: String, Codable, CaseIterable, Sendable {
  case select
  case newTab = "new-tab"
  case moveTabLeft = "move-tab-left"
  case moveTabRight = "move-tab-right"
  case addLeftSplit = "add-left-split"
  case addRightSplit = "add-right-split"
  case addDownSplit = "add-down-split"
  case separateTabFromSplit = "separate-tab-from-split"
  case cancel
  case dismiss
}

struct RadiusNativeSplitMenuResponse: Codable, Equatable, Sendable {
  let action: RadiusNativeSplitMenuAction
  let tabId: Int?

  static let dismissed = RadiusNativeSplitMenuResponse(action: .dismiss, tabId: nil)
}

struct RadiusNativeSplitMenuPreview: Codable, Equatable, Sendable {
  let tabId: Int?
}

struct RadiusNativeSplitMenuEntry: Decodable, Equatable, Sendable {
  let tabId: Int
  let title: String
  let url: String
  let faviconDataUri: String?
  let active: Bool

  private enum CodingKeys: String, CodingKey {
    case tabId
    case title
    case url
    case faviconDataUri
    case active
  }

  init(
    tabId: Int,
    title: String,
    url: String,
    faviconDataUri: String?,
    active: Bool = false
  ) {
    self.tabId = tabId
    self.title = String(title.prefix(1_000))
    self.url = String(url.prefix(4_000))
    self.faviconDataUri = faviconDataUri.map { String($0.prefix(1_500_000)) }
    self.active = active
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    tabId = try values.decodeIfPresent(Int.self, forKey: .tabId) ?? 0
    title = String((try values.decodeIfPresent(String.self, forKey: .title) ?? "").prefix(1_000))
    url = String((try values.decodeIfPresent(String.self, forKey: .url) ?? "").prefix(4_000))
    let favicon = try values.decodeIfPresent(String.self, forKey: .faviconDataUri)
    faviconDataUri = favicon.map { String($0.prefix(1_500_000)) }
    active = try values.decodeIfPresent(Bool.self, forKey: .active) ?? false
  }

  var displayTitle: String {
    let trimmedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
    if !trimmedTitle.isEmpty { return trimmedTitle }
    if let host = URL(string: url)?.host, !host.isEmpty { return host }
    let trimmedURL = url.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmedURL.isEmpty ? "Untitled" : trimmedURL
  }
}

struct RadiusNativeSplitMenuCommand: Decodable, Equatable, Sendable {
  let action: RadiusNativeSplitMenuAction
  let label: String
  let enabled: Bool
  let separatorBefore: Bool

  private enum CodingKeys: String, CodingKey {
    case action
    case label
    case enabled
    case separatorBefore
  }

  init(
    action: RadiusNativeSplitMenuAction,
    label: String,
    enabled: Bool = true,
    separatorBefore: Bool = false
  ) {
    self.action = action
    self.label = String(label.prefix(160))
    self.enabled = enabled
    self.separatorBefore = separatorBefore
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    let rawAction = try values.decodeIfPresent(String.self, forKey: .action) ?? ""
    guard let action = RadiusNativeSplitMenuAction(rawValue: rawAction), action != .select,
      action != .cancel, action != .dismiss
    else {
      throw DecodingError.dataCorruptedError(
        forKey: .action,
        in: values,
        debugDescription: "Unsupported split menu command"
      )
    }
    self.action = action
    label = String((try values.decodeIfPresent(String.self, forKey: .label) ?? "").prefix(160))
    enabled = try values.decodeIfPresent(Bool.self, forKey: .enabled) ?? true
    separatorBefore = try values.decodeIfPresent(Bool.self, forKey: .separatorBefore) ?? false
  }
}

struct RadiusNativeSplitMenuRequest: Decodable, Equatable, Sendable {
  let anchorRect: RadiusNativeBrowserGeometryRect
  let coordinateSpace: String
  let sourceCellId: String?
  let sourceTabId: Int?
  let tabs: [RadiusNativeSplitMenuEntry]
  let placement: String
  let sectionTitle: String
  let includeNewTabItem: Bool
  let commands: [RadiusNativeSplitMenuCommand]
  let appearance: String

  private enum CodingKeys: String, CodingKey {
    case anchorRect
    case coordinateSpace
    case sourceCellId
    case sourceTabId
    case tabs
    case placement
    case sectionTitle
    case includeNewTabItem
    case commands
    case appearance
  }

  init(
    anchorRect: RadiusNativeBrowserGeometryRect = .init(x: 0, y: 0, width: 0, height: 0),
    coordinateSpace: String = "view",
    sourceCellId: String?,
    sourceTabId: Int,
    tabs: [RadiusNativeSplitMenuEntry],
    placement: String = "below",
    sectionTitle: String = "SPLIT WITH TAB",
    includeNewTabItem: Bool = false,
    commands: [RadiusNativeSplitMenuCommand],
    appearance: String
  ) {
    self.anchorRect = anchorRect
    self.coordinateSpace = coordinateSpace == "screen" ? "screen" : "view"
    self.sourceCellId = sourceCellId.map { String($0.prefix(256)) }
    self.sourceTabId = sourceTabId
    self.tabs = Array(tabs.prefix(500))
    self.placement = placement == "left" ? "left" : "below"
    self.sectionTitle = String(sectionTitle.prefix(160))
    self.includeNewTabItem = includeNewTabItem
    self.commands = Array(commands.prefix(32))
    self.appearance = appearance == "dark" ? "dark" : "light"
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    anchorRect = try values.decode(RadiusNativeBrowserGeometryRect.self, forKey: .anchorRect)
    sourceCellId = try values.decodeIfPresent(String.self, forKey: .sourceCellId)
      .map { String($0.prefix(256)) }
    sourceTabId = try values.decodeIfPresent(Int.self, forKey: .sourceTabId)
    coordinateSpace =
      (try values.decodeIfPresent(String.self, forKey: .coordinateSpace)) == "screen"
      ? "screen" : "view"
    placement =
      (try values.decodeIfPresent(String.self, forKey: .placement)) == "left"
      ? "left" : "below"
    sectionTitle = String(
      (try values.decodeIfPresent(String.self, forKey: .sectionTitle) ?? "SPLIT WITH TAB")
        .prefix(160)
    )
    includeNewTabItem = try values.decodeIfPresent(Bool.self, forKey: .includeNewTabItem) ?? false
    appearance =
      (try values.decodeIfPresent(String.self, forKey: .appearance)) == "dark"
      ? "dark" : "light"

    let rawTabs = try values.decodeIfPresent([RadiusNativeSplitMenuEntry].self, forKey: .tabs) ?? []
    var seenTabIds = Set<Int>()
    tabs = rawTabs.prefix(500).filter { entry in
      entry.tabId > 0 && seenTabIds.insert(entry.tabId).inserted
    }
    commands = Array(
      (try values.decodeIfPresent([RadiusNativeSplitMenuCommand].self, forKey: .commands) ?? [])
        .filter { !$0.label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        .prefix(32)
    )
  }
}

enum RadiusNativeSplitMenuProjection {
  static func request(
    state: RadiusNativeBrowserShellState,
    sourceTabId: Int,
    sourceCellId: String?,
    includeCommands: Bool,
    placement: String = "below"
  ) -> RadiusNativeSplitMenuRequest? {
    guard state.tabs.contains(where: { $0.tabId == sourceTabId }),
      let sourceSlot = state.splitLayout.slots.first(where: {
        $0.root.tabIds.contains(sourceTabId)
      }),
      sourceCellId == nil || containsLeaf(
        sourceSlot.root,
        cellId: sourceCellId!,
        tabId: sourceTabId
      )
    else { return nil }

    let splitTabIds = sourceSlot.root.tabIds
    let excludedTabIds = Set(splitTabIds)
    let entries = state.tabs.compactMap { tab -> RadiusNativeSplitMenuEntry? in
      guard !excludedTabIds.contains(tab.tabId) else { return nil }
      return RadiusNativeSplitMenuEntry(
        tabId: tab.tabId,
        title: tab.title,
        url: tab.url,
        faviconDataUri: tab.favicons.first
      )
    }
    return RadiusNativeSplitMenuRequest(
      sourceCellId: sourceCellId,
      sourceTabId: sourceTabId,
      tabs: entries,
      placement: placement,
      commands: includeCommands ? commands(sourceTabId: sourceTabId, splitTabIds: splitTabIds) : [],
      appearance: state.dark ? "dark" : "light"
    )
  }

  static func commands(
    sourceTabId: Int,
    splitTabIds: [Int]
  ) -> [RadiusNativeSplitMenuCommand] {
    let sourceIndex = splitTabIds.firstIndex(of: sourceTabId)
    let sourceIsSplit = splitTabIds.count > 1 && sourceIndex != nil
    var commands: [RadiusNativeSplitMenuCommand] = []
    if let sourceIndex, sourceIsSplit {
      commands.append(.init(
        action: .moveTabLeft,
        label: "Move Left",
        enabled: sourceIndex > splitTabIds.startIndex
      ))
      commands.append(.init(
        action: .moveTabRight,
        label: "Move Right",
        enabled: sourceIndex < splitTabIds.index(before: splitTabIds.endIndex)
      ))
    }
    commands.append(.init(
      action: .newTab,
      label: "New Tab",
      separatorBefore: sourceIsSplit
    ))
    commands.append(.init(
      action: .addRightSplit,
      label: "Add Right Split",
      separatorBefore: true
    ))
    commands.append(.init(action: .addLeftSplit, label: "Add Left Split"))
    if sourceIsSplit {
      commands.append(.init(
        action: .separateTabFromSplit,
        label: "Separate Tab from Split",
        separatorBefore: true
      ))
    }
    return commands
  }

  private static func containsLeaf(
    _ node: RadiusNativeTabSlotNode,
    cellId: String,
    tabId: Int
  ) -> Bool {
    switch node {
    case .leaf(let id, let candidateTabId):
      return id == cellId && candidateTabId == tabId
    case .split(_, _, let children, _):
      return children.contains(where: { containsLeaf($0, cellId: cellId, tabId: tabId) })
    }
  }
}

enum RadiusNativeSplitMenuPresentation {
  static let menuWidth: CGFloat = 254
  static let visibleTabLimit = 12
  static let anchorGap: CGFloat = 4

  static func directTabs(_ tabs: [RadiusNativeSplitMenuEntry]) -> ArraySlice<
    RadiusNativeSplitMenuEntry
  > {
    tabs.prefix(visibleTabLimit)
  }

  static func overflowTabs(_ tabs: [RadiusNativeSplitMenuEntry]) -> ArraySlice<
    RadiusNativeSplitMenuEntry
  > {
    tabs.dropFirst(min(visibleTabLimit, tabs.count))
  }

  static func menuOrigin(
    localAnchorRect: CGRect,
    placement: String,
    sourceViewFlipped: Bool
  ) -> CGPoint {
    CGPoint(
      x: placement == "left" ? localAnchorRect.minX : localAnchorRect.maxX - menuWidth,
      y: sourceViewFlipped
        ? localAnchorRect.maxY + anchorGap
        : localAnchorRect.minY - anchorGap
    )
  }

  static func anchorPoint(
    sourceView: NSView,
    anchorRect: CGRect,
    coordinateSpace: String,
    placement: String
  ) -> CGPoint {
    var localRect = anchorRect
    if coordinateSpace == "screen", let window = sourceView.window {
      let screenTop = NSScreen.screens.first?.frame.maxY ?? 0
      let screenRect = CGRect(
        x: anchorRect.minX,
        y: screenTop - anchorRect.minY - anchorRect.height,
        width: anchorRect.width,
        height: anchorRect.height
      )
      localRect = sourceView.convert(window.convertFromScreen(screenRect), from: nil)
    } else if !sourceView.isFlipped {
      localRect.origin.y = sourceView.bounds.height - anchorRect.minY - anchorRect.height
    }
    if localRect.isEmpty {
      localRect = CGRect(
        x: sourceView.bounds.midX - 1,
        y: sourceView.bounds.midY - 1,
        width: 2,
        height: 2
      )
    }
    return menuOrigin(
      localAnchorRect: localRect,
      placement: placement,
      sourceViewFlipped: sourceView.isFlipped
    )
  }
}

@MainActor
private final class RadiusNativeSplitMenuItemPayload: NSObject {
  let action: RadiusNativeSplitMenuAction
  let tabId: Int?

  init(action: RadiusNativeSplitMenuAction, tabId: Int? = nil) {
    self.action = action
    self.tabId = tabId
  }
}

@MainActor
private final class RadiusNativeSplitMenuHeaderView: NSView {
  private let label = RadiusNativeTextField(labelWithString: "")

  init(title: String, width: CGFloat) {
    super.init(frame: CGRect(x: 0, y: 0, width: width, height: 21))
    autoresizingMask = [.width]
    label.stringValue = title
    label.font = .systemFont(ofSize: 10, weight: .semibold)
    label.textColor = .tertiaryLabelColor
    label.lineBreakMode = .byTruncatingTail
    label.cell?.usesSingleLineMode = true
    addSubview(label)
    setAccessibilityElement(true)
    setAccessibilityRole(.staticText)
    setAccessibilityLabel(title)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override var isFlipped: Bool { true }

  override func layout() {
    super.layout()
    label.frame = CGRect(x: 12, y: 3, width: max(0, bounds.width - 24), height: 15)
  }
}

@MainActor
private final class RadiusNativeSplitMenuRowView: NSView {
  var onHover: (() -> Void)?
  var onActivate: (() -> Void)?

  private let highlightLayer = CALayer()
  private let iconView = NSImageView(frame: .zero)
  private let titleLabel = RadiusNativeTextField(labelWithString: "")
  private var trackingAreaRef: NSTrackingArea?
  private var highlighted = false

  init(title: String, image: NSImage?, width: CGFloat, accessibilityIdentifier: String) {
    super.init(frame: CGRect(x: 0, y: 0, width: width, height: 24))
    autoresizingMask = [.width]
    wantsLayer = true
    highlightLayer.cornerRadius = 5
    if #available(macOS 10.15, *) { highlightLayer.cornerCurve = .continuous }
    highlightLayer.actions = ["backgroundColor": NSNull()]
    layer?.addSublayer(highlightLayer)

    iconView.image = image
    iconView.imageScaling = .scaleProportionallyUpOrDown
    if image?.isTemplate == true { iconView.contentTintColor = .tertiaryLabelColor }
    addSubview(iconView)

    titleLabel.stringValue = title
    titleLabel.font = .menuFont(ofSize: 0)
    titleLabel.textColor = .labelColor
    titleLabel.lineBreakMode = .byTruncatingTail
    titleLabel.cell?.usesSingleLineMode = true
    addSubview(titleLabel)

    setAccessibilityElement(true)
    setAccessibilityRole(.menuItem)
    setAccessibilityLabel(title)
    setAccessibilityIdentifier(accessibilityIdentifier)
    setAccessibilityEnabled(true)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override var isFlipped: Bool { true }

  override func layout() {
    super.layout()
    highlightLayer.frame = bounds.insetBy(dx: 5, dy: 1.5)
    iconView.frame = CGRect(x: 12, y: 4, width: 16, height: 16)
    titleLabel.frame = CGRect(x: 34, y: 3, width: max(0, bounds.width - 46), height: 18)
  }

  override func updateTrackingAreas() {
    super.updateTrackingAreas()
    if let trackingAreaRef { removeTrackingArea(trackingAreaRef) }
    let area = NSTrackingArea(
      rect: .zero,
      options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect],
      owner: self,
      userInfo: nil
    )
    addTrackingArea(area)
    trackingAreaRef = area
  }

  override func mouseEntered(with event: NSEvent) {
    onHover?()
  }

  override func mouseUp(with event: NSEvent) {
    let point = convert(event.locationInWindow, from: nil)
    if bounds.contains(point) { onActivate?() }
  }

  override func accessibilityPerformPress() -> Bool {
    onActivate?()
    return true
  }

  func setHighlighted(_ value: Bool) {
    guard highlighted != value else { return }
    highlighted = value
    setAccessibilitySelected(value)
    highlightLayer.backgroundColor =
      value ? NSColor.controlAccentColor.cgColor : NSColor.clear.cgColor
    titleLabel.textColor = value ? .alternateSelectedControlTextColor : .labelColor
  }
}

@MainActor
final class RadiusNativeSplitMenuSession: NSObject, NSMenuDelegate {
  let promptId: String
  var sourceTabIdForTest: Int? { request.sourceTabId }
  var sourceCellIdForTest: String? { request.sourceCellId }

  private let request: RadiusNativeSplitMenuRequest
  private let sourceView: NSView
  private let onPreview: (RadiusNativeSplitMenuPreview) -> Void
  private let onResolve: (RadiusNativeSplitMenuResponse) -> Void
  private var menu: NSMenu?
  private var rowViews: [ObjectIdentifier: RadiusNativeSplitMenuRowView] = [:]
  private var selectedResponse: RadiusNativeSplitMenuResponse?
  private var presenting = false
  private var resolved = false
  private var previewInitialized = false
  private var previewTabId: Int?

  init(
    promptId: String,
    request: RadiusNativeSplitMenuRequest,
    sourceView: NSView,
    onPreview: @escaping (RadiusNativeSplitMenuPreview) -> Void,
    onResolve: @escaping (RadiusNativeSplitMenuResponse) -> Void
  ) {
    self.promptId = promptId
    self.request = request
    self.sourceView = sourceView
    self.onPreview = onPreview
    self.onResolve = onResolve
  }

  func present() {
    guard !resolved, sourceView.window != nil else {
      finish(with: .dismissed)
      return
    }
    let menu = buildMenu()
    self.menu = menu
    presenting = true
    let point = RadiusNativeSplitMenuPresentation.anchorPoint(
      sourceView: sourceView,
      anchorRect: sourceView.bounds,
      coordinateSpace: "view",
      placement: request.placement
    )
    menu.popUp(positioning: nil, at: point, in: sourceView)
    presenting = false
    finish(with: selectedResponse ?? .dismissed)
  }

  @discardableResult
  func dismiss() -> Bool {
    guard !resolved else { return false }
    selectedResponse = .dismissed
    if presenting {
      menu?.cancelTrackingWithoutAnimation()
    } else {
      finish(with: .dismissed)
    }
    return true
  }

  func menu(_ menu: NSMenu, willHighlight item: NSMenuItem?) {
    highlight(item)
  }

  func menuDidClose(_ menu: NSMenu) {
    highlight(nil)
  }

  @objc private func activateItem(_ sender: NSMenuItem) {
    activate(sender)
  }

  private func buildMenu() -> NSMenu {
    let menu = NSMenu(title: "Split with tab")
    menu.autoenablesItems = false
    menu.minimumWidth = RadiusNativeSplitMenuPresentation.menuWidth
    menu.delegate = self
    menu.appearance = NSAppearance(named: request.appearance == "dark" ? .darkAqua : .aqua)
    if #available(macOS 14.0, *) { menu.presentationStyle = .regular }

    let header = NSMenuItem(title: request.sectionTitle, action: nil, keyEquivalent: "")
    header.isEnabled = false
    header.view = RadiusNativeSplitMenuHeaderView(
      title: request.sectionTitle,
      width: RadiusNativeSplitMenuPresentation.menuWidth
    )
    menu.addItem(header)

    for command in request.commands {
      if command.separatorBefore { menu.addItem(.separator()) }
      let item = NSMenuItem(
        title: command.label,
        action: #selector(activateItem(_:)),
        keyEquivalent: ""
      )
      item.target = self
      item.isEnabled = command.enabled
      item.representedObject = RadiusNativeSplitMenuItemPayload(action: command.action)
      menu.addItem(item)
    }

    if !request.commands.isEmpty && !request.tabs.isEmpty { menu.addItem(.separator()) }
    for entry in RadiusNativeSplitMenuPresentation.directTabs(request.tabs) {
      menu.addItem(makeTabItem(entry))
    }

    let overflow = RadiusNativeSplitMenuPresentation.overflowTabs(request.tabs)
    if !overflow.isEmpty {
      let item = NSMenuItem(title: "Show More", action: nil, keyEquivalent: "")
      item.image = NSImage(systemSymbolName: "ellipsis", accessibilityDescription: nil)
      let submenu = NSMenu(title: "Show More")
      submenu.autoenablesItems = false
      submenu.minimumWidth = RadiusNativeSplitMenuPresentation.menuWidth
      submenu.delegate = self
      for entry in overflow { submenu.addItem(makeTabItem(entry)) }
      item.submenu = submenu
      menu.addItem(item)
    }

    if request.includeNewTabItem {
      menu.addItem(.separator())
      let item = NSMenuItem(
        title: "New Tab", action: #selector(activateItem(_:)), keyEquivalent: "")
      item.target = self
      item.representedObject = RadiusNativeSplitMenuItemPayload(action: .newTab)
      item.view = makeRowView(
        title: "New Tab",
        image: NSImage(systemSymbolName: "plus", accessibilityDescription: nil),
        identifier: "radius.split-menu.new-tab",
        item: item
      )
      menu.addItem(item)
    }
    return menu
  }

  private func makeTabItem(_ entry: RadiusNativeSplitMenuEntry) -> NSMenuItem {
    let item = NSMenuItem(
      title: entry.displayTitle, action: #selector(activateItem(_:)), keyEquivalent: "")
    item.target = self
    item.representedObject = RadiusNativeSplitMenuItemPayload(action: .select, tabId: entry.tabId)
    item.view = makeRowView(
      title: entry.displayTitle,
      image: splitMenuImage(from: entry.faviconDataUri),
      identifier: "radius.split-menu.tab.\(entry.tabId)",
      item: item
    )
    return item
  }

  private func makeRowView(
    title: String,
    image: NSImage?,
    identifier: String,
    item: NSMenuItem
  ) -> RadiusNativeSplitMenuRowView {
    let row = RadiusNativeSplitMenuRowView(
      title: title,
      image: image ?? splitMenuFallbackImage(),
      width: RadiusNativeSplitMenuPresentation.menuWidth,
      accessibilityIdentifier: identifier
    )
    row.onHover = { [weak self, weak item] in
      guard let item else { return }
      self?.highlight(item)
    }
    row.onActivate = { [weak self, weak item] in
      guard let item else { return }
      self?.activate(item)
    }
    rowViews[ObjectIdentifier(item)] = row
    return row
  }

  private func highlight(_ item: NSMenuItem?) {
    for (identifier, row) in rowViews {
      row.setHighlighted(item.map(ObjectIdentifier.init) == identifier)
    }
    let payload = item?.representedObject as? RadiusNativeSplitMenuItemPayload
    publishPreview(payload?.action == .select ? payload?.tabId : nil)
  }

  private func activate(_ item: NSMenuItem) {
    guard item.isEnabled,
      let payload = item.representedObject as? RadiusNativeSplitMenuItemPayload
    else { return }
    let response = RadiusNativeSplitMenuResponse(action: payload.action, tabId: payload.tabId)
    selectedResponse = response
    guard presenting else {
      finish(with: response)
      return
    }
    menu?.cancelTrackingWithoutAnimation()
    // Accessibility actions can arrive inside AppKit's nested menu event loop.
    // `cancelTrackingWithoutAnimation()` normally makes `popUp` return
    // synchronously, but scheduling an idempotent completion guarantees the
    // semantic result is delivered if AppKit defers that unwind.
    DispatchQueue.main.async { [weak self] in
      guard let self, !self.resolved, self.selectedResponse == response else { return }
      self.finish(with: response)
    }
  }

  private func finish(with response: RadiusNativeSplitMenuResponse) {
    guard !resolved else { return }
    resolved = true
    publishPreview(nil)
    onResolve(response)
    menu = nil
    rowViews.removeAll()
  }

  private func publishPreview(_ tabId: Int?) {
    if previewInitialized && previewTabId == tabId { return }
    previewInitialized = true
    previewTabId = tabId
    onPreview(.init(tabId: tabId))
  }
}

private func splitMenuImage(from dataURI: String?) -> NSImage? {
  guard let dataURI,
    dataURI.utf8.count <= 1_500_000,
    dataURI.lowercased().hasPrefix("data:"),
    let comma = dataURI.firstIndex(of: ",")
  else { return nil }
  let metadata = dataURI[..<comma].lowercased()
  let payload = String(dataURI[dataURI.index(after: comma)...])
  let data =
    metadata.contains(";base64")
    ? Data(base64Encoded: payload, options: .ignoreUnknownCharacters)
    : payload.removingPercentEncoding?.data(using: .utf8)
  guard let data, data.count <= 1_000_000, let image = NSImage(data: data) else { return nil }
  image.size = CGSize(width: 16, height: 16)
  return image
}

private func splitMenuFallbackImage() -> NSImage? {
  let image = NSImage(systemSymbolName: "globe", accessibilityDescription: nil)
  image?.size = CGSize(width: 16, height: 16)
  return image
}
