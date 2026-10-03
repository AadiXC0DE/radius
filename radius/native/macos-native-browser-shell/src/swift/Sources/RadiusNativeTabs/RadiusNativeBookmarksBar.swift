import AppKit

private let radiusBookmarkBarMaximumFaviconBytes = 192 * 1024

private func radiusBookmarkBarImage(from dataURI: String?) -> NSImage? {
  guard let dataURI,
    dataURI.utf8.count <= radiusBookmarkBarMaximumFaviconBytes,
    dataURI.lowercased().hasPrefix("data:image/"),
    let comma = dataURI.firstIndex(of: ",")
  else { return nil }
  let metadata = dataURI[..<comma].lowercased()
  let payload = String(dataURI[dataURI.index(after: comma)...])
  let data = metadata.contains(";base64")
    ? Data(base64Encoded: payload, options: .ignoreUnknownCharacters)
    : payload.removingPercentEncoding?.data(using: .utf8)
  guard let data, data.count <= radiusBookmarkBarMaximumFaviconBytes else { return nil }
  return NSImage(data: data)
}

public struct RadiusNativeBookmarksBarLayout: Equatable, Sendable {
  public let visibleCount: Int
  public let itemFrames: [CGRect]
  public let overflowFrame: CGRect?
}

public enum RadiusNativeBookmarksBarLayoutEngine {
  public static let horizontalInset: CGFloat = 12
  public static let verticalInset: CGFloat = 5
  public static let trackHeight: CGFloat = 25
  public static let itemHeight: CGFloat = 24
  public static let itemGap: CGFloat = 6
  public static let maximumItemWidth: CGFloat = 180
  public static let overflowButtonWidth: CGFloat = 26
  public static let overflowReservationWidth: CGFloat = 34

  public static func layout(
    bounds: CGRect,
    itemWidths: [CGFloat]
  ) -> RadiusNativeBookmarksBarLayout {
    let availableWidth = max(0, bounds.width - (horizontalInset * 2))
    let widths = itemWidths.map { min(maximumItemWidth, max(0, $0)) }
    var visibleCount = widths.count
    var usedWidth: CGFloat = 0
    for index in widths.indices {
      let gap = index == 0 ? 0 : itemGap
      let remaining = widths.count - index - 1
      let reserve = remaining > 0 ? overflowReservationWidth : 0
      if usedWidth + gap + widths[index] + reserve > availableWidth {
        visibleCount = index
        break
      }
      usedWidth += gap + widths[index]
    }

    var itemFrames: [CGRect] = []
    var x = horizontalInset
    let y = verticalInset + max(0, (trackHeight - itemHeight) / 2)
    for index in 0..<visibleCount {
      if index > 0 { x += itemGap }
      itemFrames.append(CGRect(x: x, y: y, width: widths[index], height: itemHeight))
      x += widths[index]
    }
    let overflowFrame = visibleCount < widths.count
      ? CGRect(
        x: min(
          bounds.maxX - horizontalInset - overflowButtonWidth,
          x + (visibleCount > 0 ? itemGap : 0)
        ),
        y: y,
        width: overflowButtonWidth,
        height: itemHeight
      )
      : nil
    return RadiusNativeBookmarksBarLayout(
      visibleCount: visibleCount,
      itemFrames: itemFrames,
      overflowFrame: overflowFrame
    )
  }
}

private final class RadiusNativeBookmarkMenuPayload: NSObject {
  let bookmarkId: String?
  let command: RadiusNativeBookmarkBarCommand?

  init(bookmarkId: String?, command: RadiusNativeBookmarkBarCommand? = nil) {
    self.bookmarkId = bookmarkId
    self.command = command
  }
}

@MainActor
private final class RadiusNativeBookmarkBarItemView: NSControl, NSTextFieldDelegate {
  var onActivate: (() -> Void)?
  var onContextMenu: ((NSEvent) -> Void)?
  var onRenameCommit: ((String) -> Void)?
  var onRenameCancel: (() -> Void)?

  private let iconView = NSImageView(frame: .zero)
  private let titleLabel = RadiusNativeTextField(labelWithString: "")
  private let chevronView = NSImageView(frame: .zero)
  private let renameField = RadiusNativeTextField(frame: .zero)
  private var model = RadiusNativeBookmarkBarItem(
    type: .bookmark,
    id: "",
    title: ""
  )
  private var dark = false
  private var hovered = false
  private var editing = false
  private var cancellingEdit = false
  private var trackingAreaRef: NSTrackingArea?

  override var isFlipped: Bool { true }
  override var mouseDownCanMoveWindow: Bool { false }

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    wantsLayer = true
    layer?.cornerRadius = 5

    iconView.imageScaling = .scaleProportionallyDown
    iconView.setAccessibilityHidden(true)
    addSubview(iconView)

    titleLabel.font = .systemFont(ofSize: 13, weight: .regular)
    titleLabel.lineBreakMode = .byTruncatingTail
    titleLabel.maximumNumberOfLines = 1
    titleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    titleLabel.setAccessibilityHidden(true)
    addSubview(titleLabel)

    chevronView.image = NSImage(
      systemSymbolName: "chevron.down",
      accessibilityDescription: nil
    )?.withSymbolConfiguration(.init(pointSize: 9, weight: .regular))
    chevronView.image?.isTemplate = true
    chevronView.imageScaling = .scaleProportionallyDown
    chevronView.setAccessibilityHidden(true)
    addSubview(chevronView)

    renameField.font = .systemFont(ofSize: 13, weight: .regular)
    renameField.isBordered = false
    renameField.drawsBackground = false
    renameField.focusRingType = .none
    renameField.lineBreakMode = .byTruncatingTail
    renameField.delegate = self
    renameField.isHidden = true
    renameField.setAccessibilityLabel("Bookmark name")
    addSubview(renameField)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layout() {
    super.layout()
    let iconX: CGFloat = 10
    iconView.frame = CGRect(
      x: iconX,
      y: max(0, (bounds.height - 16) / 2),
      width: 16,
      height: 16
    )
    let chevronWidth: CGFloat = model.type == .folder ? 12 : 0
    let chevronGap: CGFloat = model.type == .folder ? 4 : 0
    let titleX = iconView.frame.maxX + 6
    let titleWidth = max(0, bounds.width - titleX - 10 - chevronWidth - chevronGap)
    let textFrame = CGRect(x: titleX, y: 3, width: titleWidth, height: 18)
    titleLabel.frame = textFrame
    renameField.frame = textFrame
    chevronView.frame = CGRect(
      x: bounds.maxX - 10 - chevronWidth,
      y: max(0, (bounds.height - 12) / 2),
      width: chevronWidth,
      height: 12
    )
  }

  override func updateTrackingAreas() {
    super.updateTrackingAreas()
    if let trackingAreaRef { removeTrackingArea(trackingAreaRef) }
    let area = NSTrackingArea(
      rect: bounds,
      options: [.mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect],
      owner: self,
      userInfo: nil
    )
    addTrackingArea(area)
    trackingAreaRef = area
  }

  override func mouseEntered(with event: NSEvent) {
    hovered = true
    updateAppearance()
  }

  override func mouseExited(with event: NSEvent) {
    hovered = false
    updateAppearance()
  }

  override func mouseDown(with event: NSEvent) {
    guard isEnabled, !editing else { return }
    onActivate?()
  }

  override func rightMouseDown(with event: NSEvent) {
    guard isEnabled, !editing else { return }
    onContextMenu?(event)
  }

  func update(
    item: RadiusNativeBookmarkBarItem,
    dark: Bool,
    commandsEnabled: Bool,
    accessibilityScope: String?
  ) {
    model = item
    self.dark = dark
    isEnabled = commandsEnabled
    titleLabel.stringValue = item.title
    toolTip = item.type == .bookmark ? item.url : item.title
    chevronView.isHidden = item.type != .folder
    if item.type == .bookmark, let image = radiusBookmarkBarImage(from: item.faviconUrl) {
      image.size = NSSize(width: 16, height: 16)
      image.isTemplate = false
      iconView.image = image
      iconView.contentTintColor = nil
    } else {
      iconView.image = NSImage(
        systemSymbolName: item.type == .folder ? "folder" : "globe",
        accessibilityDescription: nil
      )?.withSymbolConfiguration(.init(pointSize: 13, weight: .regular))
      iconView.image?.isTemplate = true
      iconView.contentTintColor = NSColor.secondaryLabelColor
    }
    setAccessibilityRole(.button)
    setAccessibilityLabel(item.title)
    setAccessibilityHelp(item.type == .bookmark ? item.url : "Bookmark folder")
    let identifier = "radius.bookmarks-bar.item.\(item.id)"
    setAccessibilityIdentifier(
      accessibilityScope.map { "\(identifier).\($0)" } ?? identifier
    )
    let renameIdentifier = "radius.bookmarks-bar.rename.\(item.id)"
    renameField.setAccessibilityIdentifier(
      accessibilityScope.map { "\(renameIdentifier).\($0)" } ?? renameIdentifier
    )
    if editing && renameField.stringValue != item.title {
      renameField.stringValue = item.title
    }
    updateAppearance()
    needsLayout = true
  }

  func beginRename() {
    guard isEnabled, !editing else { return }
    editing = true
    cancellingEdit = false
    renameField.stringValue = model.title
    renameField.isHidden = false
    titleLabel.isHidden = true
    layer?.backgroundColor = NSColor.labelColor.withAlphaComponent(dark ? 0.12 : 0.08).cgColor
    window?.makeFirstResponder(renameField)
    renameField.currentEditor()?.selectAll(nil)
  }

  func cancelRenameIfNeeded() {
    guard editing else { return }
    finishRename(commit: false)
  }

  func controlTextDidEndEditing(_ notification: Notification) {
    guard editing else { return }
    finishRename(commit: !cancellingEdit)
  }

  func control(
    _ control: NSControl,
    textView: NSTextView,
    doCommandBy commandSelector: Selector
  ) -> Bool {
    if commandSelector == #selector(NSResponder.cancelOperation(_:)) {
      cancellingEdit = true
      finishRename(commit: false)
      return true
    }
    if commandSelector == #selector(NSResponder.insertNewline(_:)) {
      finishRename(commit: true)
      return true
    }
    return false
  }

  private func finishRename(commit: Bool) {
    guard editing else { return }
    let value = renameField.stringValue
    editing = false
    renameField.isHidden = true
    titleLabel.isHidden = false
    window?.makeFirstResponder(nil)
    updateAppearance()
    if commit {
      onRenameCommit?(value)
    } else {
      onRenameCancel?()
    }
    cancellingEdit = false
  }

  private func updateAppearance() {
    alphaValue = isEnabled ? 1 : 0.58
    titleLabel.textColor = NSColor.labelColor.withAlphaComponent(dark ? 0.90 : 0.86)
    renameField.textColor = titleLabel.textColor
    chevronView.contentTintColor = NSColor.secondaryLabelColor
    if !editing {
      layer?.backgroundColor = hovered && isEnabled
        ? NSColor.labelColor.withAlphaComponent(dark ? 0.12 : 0.08).cgColor
        : NSColor.clear.cgColor
    }
  }
}

@MainActor
final class RadiusNativeBookmarksBarView: RadiusNativeInteractiveView {
  var onOpenItem: ((String) -> Void)?
  var onCommand: ((String?, RadiusNativeBookmarkBarCommand, String?) -> Void)?

  private let overflowButton = NSButton(frame: .zero)
  private var items: [RadiusNativeBookmarkBarItem] = []
  private var itemViews: [String: RadiusNativeBookmarkBarItemView] = [:]
  private var orderedItemIds: [String] = []
  private var overflowItems: [RadiusNativeBookmarkBarItem] = []
  private var visibility: RadiusNativeBookmarkBarVisibility = .newtab
  private var dark = false
  private var commandsEnabled = true
  private var accessibilityScope: String?

  override var isFlipped: Bool { true }

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    wantsLayer = true

    overflowButton.isBordered = false
    overflowButton.title = ""
    overflowButton.imagePosition = .imageOnly
    overflowButton.imageScaling = .scaleProportionallyDown
    overflowButton.image = NSImage(
      systemSymbolName: "chevron.right.2",
      accessibilityDescription: "Show overflow bookmarks"
    )?.withSymbolConfiguration(.init(pointSize: 12, weight: .medium))
    overflowButton.image?.isTemplate = true
    overflowButton.focusRingType = .none
    overflowButton.target = self
    overflowButton.action = #selector(openOverflowMenu)
    overflowButton.toolTip = "Show overflow bookmarks"
    overflowButton.setAccessibilityLabel("Show overflow bookmarks")
    overflowButton.setAccessibilityIdentifier("radius.bookmarks-bar.overflow")
    addSubview(overflowButton)

    setAccessibilityRole(.group)
    setAccessibilityLabel("Bookmarks")
    setAccessibilityIdentifier("radius.bookmarks-bar")
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layout() {
    super.layout()
    let widths = items.map(preferredWidth)
    let geometry = RadiusNativeBookmarksBarLayoutEngine.layout(
      bounds: bounds,
      itemWidths: widths
    )
    let visibleIds = Set(items.prefix(geometry.visibleCount).map(\.id))
    for (index, item) in items.prefix(geometry.visibleCount).enumerated() {
      itemViews[item.id]?.frame = geometry.itemFrames[index]
      itemViews[item.id]?.isHidden = false
    }
    for id in orderedItemIds where !visibleIds.contains(id) {
      itemViews[id]?.isHidden = true
      itemViews[id]?.cancelRenameIfNeeded()
    }
    overflowItems = Array(items.dropFirst(geometry.visibleCount))
    overflowButton.frame = geometry.overflowFrame ?? .zero
    overflowButton.isHidden = geometry.overflowFrame == nil
  }

  override func rightMouseDown(with event: NSEvent) {
    guard commandsEnabled else { return }
    NSMenu.popUpContextMenu(makeBarContextMenu(), with: event, for: self)
  }

  func update(
    presentation: RadiusNativeBookmarkBarPresentation,
    dark: Bool,
    commandsEnabled: Bool,
    accessibilityScope: String?
  ) {
    self.items = presentation.items
    self.visibility = presentation.visibility
    self.dark = dark
    self.commandsEnabled = commandsEnabled
    self.accessibilityScope = accessibilityScope
    let nextIds = Set(items.map(\.id))
    for id in itemViews.keys where !nextIds.contains(id) {
      itemViews.removeValue(forKey: id)?.removeFromSuperview()
    }
    orderedItemIds = items.map(\.id)
    for item in items {
      let view = itemViews[item.id] ?? {
        let created = RadiusNativeBookmarkBarItemView(frame: .zero)
        created.onActivate = { [weak self, weak created] in
          guard let self, let created else { return }
          self.activate(itemId: item.id, sourceView: created)
        }
        created.onContextMenu = { [weak self, weak created] event in
          guard let self, let created else { return }
          self.openItemContextMenu(itemId: item.id, event: event, sourceView: created)
        }
        created.onRenameCommit = { [weak self] value in
          self?.onCommand?(item.id, .rename, value)
        }
        itemViews[item.id] = created
        addSubview(created, positioned: .below, relativeTo: overflowButton)
        return created
      }()
      view.update(
        item: item,
        dark: dark,
        commandsEnabled: commandsEnabled,
        accessibilityScope: accessibilityScope
      )
    }
    overflowButton.isEnabled = commandsEnabled
    overflowButton.contentTintColor = NSColor.secondaryLabelColor
    overflowButton.setAccessibilityIdentifier(
      accessibilityScope.map { "radius.bookmarks-bar.overflow.\($0)" }
        ?? "radius.bookmarks-bar.overflow"
    )
    layer?.backgroundColor = (dark
      ? NSColor(srgbRed: 0.102, green: 0.102, blue: 0.102, alpha: 1)
      : NSColor.white).cgColor
    setAccessibilityIdentifier(
      accessibilityScope.map { "radius.bookmarks-bar.\($0)" } ?? "radius.bookmarks-bar"
    )
    needsLayout = true
  }

  private func preferredWidth(_ item: RadiusNativeBookmarkBarItem) -> CGFloat {
    let titleWidth = (item.title as NSString).size(
      withAttributes: [.font: NSFont.systemFont(ofSize: 13, weight: .regular)]
    ).width.rounded(.up)
    let folderWidth: CGFloat = item.type == .folder ? 16 : 0
    return min(
      RadiusNativeBookmarksBarLayoutEngine.maximumItemWidth,
      20 + 16 + 6 + max(1, titleWidth) + folderWidth
    )
  }

  private func topLevelItem(id: String) -> RadiusNativeBookmarkBarItem? {
    items.first(where: { $0.id == id })
  }

  private func activate(itemId: String, sourceView: NSView) {
    guard commandsEnabled, let item = topLevelItem(id: itemId) else { return }
    if item.type == .bookmark {
      onOpenItem?(item.id)
    } else {
      showFolderMenu(items: item.children, sourceView: sourceView)
    }
  }

  private func openItemContextMenu(itemId: String, event: NSEvent, sourceView: NSView) {
    guard commandsEnabled, let item = topLevelItem(id: itemId) else { return }
    NSMenu.popUpContextMenu(makeItemContextMenu(item: item), with: event, for: sourceView)
  }

  private func makeItemContextMenu(item: RadiusNativeBookmarkBarItem) -> NSMenu {
    let menu = NSMenu()
    menu.addItem(commandMenuItem("Rename...", bookmarkId: item.id, command: .rename))
    if item.type == .bookmark {
      menu.addItem(commandMenuItem("Edit Address...", bookmarkId: item.id, command: .editAddress))
    }
    let moveTo = NSMenuItem(title: "Move To", action: nil, keyEquivalent: "")
    let moveMenu = NSMenu()
    moveMenu.addItem(commandMenuItem(
      "Other Bookmarks",
      bookmarkId: item.id,
      command: .moveToOtherBookmarks
    ))
    moveMenu.addItem(.separator())
    moveMenu.addItem(commandMenuItem("New Folder...", bookmarkId: item.id, command: .newFolder))
    moveTo.submenu = moveMenu
    menu.addItem(moveTo)
    menu.addItem(.separator())
    menu.addItem(commandMenuItem("Delete", bookmarkId: item.id, command: .delete))
    menu.addItem(.separator())
    menu.addItem(commandMenuItem("Manage Bookmarks...", command: .manageBookmarks))
    return menu
  }

  private func makeBarContextMenu() -> NSMenu {
    let menu = NSMenu()
    menu.addItem(commandMenuItem("New Folder...", command: .newFolder))
    menu.addItem(commandMenuItem("Manage Bookmarks...", command: .manageBookmarks))
    menu.addItem(.separator())
    let visibilityItem = NSMenuItem(title: "Show Bookmarks Bar", action: nil, keyEquivalent: "")
    let visibilityMenu = NSMenu()
    let choices: [(String, RadiusNativeBookmarkBarVisibility, RadiusNativeBookmarkBarCommand)] = [
      ("Always", .always, .setVisibilityAlways),
      ("On New Tab Only", .newtab, .setVisibilityNewtab),
      ("Never", .never, .setVisibilityNever),
    ]
    for (title, value, command) in choices {
      let item = commandMenuItem(title, command: command)
      item.state = value == visibility ? .on : .off
      visibilityMenu.addItem(item)
    }
    visibilityItem.submenu = visibilityMenu
    menu.addItem(visibilityItem)
    return menu
  }

  private func commandMenuItem(
    _ title: String,
    bookmarkId: String? = nil,
    command: RadiusNativeBookmarkBarCommand
  ) -> NSMenuItem {
    let item = NSMenuItem(
      title: title,
      action: #selector(performBookmarkCommand(_:)),
      keyEquivalent: ""
    )
    item.target = self
    item.representedObject = RadiusNativeBookmarkMenuPayload(
      bookmarkId: bookmarkId,
      command: command
    )
    return item
  }

  private func showFolderMenu(items: [RadiusNativeBookmarkBarItem], sourceView: NSView) {
    let menu = bookmarkMenu(items: items, includeManageBookmarks: true)
    menu.popUp(
      positioning: nil,
      at: NSPoint(x: 0, y: sourceView.bounds.maxY + 2),
      in: sourceView
    )
  }

  private func bookmarkMenu(
    items: [RadiusNativeBookmarkBarItem],
    includeManageBookmarks: Bool
  ) -> NSMenu {
    let menu = NSMenu()
    if items.isEmpty {
      let empty = NSMenuItem(title: "Empty", action: nil, keyEquivalent: "")
      empty.isEnabled = false
      menu.addItem(empty)
    } else {
      for item in items {
        if item.type == .folder {
          let folder = NSMenuItem(title: item.title, action: nil, keyEquivalent: "")
          folder.image = NSImage(
            systemSymbolName: "folder",
            accessibilityDescription: nil
          )?.withSymbolConfiguration(.init(pointSize: 12, weight: .regular))
          folder.submenu = bookmarkMenu(items: item.children, includeManageBookmarks: false)
          menu.addItem(folder)
        } else {
          let bookmark = NSMenuItem(
            title: item.title,
            action: #selector(openBookmarkMenuItem(_:)),
            keyEquivalent: ""
          )
          bookmark.target = self
          bookmark.representedObject = RadiusNativeBookmarkMenuPayload(bookmarkId: item.id)
          bookmark.toolTip = item.url
          bookmark.image = radiusBookmarkBarImage(from: item.faviconUrl) ?? NSImage(
            systemSymbolName: "globe",
            accessibilityDescription: nil
          )?.withSymbolConfiguration(.init(pointSize: 12, weight: .regular))
          bookmark.image?.size = NSSize(width: 16, height: 16)
          menu.addItem(bookmark)
        }
      }
    }
    if includeManageBookmarks {
      menu.addItem(.separator())
      menu.addItem(commandMenuItem("Manage Bookmarks...", command: .manageBookmarks))
    }
    return menu
  }

  @objc private func openOverflowMenu() {
    guard commandsEnabled, !overflowItems.isEmpty else { return }
    let menu = bookmarkMenu(items: overflowItems, includeManageBookmarks: true)
    menu.popUp(
      positioning: nil,
      at: NSPoint(x: 0, y: overflowButton.bounds.maxY + 2),
      in: overflowButton
    )
  }

  @objc private func openBookmarkMenuItem(_ sender: NSMenuItem) {
    guard let payload = sender.representedObject as? RadiusNativeBookmarkMenuPayload,
      let bookmarkId = payload.bookmarkId
    else { return }
    onOpenItem?(bookmarkId)
  }

  @objc private func performBookmarkCommand(_ sender: NSMenuItem) {
    guard let payload = sender.representedObject as? RadiusNativeBookmarkMenuPayload,
      let command = payload.command
    else { return }
    if command == .rename, let bookmarkId = payload.bookmarkId {
      itemViews[bookmarkId]?.beginRename()
      return
    }
    onCommand?(payload.bookmarkId, command, nil)
  }

  var debugVisibleItemIds: [String] {
    orderedItemIds.filter { itemViews[$0]?.isHidden == false }
  }

  var debugOverflowItemIds: [String] { overflowItems.map(\.id) }

  func debugPerformOpen(itemId: String) {
    guard topLevelItem(id: itemId)?.type == .bookmark else { return }
    onOpenItem?(itemId)
  }

  func debugPerformCommand(
    bookmarkId: String?,
    command: RadiusNativeBookmarkBarCommand,
    value: String? = nil
  ) {
    onCommand?(bookmarkId, command, value)
  }
}
