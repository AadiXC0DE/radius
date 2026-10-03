import AppKit
import Foundation

enum RadiusNativeBookmarkPopoverAction: String, Codable, Sendable {
  case done
  case remove
  case dismiss
  case cancel
}

struct RadiusNativeBookmarkPopoverFolder: Decodable, Equatable, Sendable {
  let id: String
  let title: String

  private enum CodingKeys: String, CodingKey {
    case id
    case title
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    id = String((try values.decodeIfPresent(String.self, forKey: .id) ?? "").prefix(256))
    title = String((try values.decodeIfPresent(String.self, forKey: .title) ?? "").prefix(1_000))
  }
}

struct RadiusNativeBookmarkPopoverRequest: Decodable, Equatable, Sendable {
  let sourceTabId: Int?
  let sourceCellId: String?
  let title: String
  let name: String
  let folders: [RadiusNativeBookmarkPopoverFolder]
  let currentFolderId: String

  private enum CodingKeys: String, CodingKey {
    case sourceTabId
    case sourceCellId
    case title
    case name
    case folders
    case currentFolderId
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    let decodedSourceTabId = try values.decodeIfPresent(Int.self, forKey: .sourceTabId)
    sourceTabId = decodedSourceTabId.map { $0 > 0 ? $0 : nil } ?? nil
    sourceCellId = String(
      (try values.decodeIfPresent(String.self, forKey: .sourceCellId) ?? "").prefix(256)
    ).nonEmpty
    title = String(
      (try values.decodeIfPresent(String.self, forKey: .title) ?? "Edit bookmark")
        .prefix(160)
    )
    name = String((try values.decodeIfPresent(String.self, forKey: .name) ?? "").prefix(4_000))
    currentFolderId = String(
      (try values.decodeIfPresent(String.self, forKey: .currentFolderId) ?? "").prefix(256)
    )

    let rawFolders = try values.decodeIfPresent(
      [RadiusNativeBookmarkPopoverFolder].self,
      forKey: .folders
    ) ?? []
    var seen = Set<String>()
    folders = rawFolders.prefix(1_000).filter { folder in
      !folder.id.isEmpty && seen.insert(folder.id).inserted
    }
  }
}

struct RadiusNativeBookmarkPopoverResponse: Codable, Equatable, Sendable {
  let action: RadiusNativeBookmarkPopoverAction
  let name: String
  let folderId: String?
  let newFolderName: String?

  static let canceled = RadiusNativeBookmarkPopoverResponse(
    action: .cancel,
    name: "",
    folderId: nil,
    newFolderName: nil
  )
}

enum RadiusNativeBookmarkPopoverPresentation {
  static let width: CGFloat = 320
  static let sidePadding: CGFloat = 18
  static let topPadding: CGFloat = 16
  static let bottomPadding: CGFloat = 18
  static let headerHeight: CGFloat = 22
  static let fieldHeight: CGFloat = 30
  static let footerHeight: CGFloat = 32
  static let labelColumnWidth: CGFloat = 60
  static let labelFieldGap: CGFloat = 12
  static let formRowGap: CGFloat = 16
  static let headerToFormGap: CGFloat = 20
  static let formToFooterGap: CGFloat = 22

  static var height: CGFloat {
    topPadding + headerHeight + headerToFormGap + fieldHeight + formRowGap +
      fieldHeight + formToFooterGap + footerHeight + bottomPadding
  }

  static func folderLabel(
    selectedFolderId: String,
    folders: [RadiusNativeBookmarkPopoverFolder]
  ) -> String {
    folders.first(where: { $0.id == selectedFolderId })?.title
      .trimmingCharacters(in: .whitespacesAndNewlines)
      .nonEmpty ?? "Bookmarks Bar"
  }

  static func doneResponse(
    name: String,
    selectedFolderId: String,
    creatingNewFolder: Bool,
    newFolderName: String
  ) -> RadiusNativeBookmarkPopoverResponse {
    let trimmedFolderName = newFolderName.trimmingCharacters(in: .whitespacesAndNewlines)
    if creatingNewFolder && !trimmedFolderName.isEmpty {
      return .init(
        action: .done,
        name: name,
        folderId: nil,
        newFolderName: trimmedFolderName
      )
    }
    return .init(
      action: .done,
      name: name,
      folderId: selectedFolderId,
      newFolderName: nil
    )
  }

  static func dismissResponse(
    name: String,
    selectedFolderId: String
  ) -> RadiusNativeBookmarkPopoverResponse {
    .init(
      action: .dismiss,
      name: name,
      folderId: selectedFolderId,
      newFolderName: nil
    )
  }
}

private extension String {
  var nonEmpty: String? { isEmpty ? nil : self }
}

@MainActor
private final class RadiusNativeBookmarkPopoverContentView: NSView {
  override var isFlipped: Bool { true }
}

@MainActor
private final class RadiusNativeBookmarkPopoverViewController: NSViewController {
  var onDone: (() -> Void)?
  var onRemove: (() -> Void)?
  var onCancel: (() -> Void)?

  private(set) var selectedFolderId: String
  private(set) var creatingNewFolder = false
  private let request: RadiusNativeBookmarkPopoverRequest
  private let nameField = RadiusNativeTextField(frame: .zero)
  private let folderButton = NSButton(frame: .zero)
  private let newFolderField = RadiusNativeTextField(frame: .zero)
  private let newFolderCancelButton = NSButton(frame: .zero)

  init(request: RadiusNativeBookmarkPopoverRequest) {
    self.request = request
    selectedFolderId = request.currentFolderId
    super.init(nibName: nil, bundle: nil)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func loadView() {
    let content = RadiusNativeBookmarkPopoverContentView(
      frame: CGRect(
        x: 0,
        y: 0,
        width: RadiusNativeBookmarkPopoverPresentation.width,
        height: RadiusNativeBookmarkPopoverPresentation.height
      )
    )
    content.wantsLayer = true
    content.layer?.backgroundColor = NSColor(calibratedWhite: 243.0 / 255.0, alpha: 1).cgColor
    content.setAccessibilityElement(true)
    content.setAccessibilityRole(.group)
    content.setAccessibilityLabel("Bookmark editor")
    content.setAccessibilityIdentifier("radius.bookmark-popover.swift")
    view = content
  }

  override func viewDidLoad() {
    super.viewDidLoad()

    let metrics = RadiusNativeBookmarkPopoverPresentation.self
    let fieldX = metrics.sidePadding + metrics.labelColumnWidth + metrics.labelFieldGap
    let fieldWidth = metrics.width - fieldX - metrics.sidePadding
    var y = metrics.topPadding

    let titleLabel = RadiusNativeTextField(labelWithString: request.title)
    titleLabel.font = .systemFont(ofSize: 15, weight: .semibold)
    titleLabel.textColor = .labelColor
    titleLabel.lineBreakMode = .byTruncatingTail
    titleLabel.setAccessibilityIdentifier("radius.bookmark-popover.swift.title")
    titleLabel.frame = CGRect(
      x: metrics.sidePadding,
      y: y,
      width: metrics.width - metrics.sidePadding * 2 - 22,
      height: metrics.headerHeight
    )
    view.addSubview(titleLabel)

    let globe = NSImageView(frame: CGRect(
      x: metrics.width - metrics.sidePadding - 14,
      y: y + 4,
      width: 14,
      height: 14
    ))
    globe.image = NSImage(systemSymbolName: "globe", accessibilityDescription: nil)
    globe.imageScaling = .scaleProportionallyDown
    globe.contentTintColor = NSColor.labelColor.withAlphaComponent(0.55)
    view.addSubview(globe)

    y += metrics.headerHeight + metrics.headerToFormGap
    addCaption("Name", y: y)
    configureTextField(
      nameField,
      value: request.name,
      placeholder: nil,
      identifier: "radius.bookmark-popover.name",
      label: "Bookmark name"
    )
    nameField.frame = CGRect(x: fieldX, y: y, width: fieldWidth, height: metrics.fieldHeight)
    view.addSubview(nameField)

    y += metrics.fieldHeight + metrics.formRowGap
    addCaption("Folder", y: y)
    configureFolderButton()
    folderButton.frame = CGRect(x: fieldX, y: y, width: fieldWidth, height: metrics.fieldHeight)
    view.addSubview(folderButton)

    configureTextField(
      newFolderField,
      value: "",
      placeholder: "New folder name…",
      identifier: "radius.bookmark-popover.new-folder",
      label: "New bookmark folder name"
    )
    newFolderField.frame = CGRect(
      x: fieldX,
      y: y,
      width: fieldWidth - 28,
      height: metrics.fieldHeight
    )
    newFolderField.isHidden = true
    view.addSubview(newFolderField)

    newFolderCancelButton.isBordered = false
    newFolderCancelButton.image = NSImage(
      systemSymbolName: "xmark",
      accessibilityDescription: "Cancel new folder"
    )
    newFolderCancelButton.imagePosition = .imageOnly
    newFolderCancelButton.contentTintColor = NSColor.labelColor.withAlphaComponent(0.55)
    newFolderCancelButton.target = self
    newFolderCancelButton.action = #selector(cancelNewFolder)
    newFolderCancelButton.setAccessibilityLabel("Cancel new folder")
    newFolderCancelButton.frame = CGRect(
      x: metrics.width - metrics.sidePadding - 22,
      y: y + 4,
      width: 22,
      height: 22
    )
    newFolderCancelButton.isHidden = true
    view.addSubview(newFolderCancelButton)

    y += metrics.fieldHeight + metrics.formToFooterGap
    let removeButton = makeFooterButton(
      title: "Remove",
      accessibilityIdentifier: "radius.bookmark-popover.remove",
      accessibilityLabel: "Remove bookmark",
      primary: false,
      action: #selector(removeBookmark)
    )
    removeButton.frame = CGRect(x: metrics.sidePadding, y: y, width: 92, height: metrics.footerHeight)
    view.addSubview(removeButton)

    let doneButton = makeFooterButton(
      title: "Done  ↩",
      accessibilityIdentifier: "radius.bookmark-popover.done",
      accessibilityLabel: "Save bookmark",
      primary: true,
      action: #selector(done)
    )
    doneButton.frame = CGRect(
      x: metrics.width - metrics.sidePadding - 98,
      y: y,
      width: 98,
      height: metrics.footerHeight
    )
    view.addSubview(doneButton)
  }

  override func viewDidAppear() {
    super.viewDidAppear()
    view.window?.makeFirstResponder(nameField)
    nameField.selectText(nil)
  }

  var currentName: String { nameField.stringValue }
  var currentNewFolderName: String { newFolderField.stringValue }

  @objc private func showFolderMenu() {
    let menu = NSMenu(title: "Bookmark folder")
    menu.autoenablesItems = false
    for folder in request.folders {
      let item = NSMenuItem(
        title: folder.title.nonEmpty ?? "Untitled",
        action: #selector(selectFolder(_:)),
        keyEquivalent: ""
      )
      item.target = self
      item.representedObject = folder.id
      item.image = NSImage(systemSymbolName: "folder", accessibilityDescription: nil)
      item.state = !creatingNewFolder && folder.id == selectedFolderId ? .on : .off
      menu.addItem(item)
    }
    if !request.folders.isEmpty { menu.addItem(.separator()) }
    let newFolderItem = NSMenuItem(
      title: "New Folder…",
      action: #selector(beginNewFolder),
      keyEquivalent: ""
    )
    newFolderItem.target = self
    newFolderItem.image = NSImage(
      systemSymbolName: "folder.badge.plus",
      accessibilityDescription: nil
    )
    menu.addItem(newFolderItem)
    menu.popUp(positioning: nil, at: CGPoint(x: 0, y: folderButton.bounds.maxY), in: folderButton)
  }

  @objc private func selectFolder(_ sender: NSMenuItem) {
    guard let folderId = sender.representedObject as? String else { return }
    selectedFolderId = folderId
    creatingNewFolder = false
    leaveNewFolderMode()
    refreshFolderTitle()
  }

  @objc private func beginNewFolder() {
    creatingNewFolder = true
    folderButton.isHidden = true
    newFolderField.isHidden = false
    newFolderCancelButton.isHidden = false
    newFolderField.stringValue = ""
    view.window?.makeFirstResponder(newFolderField)
  }

  @objc private func cancelNewFolder() {
    creatingNewFolder = false
    leaveNewFolderMode()
    refreshFolderTitle()
    view.window?.makeFirstResponder(nameField)
  }

  @objc private func done() { onDone?() }
  @objc private func removeBookmark() { onRemove?() }
  @objc private func cancel() { onCancel?() }

  private func leaveNewFolderMode() {
    folderButton.isHidden = false
    newFolderField.isHidden = true
    newFolderCancelButton.isHidden = true
  }

  private func addCaption(_ title: String, y: CGFloat) {
    let label = RadiusNativeTextField(labelWithString: title)
    label.font = .systemFont(ofSize: 13, weight: .semibold)
    label.textColor = NSColor.labelColor.withAlphaComponent(0.55)
    label.frame = CGRect(
      x: RadiusNativeBookmarkPopoverPresentation.sidePadding,
      y: y + 6,
      width: RadiusNativeBookmarkPopoverPresentation.labelColumnWidth,
      height: 18
    )
    view.addSubview(label)
  }

  private func configureTextField(
    _ field: NSTextField,
    value: String,
    placeholder: String?,
    identifier: String,
    label: String
  ) {
    field.stringValue = value
    field.placeholderString = placeholder
    field.font = .systemFont(ofSize: 13)
    field.isBezeled = false
    field.drawsBackground = false
    field.focusRingType = .none
    field.wantsLayer = true
    field.layer?.backgroundColor = NSColor.labelColor.withAlphaComponent(0.05).cgColor
    field.layer?.borderColor = NSColor.controlAccentColor.withAlphaComponent(0.55).cgColor
    field.layer?.borderWidth = 1
    field.layer?.cornerRadius = 8
    field.setAccessibilityIdentifier(identifier)
    field.setAccessibilityLabel(label)
  }

  private func configureFolderButton() {
    folderButton.isBordered = false
    folderButton.alignment = .left
    folderButton.font = .systemFont(ofSize: 13)
    folderButton.image = NSImage(systemSymbolName: "chevron.down", accessibilityDescription: nil)
    folderButton.imagePosition = .imageTrailing
    folderButton.wantsLayer = true
    folderButton.layer?.backgroundColor = NSColor.labelColor.withAlphaComponent(0.05).cgColor
    folderButton.layer?.borderColor = NSColor.labelColor.withAlphaComponent(0.12).cgColor
    folderButton.layer?.borderWidth = 1
    folderButton.layer?.cornerRadius = 8
    folderButton.target = self
    folderButton.action = #selector(showFolderMenu)
    folderButton.setAccessibilityIdentifier("radius.bookmark-popover.folder")
    folderButton.setAccessibilityLabel("Bookmark folder")
    refreshFolderTitle()
  }

  private func refreshFolderTitle() {
    folderButton.title = "  " + RadiusNativeBookmarkPopoverPresentation.folderLabel(
      selectedFolderId: selectedFolderId,
      folders: request.folders
    )
  }

  private func makeFooterButton(
    title: String,
    accessibilityIdentifier: String,
    accessibilityLabel: String,
    primary: Bool,
    action: Selector
  ) -> NSButton {
    let button = NSButton(title: title, target: self, action: action)
    button.isBordered = false
    button.font = .systemFont(ofSize: 13, weight: .semibold)
    button.wantsLayer = true
    button.layer?.cornerRadius = 9
    button.layer?.backgroundColor = (
      primary ? NSColor.labelColor : NSColor.labelColor.withAlphaComponent(0.08)
    ).cgColor
    button.contentTintColor = primary ? .textBackgroundColor : .labelColor
    button.setAccessibilityIdentifier(accessibilityIdentifier)
    button.setAccessibilityLabel(accessibilityLabel)
    return button
  }
}

@MainActor
final class RadiusNativeBookmarkPopoverSession: NSObject, NSPopoverDelegate {
  let promptId: String

  private weak var sourceView: NSView?
  private let request: RadiusNativeBookmarkPopoverRequest
  private let onResolve: (RadiusNativeBookmarkPopoverResponse) -> Void
  private var popover: NSPopover?
  private var controller: RadiusNativeBookmarkPopoverViewController?
  private var keyMonitor: Any?
  private var resolved = false

  init(
    promptId: String,
    request: RadiusNativeBookmarkPopoverRequest,
    sourceView: NSView,
    onResolve: @escaping (RadiusNativeBookmarkPopoverResponse) -> Void
  ) {
    self.promptId = promptId
    self.request = request
    self.sourceView = sourceView
    self.onResolve = onResolve
  }

  deinit {
    if let keyMonitor { NSEvent.removeMonitor(keyMonitor) }
  }

  func present() {
    guard !resolved, let sourceView, sourceView.window != nil else {
      finish(with: .canceled, close: false)
      return
    }

    let controller = RadiusNativeBookmarkPopoverViewController(request: request)
    controller.onDone = { [weak self] in self?.finishDone() }
    controller.onRemove = { [weak self] in
      self?.finish(with: .init(action: .remove, name: "", folderId: nil, newFolderName: nil))
    }
    controller.onCancel = { [weak self] in self?.finish(with: .canceled) }
    self.controller = controller

    let popover = NSPopover()
    popover.contentViewController = controller
    popover.behavior = .transient
    popover.animates = true
    popover.appearance = NSAppearance(named: .aqua)
    popover.delegate = self
    self.popover = popover

    keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
      guard let self, self.popover?.isShown == true else { return event }
      if event.keyCode == 53 {
        self.finish(with: .canceled)
        return nil
      }
      if event.keyCode == 36 || event.keyCode == 76 {
        self.finishDone()
        return nil
      }
      return event
    }

    popover.show(relativeTo: sourceView.bounds, of: sourceView,
      preferredEdge: RadiusNativePopoverPlacement.pageEdge(anchorIsFlipped: sourceView.isFlipped))
  }

  @discardableResult
  func dismiss() -> Bool {
    guard !resolved else { return false }
    finish(with: .canceled)
    return true
  }

  func popoverDidClose(_ notification: Notification) {
    guard !resolved else { return }
    let response = RadiusNativeBookmarkPopoverPresentation.dismissResponse(
      name: controller?.currentName ?? request.name,
      selectedFolderId: controller?.selectedFolderId ?? request.currentFolderId
    )
    finish(with: response, close: false)
  }

  private func finishDone() {
    let response = RadiusNativeBookmarkPopoverPresentation.doneResponse(
      name: controller?.currentName ?? request.name,
      selectedFolderId: controller?.selectedFolderId ?? request.currentFolderId,
      creatingNewFolder: controller?.creatingNewFolder ?? false,
      newFolderName: controller?.currentNewFolderName ?? ""
    )
    finish(with: response)
  }

  private func finish(
    with response: RadiusNativeBookmarkPopoverResponse,
    close: Bool = true
  ) {
    guard !resolved else { return }
    resolved = true
    if let keyMonitor {
      NSEvent.removeMonitor(keyMonitor)
      self.keyMonitor = nil
    }
    if close { popover?.close() }
    onResolve(response)
    popover = nil
    controller = nil
  }
}
