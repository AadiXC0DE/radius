import AppKit
import Foundation

enum RadiusNativeTabSearchAction: String, Codable, Equatable, Sendable {
  case select
  case newTab = "new-tab"
  case restoreRecentlyClosed = "restore-recently-closed"
  case openHistory = "open-history"
  case openBookmarks = "open-bookmarks"
  case cancel
  case dismiss
}

enum RadiusNativeTabSearchRecentlyClosedType: String, Codable, Equatable, Sendable {
  case tab
  case tabGroup
  case window
}

struct RadiusNativeTabSearchResponse: Codable, Equatable, Sendable {
  let action: RadiusNativeTabSearchAction
  let tabId: Int?
  let recentlyClosedEntryId: String?
  let recentlyClosedEntryType: RadiusNativeTabSearchRecentlyClosedType?

  static let dismissed = RadiusNativeTabSearchResponse(
    action: .dismiss,
    tabId: nil,
    recentlyClosedEntryId: nil,
    recentlyClosedEntryType: nil
  )
}

struct RadiusNativeTabSearchPreview: Codable, Equatable, Sendable {
  let tabId: Int?
}

struct RadiusNativeTabSearchEntry: Decodable, Equatable, Sendable {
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

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    tabId = try values.decodeIfPresent(Int.self, forKey: .tabId) ?? 0
    title = String((try values.decodeIfPresent(String.self, forKey: .title) ?? "").prefix(1_000))
    url = String((try values.decodeIfPresent(String.self, forKey: .url) ?? "").prefix(4_000))
    faviconDataUri = try values.decodeIfPresent(String.self, forKey: .faviconDataUri)
      .map { String($0.prefix(1_500_000)) }
    active = try values.decodeIfPresent(Bool.self, forKey: .active) ?? false
  }

  var host: String {
    guard let host = URL(string: url)?.host else { return "" }
    return host
  }

  var displayTitle: String {
    let trimmedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
    if !trimmedTitle.isEmpty { return trimmedTitle }
    if !host.isEmpty { return host }
    let trimmedURL = url.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmedURL.isEmpty ? "Untitled" : trimmedURL
  }

  func matches(query: String) -> Bool {
    title.localizedCaseInsensitiveContains(query)
      || url.localizedCaseInsensitiveContains(query)
      || host.localizedCaseInsensitiveContains(query)
  }
}

struct RadiusNativeTabSearchRecentlyClosedEntry: Decodable, Equatable, Sendable {
  let id: String
  let type: RadiusNativeTabSearchRecentlyClosedType
  let title: String
  let url: String
  let faviconDataUri: String?
  let tabCount: Int

  private enum CodingKeys: String, CodingKey {
    case id
    case type
    case title
    case url
    case faviconDataUri
    case tabCount
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    id = String((try values.decodeIfPresent(String.self, forKey: .id) ?? "").prefix(256))
    type = try values.decodeIfPresent(
      RadiusNativeTabSearchRecentlyClosedType.self,
      forKey: .type
    ) ?? .tab
    title = String((try values.decodeIfPresent(String.self, forKey: .title) ?? "").prefix(1_000))
    url = String((try values.decodeIfPresent(String.self, forKey: .url) ?? "").prefix(4_000))
    faviconDataUri = try values.decodeIfPresent(String.self, forKey: .faviconDataUri)
      .map { String($0.prefix(1_500_000)) }
    tabCount = max(0, try values.decodeIfPresent(Int.self, forKey: .tabCount) ?? 0)
  }

  var host: String {
    guard let host = URL(string: url)?.host else { return "" }
    return host
  }

  var displayTitle: String {
    let trimmedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
    let base: String
    if !trimmedTitle.isEmpty {
      base = trimmedTitle
    } else if !host.isEmpty {
      base = host
    } else {
      let trimmedURL = url.trimmingCharacters(in: .whitespacesAndNewlines)
      base = trimmedURL.isEmpty ? (type == .window ? "Window" : "Untitled") : trimmedURL
    }
    return type != .tab && tabCount > 0 ? "\(base) (\(tabCount))" : base
  }
}

enum RadiusNativeTabSearchPlacement: String, Sendable {
  case below, left, above
}

struct RadiusNativeTabSearchRequest: Decodable, Equatable, Sendable {
  let tabs: [RadiusNativeTabSearchEntry]
  let recentlyClosedEntries: [RadiusNativeTabSearchRecentlyClosedEntry]
  let appearance: String
  let placement: RadiusNativeTabSearchPlacement

  private enum CodingKeys: String, CodingKey {
    case tabs
    case recentlyClosedEntries
    case appearance
    case placement
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    let decodedTabs = try values.decodeIfPresent([RadiusNativeTabSearchEntry].self, forKey: .tabs) ?? []
    var seenTabIds = Set<Int>()
    tabs = decodedTabs.prefix(500).filter { entry in
      entry.tabId > 0 && seenTabIds.insert(entry.tabId).inserted
    }
    let decodedRecent = try values.decodeIfPresent(
      [RadiusNativeTabSearchRecentlyClosedEntry].self,
      forKey: .recentlyClosedEntries
    ) ?? []
    var seenRecentIds = Set<String>()
    recentlyClosedEntries = decodedRecent.prefix(100).filter { entry in
      !entry.id.isEmpty && seenRecentIds.insert(entry.id).inserted
    }
    appearance = (try values.decodeIfPresent(String.self, forKey: .appearance)) == "dark"
      ? "dark" : "light"
    placement = (try values.decodeIfPresent(String.self, forKey: .placement))
      .flatMap(RadiusNativeTabSearchPlacement.init(rawValue:)) ?? .below
  }
}

enum RadiusNativeTabSearchPresentation {
  static let menuWidth: CGFloat = 320
  static let visibleOpenTabLimit = 5
  static let visibleRecentlyClosedLimit = 6
  static let anchorGap: CGFloat = 4

  static func visibleOpenTabIDs(
    entries: [RadiusNativeTabSearchEntry],
    query: String
  ) -> [Int] {
    let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty {
      return Array(entries.prefix(visibleOpenTabLimit).map(\.tabId))
    }
    return entries.filter { $0.matches(query: trimmed) }.map(\.tabId)
  }

  static func anchorPoint(
    sourceView: NSView,
    menuSize: CGSize,
    placement: RadiusNativeTabSearchPlacement
  ) -> CGPoint {
    // NSMenu takes its top-left corner, not the nearest menu edge. Include
    // the measured height so even short menus open above the footer button.
    let y: CGFloat
    if placement == .above {
      y = sourceView.isFlipped
        ? sourceView.bounds.minY - anchorGap - menuSize.height
        : sourceView.bounds.maxY + anchorGap + menuSize.height
    } else {
      y = sourceView.isFlipped
        ? sourceView.bounds.maxY + anchorGap
        : sourceView.bounds.minY - anchorGap
    }
    return CGPoint(
      x: placement == .below ? sourceView.bounds.maxX - menuSize.width : sourceView.bounds.minX,
      y: y)
  }
}

@MainActor
private final class RadiusNativeTabSearchPayload: NSObject {
  let response: RadiusNativeTabSearchResponse
  let previewTabId: Int?

  init(response: RadiusNativeTabSearchResponse, previewTabId: Int? = nil) {
    self.response = response
    self.previewTabId = previewTabId
  }
}

@MainActor
private final class RadiusNativeTabSearchHeaderView: NSView {
  let searchField = NSSearchField(frame: .zero)

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    autoresizingMask = [.width]
    searchField.font = .systemFont(ofSize: 13)
    searchField.placeholderString = "Search tabs (⇧⌘A)…"
    searchField.focusRingType = .none
    searchField.recentsAutosaveName = nil
    if let cell = searchField.cell as? NSSearchFieldCell {
      cell.focusRingType = .none
      cell.searchButtonCell = nil
    }
    searchField.setAccessibilityIdentifier("radius.tab-search.search-field")
    addSubview(searchField)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override var isFlipped: Bool { true }

  override func layout() {
    super.layout()
    searchField.frame = CGRect(x: 5, y: 2, width: max(0, bounds.width - 10), height: 28)
  }
}

@MainActor
private final class RadiusNativeTabSearchHeaderLabelView: NSView {
  private let label = RadiusNativeTextField(labelWithString: "")

  init(title: String) {
    super.init(frame: CGRect(x: 0, y: 0, width: RadiusNativeTabSearchPresentation.menuWidth, height: 21))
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
private final class RadiusNativeTabSearchRowView: NSView {
  var onHover: (() -> Void)?
  var onActivate: (() -> Void)?

  private let highlightLayer = CALayer()
  private let iconView = NSImageView(frame: .zero)
  private let titleLabel = RadiusNativeTextField(labelWithString: "")
  private var trackingAreaRef: NSTrackingArea?
  private var highlighted = false

  init(title: String, image: NSImage?, accessibilityIdentifier: String) {
    super.init(frame: CGRect(x: 0, y: 0, width: RadiusNativeTabSearchPresentation.menuWidth, height: 24))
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
    highlightLayer.backgroundColor = value ? NSColor.controlAccentColor.cgColor : NSColor.clear.cgColor
    titleLabel.textColor = value ? .alternateSelectedControlTextColor : .labelColor
  }
}

@MainActor
final class RadiusNativeTabSearchMenuSession: NSObject, NSMenuDelegate, NSSearchFieldDelegate {
  let promptId: String

  private let request: RadiusNativeTabSearchRequest
  private let sourceView: NSView
  private let onPreview: (RadiusNativeTabSearchPreview) -> Void
  private let onResolve: (RadiusNativeTabSearchResponse) -> Void
  private var menu: NSMenu?
  private var headerView: RadiusNativeTabSearchHeaderView?
  private var tabItems: [(item: NSMenuItem, entry: RadiusNativeTabSearchEntry)] = []
  private var navigableItems: [NSMenuItem] = []
  private var rowViews: [ObjectIdentifier: RadiusNativeTabSearchRowView] = [:]
  private var sectionHeaderItem: NSMenuItem?
  private var showAllOpenTabsItem: NSMenuItem?
  private var emptyStateItem: NSMenuItem?
  private var selectedItem: NSMenuItem?
  private var selectedResponse: RadiusNativeTabSearchResponse?
  private var keyMonitor: Any?
  private var presenting = false
  private var resolved = false
  private var previewInitialized = false
  private var previewTabId: Int?
  private var lastHandledArrowTimestamp: TimeInterval = -1

  init(
    promptId: String,
    request: RadiusNativeTabSearchRequest,
    sourceView: NSView,
    onPreview: @escaping (RadiusNativeTabSearchPreview) -> Void,
    onResolve: @escaping (RadiusNativeTabSearchResponse) -> Void
  ) {
    self.promptId = promptId
    self.request = request
    self.sourceView = sourceView
    self.onPreview = onPreview
    self.onResolve = onResolve
  }

  func present() {
    guard !resolved, sourceView.window != nil, !sourceView.bounds.isEmpty else {
      finish(with: .dismissed)
      return
    }
    let menu = buildMenu()
    self.menu = menu
    menu.update()
    installKeyMonitor()
    presenting = true
    menu.popUp(
      positioning: nil,
      at: RadiusNativeTabSearchPresentation.anchorPoint(
        sourceView: sourceView, menuSize: menu.size, placement: request.placement),
      in: sourceView
    )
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

  func menuWillOpen(_ menu: NSMenu) {
    RunLoop.current.perform(inModes: [.eventTracking, .default]) { [weak self] in
      Task { @MainActor in
        self?.focusSearchField()
      }
    }
  }

  func menuDidClose(_ menu: NSMenu) {
    publishPreview(nil)
  }

  func menu(_ menu: NSMenu, willHighlight item: NSMenuItem?) {
    let event = NSApp.currentEvent
    if event?.type == .keyDown, event?.keyCode == 125 || event?.keyCode == 126 {
      if event?.timestamp != lastHandledArrowTimestamp {
        lastHandledArrowTimestamp = event?.timestamp ?? -1
        moveSelection(delta: event?.keyCode == 125 ? 1 : -1)
      }
      RunLoop.current.perform(inModes: [.eventTracking, .default]) { [weak self] in
        Task { @MainActor in
          self?.focusSearchField()
        }
      }
      return
    }
    let payload = item?.representedObject as? RadiusNativeTabSearchPayload
    if payload?.previewTabId != nil {
      select(item)
    } else if item?.isEnabled == true && item?.action != nil {
      select(nil)
    }
  }

  func controlTextDidChange(_ notification: Notification) {
    applyFilter(headerView?.searchField.stringValue ?? "")
  }

  func control(
    _ control: NSControl,
    textView: NSTextView,
    doCommandBy commandSelector: Selector
  ) -> Bool {
    guard control === headerView?.searchField else { return false }
    if commandSelector == #selector(NSResponder.insertNewline(_:))
      || commandSelector == #selector(NSResponder.insertNewlineIgnoringFieldEditor(_:))
      || commandSelector == #selector(NSResponder.insertLineBreak(_:))
    {
      activateSelectedItem()
      return true
    }
    if commandSelector == #selector(NSResponder.moveDown(_:)) {
      moveSelection(delta: 1)
      focusSearchField()
      return true
    }
    if commandSelector == #selector(NSResponder.moveUp(_:)) {
      moveSelection(delta: -1)
      focusSearchField()
      return true
    }
    return false
  }

  @objc private func activateItem(_ sender: NSMenuItem) {
    guard sender.isEnabled,
      let payload = sender.representedObject as? RadiusNativeTabSearchPayload
    else { return }
    selectedResponse = payload.response
    menu?.cancelTrackingWithoutAnimation()
  }

  private func buildMenu() -> NSMenu {
    let menu = NSMenu(title: "Search tabs")
    menu.autoenablesItems = false
    menu.minimumWidth = RadiusNativeTabSearchPresentation.menuWidth
    menu.delegate = self
    menu.appearance = NSAppearance(named: request.appearance == "dark" ? .darkAqua : .aqua)
    if #available(macOS 14.0, *) { menu.presentationStyle = .regular }

    let headerView = RadiusNativeTabSearchHeaderView(
      frame: CGRect(x: 0, y: 0, width: RadiusNativeTabSearchPresentation.menuWidth, height: 32)
    )
    headerView.searchField.delegate = self
    self.headerView = headerView
    let searchItem = NSMenuItem()
    searchItem.view = headerView
    menu.addItem(searchItem)

    let sectionHeader = makeSectionHeader("Open Tabs", identifier: "open-tabs")
    sectionHeaderItem = sectionHeader
    menu.addItem(sectionHeader)

    for (index, entry) in request.tabs.enumerated() {
      let item = makeTabItem(entry, identifierSuffix: "direct")
      item.isHidden = index >= RadiusNativeTabSearchPresentation.visibleOpenTabLimit
      menu.addItem(item)
      tabItems.append((item, entry))
      navigableItems.append(item)
    }

    if request.tabs.count > RadiusNativeTabSearchPresentation.visibleOpenTabLimit {
      let showAll = NSMenuItem(title: "Show All", action: nil, keyEquivalent: "")
      showAll.image = symbolImage("ellipsis")
      showAll.identifier = NSUserInterfaceItemIdentifier("radius.tab-search.show-all")
      let submenu = NSMenu(title: "Show All")
      submenu.autoenablesItems = false
      submenu.minimumWidth = RadiusNativeTabSearchPresentation.menuWidth
      submenu.delegate = self
      for entry in request.tabs.dropFirst(RadiusNativeTabSearchPresentation.visibleOpenTabLimit) {
        submenu.addItem(makeTabItem(entry, identifierSuffix: "overflow"))
      }
      showAll.submenu = submenu
      menu.addItem(showAll)
      showAllOpenTabsItem = showAll
    }

    let empty = NSMenuItem(title: "No matching tabs", action: nil, keyEquivalent: "")
    empty.isEnabled = false
    empty.isHidden = true
    empty.attributedTitle = NSAttributedString(
      string: "No matching tabs",
      attributes: [
        .font: NSFont.systemFont(ofSize: 13),
        .foregroundColor: NSColor.tertiaryLabelColor,
      ]
    )
    empty.identifier = NSUserInterfaceItemIdentifier("radius.tab-search.empty")
    menu.addItem(empty)
    emptyStateItem = empty

    if !request.recentlyClosedEntries.isEmpty {
      menu.addItem(makeSectionHeader("Recently Closed", identifier: "recently-closed"))
      for entry in request.recentlyClosedEntries.prefix(
        RadiusNativeTabSearchPresentation.visibleRecentlyClosedLimit
      ) {
        let item = makeRecentlyClosedItem(entry, identifierSuffix: "direct")
        menu.addItem(item)
        navigableItems.append(item)
      }
      let hidden = request.recentlyClosedEntries.dropFirst(
        RadiusNativeTabSearchPresentation.visibleRecentlyClosedLimit
      )
      if !hidden.isEmpty {
        let showMore = NSMenuItem(title: "Show More", action: nil, keyEquivalent: "")
        showMore.image = symbolImage("ellipsis")
        showMore.identifier = NSUserInterfaceItemIdentifier("radius.tab-search.recent.show-more")
        let submenu = NSMenu(title: "Show More")
        submenu.autoenablesItems = false
        submenu.minimumWidth = RadiusNativeTabSearchPresentation.menuWidth
        submenu.delegate = self
        for entry in hidden {
          submenu.addItem(makeRecentlyClosedItem(entry, identifierSuffix: "overflow"))
        }
        showMore.submenu = submenu
        menu.addItem(showMore)
      }
    }

    menu.addItem(.separator())
    let history = makeActionItem(
      title: "History",
      symbolName: "clock.arrow.circlepath",
      identifier: "radius.tab-search.open-history",
      response: .init(
        action: .openHistory,
        tabId: nil,
        recentlyClosedEntryId: nil,
        recentlyClosedEntryType: nil
      )
    )
    menu.addItem(history)
    navigableItems.append(history)
    let bookmarks = makeActionItem(
      title: "Bookmarks",
      symbolName: "bookmark",
      identifier: "radius.tab-search.open-bookmarks",
      response: .init(
        action: .openBookmarks,
        tabId: nil,
        recentlyClosedEntryId: nil,
        recentlyClosedEntryType: nil
      )
    )
    menu.addItem(bookmarks)
    navigableItems.append(bookmarks)
    return menu
  }

  private func makeSectionHeader(_ title: String, identifier: String) -> NSMenuItem {
    let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
    item.isEnabled = false
    item.identifier = NSUserInterfaceItemIdentifier("radius.tab-search.section.\(identifier)")
    item.view = RadiusNativeTabSearchHeaderLabelView(title: title)
    return item
  }

  private func makeTabItem(
    _ entry: RadiusNativeTabSearchEntry,
    identifierSuffix: String
  ) -> NSMenuItem {
    makeActionItem(
      title: entry.displayTitle,
      image: tabSearchImage(from: entry.faviconDataUri) ?? symbolImage("globe"),
      identifier: "radius.tab-search.tab.\(entry.tabId).\(identifierSuffix)",
      response: .init(
        action: .select,
        tabId: entry.tabId,
        recentlyClosedEntryId: nil,
        recentlyClosedEntryType: nil
      ),
      previewTabId: entry.tabId
    )
  }

  private func makeRecentlyClosedItem(
    _ entry: RadiusNativeTabSearchRecentlyClosedEntry,
    identifierSuffix: String
  ) -> NSMenuItem {
    let fallbackSymbol = entry.type == .window
      ? "macwindow"
      : entry.type == .tabGroup ? "rectangle.stack" : "globe"
    return makeActionItem(
      title: entry.displayTitle,
      image: tabSearchImage(from: entry.faviconDataUri) ?? symbolImage(fallbackSymbol),
      identifier: "radius.tab-search.recent.\(entry.id).\(identifierSuffix)",
      response: .init(
        action: .restoreRecentlyClosed,
        tabId: nil,
        recentlyClosedEntryId: entry.id,
        recentlyClosedEntryType: entry.type
      )
    )
  }

  private func makeActionItem(
    title: String,
    symbolName: String,
    identifier: String,
    response: RadiusNativeTabSearchResponse
  ) -> NSMenuItem {
    makeActionItem(
      title: title,
      image: symbolImage(symbolName),
      identifier: identifier,
      response: response
    )
  }

  private func makeActionItem(
    title: String,
    image: NSImage?,
    identifier: String,
    response: RadiusNativeTabSearchResponse,
    previewTabId: Int? = nil
  ) -> NSMenuItem {
    let item = NSMenuItem(title: title, action: #selector(activateItem(_:)), keyEquivalent: "")
    item.target = self
    item.representedObject = RadiusNativeTabSearchPayload(
      response: response,
      previewTabId: previewTabId
    )
    let row = RadiusNativeTabSearchRowView(
      title: title,
      image: image,
      accessibilityIdentifier: identifier
    )
    row.onHover = { [weak self, weak item] in
      self?.select(item)
    }
    row.onActivate = { [weak self, weak item] in
      guard let item else { return }
      self?.activateItem(item)
    }
    item.view = row
    rowViews[ObjectIdentifier(item)] = row
    return item
  }

  private func installKeyMonitor() {
    keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
      guard let self, let headerView = self.headerView else { return event }
      switch event.keyCode {
      case 36, 76:
        self.activateSelectedItem()
        return nil
      case 125:
        self.moveSelection(delta: 1)
        self.focusSearchField()
        return nil
      case 126:
        self.moveSelection(delta: -1)
        self.focusSearchField()
        return nil
      case 53:
        return event
      default:
        break
      }
      let modifiers = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
      if !modifiers.intersection([.command, .control]).isEmpty { return event }
      guard let characters = event.characters, !characters.isEmpty else { return event }
      self.focusSearchField()
      if let editor = headerView.searchField.currentEditor() as? NSTextView {
        editor.keyDown(with: event)
      } else if characters.rangeOfCharacter(from: .controlCharacters) == nil {
        headerView.searchField.stringValue.append(characters)
        self.applyFilter(headerView.searchField.stringValue)
      }
      return nil
    }
  }

  private func focusSearchField() {
    guard let field = headerView?.searchField, let window = field.window else { return }
    window.makeFirstResponder(field)
    if let editor = field.currentEditor() as? NSTextView {
      editor.setSelectedRange(NSRange(location: editor.string.count, length: 0))
    }
    if selectedItem == nil { selectFirstVisibleItem() }
  }

  private func applyFilter(_ rawQuery: String) {
    let visibleIDs = Set(
      RadiusNativeTabSearchPresentation.visibleOpenTabIDs(
        entries: request.tabs,
        query: rawQuery
      )
    )
    for pair in tabItems {
      pair.item.isHidden = !visibleIDs.contains(pair.entry.tabId)
    }
    let hasQuery = !rawQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    sectionHeaderItem?.isHidden = visibleIDs.isEmpty
    showAllOpenTabsItem?.isHidden = hasQuery || request.tabs.count <= RadiusNativeTabSearchPresentation.visibleOpenTabLimit
    emptyStateItem?.isHidden = !hasQuery || !visibleIDs.isEmpty
    selectFirstVisibleItem()
  }

  private func selectFirstVisibleItem() {
    select(navigableItems.first(where: { !$0.isHidden && $0.isEnabled }))
  }

  private func moveSelection(delta: Int) {
    let visible = navigableItems.filter { !$0.isHidden && $0.isEnabled }
    guard !visible.isEmpty else {
      select(nil)
      return
    }
    let currentIndex = selectedItem.flatMap { current in
      visible.firstIndex(where: { $0 === current })
    }
    let nextIndex: Int
    if let currentIndex {
      nextIndex = (currentIndex + delta + visible.count) % visible.count
    } else {
      nextIndex = delta < 0 ? visible.count - 1 : 0
    }
    select(visible[nextIndex])
  }

  private func select(_ item: NSMenuItem?) {
    let validItem = item.flatMap { candidate in
      candidate.isHidden || !candidate.isEnabled || !navigableItems.contains(where: { $0 === candidate })
        ? nil : candidate
    }
    selectedItem = validItem
    for (identifier, row) in rowViews {
      row.setHighlighted(validItem.map(ObjectIdentifier.init) == identifier)
    }
    let payload = validItem?.representedObject as? RadiusNativeTabSearchPayload
    publishPreview(payload?.previewTabId)
  }

  private func activateSelectedItem() {
    guard let selectedItem else { return }
    activateItem(selectedItem)
  }

  private func publishPreview(_ tabId: Int?) {
    if previewInitialized && previewTabId == tabId { return }
    previewInitialized = true
    previewTabId = tabId
    onPreview(.init(tabId: tabId))
  }

  private func finish(with response: RadiusNativeTabSearchResponse) {
    guard !resolved else { return }
    resolved = true
    if let keyMonitor {
      NSEvent.removeMonitor(keyMonitor)
      self.keyMonitor = nil
    }
    publishPreview(nil)
    onResolve(response)
    menu = nil
    headerView = nil
    tabItems.removeAll()
    navigableItems.removeAll()
    rowViews.removeAll()
  }
}

private func tabSearchImage(from dataURI: String?) -> NSImage? {
  guard let dataURI,
    dataURI.utf8.count <= 1_500_000,
    dataURI.lowercased().hasPrefix("data:"),
    let comma = dataURI.firstIndex(of: ",")
  else { return nil }
  let metadata = dataURI[..<comma].lowercased()
  let payload = String(dataURI[dataURI.index(after: comma)...])
  let data = metadata.contains(";base64")
    ? Data(base64Encoded: payload, options: .ignoreUnknownCharacters)
    : payload.removingPercentEncoding?.data(using: .utf8)
  guard let data, data.count <= 1_000_000, let image = NSImage(data: data) else { return nil }
  image.size = CGSize(width: 16, height: 16)
  return image
}

private func symbolImage(_ name: String) -> NSImage? {
  let image = NSImage(systemSymbolName: name, accessibilityDescription: nil)
  image?.size = CGSize(width: 16, height: 16)
  image?.isTemplate = true
  return image
}
