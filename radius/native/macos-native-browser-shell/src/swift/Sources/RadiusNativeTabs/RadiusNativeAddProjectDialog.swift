import AppKit
import Foundation

/// The card that opens from the sidebar's "add a project" button: a folder on
/// this Mac, or a folder on one of the person's other Macs. The other Macs are
/// the ones already added and the hosts named in their ssh config; a host is
/// added from its row, and what ssh needs a person for is shown as the line to
/// run in a terminal.
///
/// Everything it shows comes from the main process and is replaced whole on
/// each update. What the person is in the middle of (which Mac is picked, what
/// they have typed) is kept here across updates.

enum RadiusNativeAddProjectSource: String, Codable, Equatable, Sendable {
  case thisMac = "this-mac"
  case otherMac = "other-mac"
}

struct RadiusNativeAddProjectMachine: Decodable, Equatable, Sendable {
  enum State: String, Decodable, Equatable, Sendable {
    /// One of this Mac's machines: it can be picked for the project.
    case added
    /// A host from the ssh config that has not been added.
    case available
    /// Being added, or having Radius installed on it.
    case working
    /// ssh needs a person: `command` is the line to run in a terminal.
    case needsTerminal = "needs-terminal"
    /// Radius is missing there, or too old: the button installs it.
    case needsInstall = "needs-install"
    case failed
  }

  let id: String
  let name: String
  /// How it is reached, for reading: `user@host`.
  let detail: String
  let state: State
  let message: String
  let command: String
  /// The row's button; empty for none.
  let actionLabel: String
  /// The machine's name once it is added: what a project on it is filed under.
  let machine: String

  private enum CodingKeys: String, CodingKey {
    case id, name, detail, state, message, command, actionLabel, machine
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    func text(_ key: CodingKeys, _ limit: Int) throws -> String {
      String((try values.decodeIfPresent(String.self, forKey: key) ?? "").prefix(limit))
    }
    id = try text(.id, 1_000)
    name = try text(.name, 200)
    detail = try text(.detail, 400)
    state = (try? values.decode(State.self, forKey: .state)) ?? .failed
    message = try text(.message, 2_000)
    command = try text(.command, 2_000)
    actionLabel = try text(.actionLabel, 60)
    machine = try text(.machine, 200)
  }
}

struct RadiusNativeAddProjectDialogRequest: Decodable, Equatable, Sendable {
  let dark: Bool
  /// Which of the two is shown when the card opens. Later updates do not move the person.
  let source: RadiusNativeAddProjectSource
  let machines: [RadiusNativeAddProjectMachine]
  /// Said in place of the list when it is empty.
  let machinesNote: String
  /// Why the folder that was asked for cannot be used.
  let folderError: String
  /// The project is being made: the folder on the other Mac is being checked.
  let busy: Bool

  private enum CodingKeys: String, CodingKey {
    case dark, source, machines, machinesNote, folderError, busy
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    dark = try values.decodeIfPresent(Bool.self, forKey: .dark) ?? false
    source = (try? values.decode(RadiusNativeAddProjectSource.self, forKey: .source)) ?? .thisMac
    machines = Array(
      (try values.decodeIfPresent([RadiusNativeAddProjectMachine].self, forKey: .machines) ?? [])
        .filter { !$0.id.isEmpty }
        .prefix(200)
    )
    machinesNote = String(
      (try values.decodeIfPresent(String.self, forKey: .machinesNote) ?? "").prefix(400)
    )
    folderError = String(
      (try values.decodeIfPresent(String.self, forKey: .folderError) ?? "").prefix(2_000)
    )
    busy = try values.decodeIfPresent(Bool.self, forKey: .busy) ?? false
  }
}

enum RadiusNativeAddProjectDialogEvent: Equatable, Sendable, Encodable {
  /// Closed without choosing anything.
  case cancel
  /// A folder on this Mac: the folder picker comes next, and the card is gone.
  case chooseLocalFolder
  /// The button of a row in the list.
  case addMachine(id: String)
  /// A typed ssh destination.
  case addTarget(target: String)
  /// A folder on an added Mac; an empty folder is that Mac's home folder.
  case addRemoteProject(machine: String, folder: String)

  private enum CodingKeys: String, CodingKey {
    case action, id, target, machine, folder
  }

  func encode(to encoder: Encoder) throws {
    var values = encoder.container(keyedBy: CodingKeys.self)
    switch self {
    case .cancel:
      try values.encode("cancel", forKey: .action)
    case .chooseLocalFolder:
      try values.encode("choose-local-folder", forKey: .action)
    case let .addMachine(id):
      try values.encode("add-machine", forKey: .action)
      try values.encode(id, forKey: .id)
    case let .addTarget(target):
      try values.encode("add-target", forKey: .action)
      try values.encode(target, forKey: .target)
    case let .addRemoteProject(machine, folder):
      try values.encode("add-remote-project", forKey: .action)
      try values.encode(machine, forKey: .machine)
      try values.encode(folder, forKey: .folder)
    }
  }

  /// Whether the card closes itself on this, without waiting to be told.
  var closesDialog: Bool {
    switch self {
    case .cancel, .chooseLocalFolder: return true
    case .addMachine, .addTarget, .addRemoteProject: return false
    }
  }
}

/// The look shared with Radius's other dialogs (`native/dialog-style.h`).
enum RadiusNativeAddProjectDialogStyle {
  static let width: CGFloat = 480
  static let padding: CGFloat = 26
  static let topPadding: CGFloat = 30
  static let bottomPadding: CGFloat = 26
  static let cornerRadius: CGFloat = 13
  static let buttonHeight: CGFloat = 34
  static let fieldHeight: CGFloat = 32
  static let controlRadius: CGFloat = 10
  static let outerInset: CGFloat = 16
  static let listMaxHeight: CGFloat = 236
  /// What the list is cut down to before anything else gives way: two plain rows.
  static let listMinHeight: CGFloat = 84
  /// The tallest the note under the folder field gets; longer text is cut off there.
  static let noteMaxHeight: CGFloat = 72
  /// Everything on the other-Mac card but its list, with the note at its tallest.
  /// `layoutCard` is where this adds up; a test holds the two together.
  static let otherMacChromeHeight: CGFloat = 436
  /// The shortest window the card is shown in: there it still fits whole, list cut down and note at its tallest.
  static var minimumWindowHeight: CGFloat { otherMacChromeHeight + listMinHeight + outerInset * 2 }
  static let rowMinHeight: CGFloat = 42

  private static func rgb(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ alpha: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: r / 255, green: g / 255, blue: b / 255, alpha: alpha)
  }
  static func background(_ dark: Bool) -> NSColor { dark ? rgb(35, 36, 40) : rgb(252, 252, 253) }
  static func title(_ dark: Bool) -> NSColor { dark ? rgb(241, 243, 245) : rgb(31, 35, 40) }
  static func detail(_ dark: Bool) -> NSColor { title(dark).withAlphaComponent(0.72) }
  static func faint(_ dark: Bool) -> NSColor { title(dark).withAlphaComponent(0.52) }
  static func border(_ dark: Bool) -> NSColor { dark ? NSColor.white.withAlphaComponent(0.12) : rgb(31, 35, 40, 0.12) }
  static func input(_ dark: Bool) -> NSColor { dark ? rgb(48, 49, 53) : rgb(235, 240, 241) }
  static func secondary(_ dark: Bool) -> NSColor { dark ? NSColor.white.withAlphaComponent(0.08) : rgb(245, 245, 246) }
  static func secondaryHover(_ dark: Bool) -> NSColor { dark ? NSColor.white.withAlphaComponent(0.13) : rgb(236, 236, 238) }
  static func primary(_ dark: Bool) -> NSColor { dark ? rgb(241, 243, 245) : rgb(29, 29, 32) }
  static func primaryText(_ dark: Bool) -> NSColor { dark ? rgb(29, 29, 32) : .white }
  static func scrim(_ dark: Bool) -> NSColor { dark ? rgb(2, 6, 23, 0.42) : rgb(15, 23, 42, 0.36) }
  static func success(_ dark: Bool) -> NSColor { dark ? rgb(134, 214, 150) : rgb(31, 136, 61) }
  static func problem(_ dark: Bool) -> NSColor { dark ? rgb(255, 161, 150) : rgb(196, 43, 28) }
  static func selection(_ dark: Bool) -> NSColor { dark ? NSColor.white.withAlphaComponent(0.07) : rgb(31, 35, 40, 0.05) }

  static let titleFont = NSFont.systemFont(ofSize: 16, weight: .semibold)
  static let bodyFont = NSFont.systemFont(ofSize: 13, weight: .regular)
  static let nameFont = NSFont.systemFont(ofSize: 13, weight: .medium)
  static let smallFont = NSFont.systemFont(ofSize: 12, weight: .regular)
  static let buttonFont = NSFont.systemFont(ofSize: 13, weight: .medium)
  static let commandFont = NSFont.monospacedSystemFont(ofSize: 11.5, weight: .regular)
}

enum RadiusNativeAddProjectDialogPresentation {
  static let title = "Add a project"
  static let sourceLead = "Add a folder on"
  static let thisMacDetail = "Chats in the project work in the folder you choose."
  static let machinesHeader = "Your Macs and the hosts in your ssh config"
  static let targetHeader = "Or type how ssh reaches it"
  static let targetPlaceholder = "user@host"
  static let folderPlaceholder = "Leave empty for the home folder"
  static let checkingFolder = "Checking the folder…"

  static func sourceTitle(_ source: RadiusNativeAddProjectSource) -> String {
    switch source {
    case .thisMac: return "this Mac"
    case .otherMac: return "another Mac"
    }
  }

  static func primaryTitle(_ source: RadiusNativeAddProjectSource) -> String {
    switch source {
    case .thisMac: return "Choose Folder…"
    case .otherMac: return "Add Project"
    }
  }

  static func folderHeader(machine: String?) -> String {
    guard let machine, !machine.isEmpty else { return "Folder" }
    return "Folder on \(machine)"
  }

  /// A typed destination that could be handed on: something, in one word, that ssh would not read as an option.
  static func usableTarget(_ text: String) -> String? {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, !trimmed.hasPrefix("-"),
      trimmed.rangeOfCharacter(from: .whitespacesAndNewlines) == nil
    else { return nil }
    return trimmed
  }

  /// The Mac the project goes on: one that has just been added, else the one
  /// picked if it is still there, else the first there is.
  static func selectedMachine(
    current: String?,
    previous: [RadiusNativeAddProjectMachine],
    next: [RadiusNativeAddProjectMachine]
  ) -> String? {
    let added = next.filter { $0.state == .added && !$0.machine.isEmpty }
    let wasAdded = Set(previous.filter { $0.state == .added }.map(\.id))
    // Shown before and only now added: the person has just added it, so it is the one they mean.
    let known = Set(previous.map(\.id))
    if let fresh = added.last(where: { known.contains($0.id) && !wasAdded.contains($0.id) }) {
      return fresh.machine
    }
    if let current, added.contains(where: { $0.machine == current }) { return current }
    return added.first?.machine
  }

  static func cardOrigin(size: CGSize, in bounds: CGRect) -> CGPoint? {
    let inset = RadiusNativeAddProjectDialogStyle.outerInset
    guard bounds.width >= size.width + inset * 2, bounds.height >= size.height + inset * 2
    else { return nil }
    return CGPoint(
      x: floor((bounds.width - size.width) / 2),
      // A little above the middle, where a sheet's weight sits.
      y: max(inset, floor((bounds.height - size.height) * 0.42))
    )
  }

  static func copy(_ text: String, to pasteboard: NSPasteboard) {
    pasteboard.clearContents()
    pasteboard.setString(text, forType: .string)
  }

  static func textHeight(_ text: String, font: NSFont, width: CGFloat) -> CGFloat {
    guard !text.isEmpty, width > 0 else { return 0 }
    let rect = NSAttributedString(string: text, attributes: [.font: font]).boundingRect(
      with: CGSize(width: width, height: 10_000),
      options: [.usesLineFragmentOrigin, .usesFontLeading]
    )
    return ceil(rect.height)
  }
}

@MainActor
private final class RadiusNativeAddProjectFlippedView: NSView {
  override var isFlipped: Bool { true }
}

@MainActor
final class RadiusNativeAddProjectDialogButton: NSButton {
  enum Kind { case primary, secondary, compact }

  var kind: Kind = .secondary { didSet { refresh() } }
  var dark = false { didSet { refresh() } }
  /// A chevron after the title: the button opens a menu.
  var disclosure = false { didSet { refresh() } }
  override var isEnabled: Bool { didSet { refresh() } }
  private var hovering = false { didSet { refresh() } }
  private var trackingArea: NSTrackingArea?

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    isBordered = false
    focusRingType = .none
    wantsLayer = true
    layer?.cornerCurve = .continuous
    setButtonType(.momentaryChange)
    refresh()
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override var title: String { didSet { refresh() } }

  var preferredWidth: CGFloat {
    let text = NSAttributedString(
      string: title,
      attributes: [.font: RadiusNativeAddProjectDialogStyle.buttonFont]
    ).size().width
    let side: CGFloat = kind == .compact ? 12 : 16
    return ceil(text) + side * 2 + (disclosure ? 14 : 0)
  }

  override func updateTrackingAreas() {
    super.updateTrackingAreas()
    if let trackingArea { removeTrackingArea(trackingArea) }
    let area = NSTrackingArea(
      rect: bounds,
      options: [.mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect],
      owner: self
    )
    addTrackingArea(area)
    trackingArea = area
  }

  override func mouseEntered(with event: NSEvent) { hovering = true }
  override func mouseExited(with event: NSEvent) { hovering = false }

  private func refresh() {
    typealias Style = RadiusNativeAddProjectDialogStyle
    let fill: NSColor
    var text: NSColor
    switch kind {
    case .primary:
      fill = Style.primary(dark).withAlphaComponent(hovering && isEnabled ? 0.88 : 1)
      text = Style.primaryText(dark)
    case .secondary, .compact:
      fill = hovering && isEnabled ? Style.secondaryHover(dark) : Style.secondary(dark)
      text = Style.title(dark)
    }
    if !isEnabled { text = text.withAlphaComponent(0.45) }
    layer?.backgroundColor = (isEnabled ? fill : fill.withAlphaComponent(kind == .primary ? 0.4 : 0.6)).cgColor
    layer?.cornerRadius = kind == .compact ? 8 : Style.controlRadius
    layer?.borderWidth = kind == .primary ? 0 : 1
    layer?.borderColor = Style.border(dark).cgColor
    let label = NSMutableAttributedString(
      string: title,
      attributes: [.foregroundColor: text, .font: Style.buttonFont]
    )
    if disclosure {
      label.append(NSAttributedString(
        string: "  ⌄",
        attributes: [.foregroundColor: text.withAlphaComponent(0.7), .font: Style.buttonFont, .baselineOffset: 2]
      ))
    }
    attributedTitle = label
  }
}

/// A rounded box holding a plain text field, coloured like the fields of Radius's other dialogs.
@MainActor
private final class RadiusNativeAddProjectField: NSView {
  let field = RadiusNativeTextField(frame: .zero)
  var dark = false { didSet { refresh() } }
  var placeholder = "" { didSet { refresh() } }

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    wantsLayer = true
    layer?.cornerRadius = RadiusNativeAddProjectDialogStyle.controlRadius
    layer?.cornerCurve = .continuous
    field.isBordered = false
    field.isBezeled = false
    field.drawsBackground = false
    field.focusRingType = .none
    field.isEditable = true
    field.isSelectable = true
    field.font = RadiusNativeAddProjectDialogStyle.bodyFont
    field.lineBreakMode = .byTruncatingHead
    field.cell?.usesSingleLineMode = true
    field.cell?.isScrollable = true
    addSubview(field)
    refresh()
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layout() {
    super.layout()
    let height: CGFloat = 18
    field.frame = CGRect(x: 11, y: floor((bounds.height - height) / 2), width: max(0, bounds.width - 22), height: height)
  }

  private func refresh() {
    typealias Style = RadiusNativeAddProjectDialogStyle
    layer?.backgroundColor = Style.input(dark).cgColor
    field.textColor = Style.title(dark)
    field.placeholderAttributedString = NSAttributedString(
      string: placeholder,
      attributes: [.foregroundColor: Style.faint(dark), .font: Style.bodyFont]
    )
  }
}

/// One Mac in the list: its name and how it is reached, what can be done with
/// it, and under that whatever has to be said about it.
@MainActor
private final class RadiusNativeAddProjectMachineRow: NSView {
  static let side: CGFloat = 12
  static let buttonHeight: CGFloat = 26

  let machine: RadiusNativeAddProjectMachine
  var onAction: ((String) -> Void)?
  var onSelect: ((String) -> Void)?
  private let dark: Bool
  private let selected: Bool
  private let icon = NSImageView(frame: .zero)
  private let nameLabel = RadiusNativeTextField(labelWithString: "")
  private let detailLabel = RadiusNativeTextField(labelWithString: "")
  private let statusLabel = RadiusNativeTextField(labelWithString: "")
  private let messageLabel = RadiusNativeTextField(wrappingLabelWithString: "")
  private let commandBox = RadiusNativeAddProjectFlippedView(frame: .zero)
  private let commandLabel = RadiusNativeTextField(wrappingLabelWithString: "")
  private let spinner = NSProgressIndicator(frame: .zero)
  private var actionButton: RadiusNativeAddProjectDialogButton?
  private var copyButton: RadiusNativeAddProjectDialogButton?

  override var isFlipped: Bool { true }

  init(machine: RadiusNativeAddProjectMachine, dark: Bool, selected: Bool, index: Int) {
    self.machine = machine
    self.dark = dark
    self.selected = selected
    super.init(frame: .zero)
    typealias Style = RadiusNativeAddProjectDialogStyle
    wantsLayer = true
    layer?.backgroundColor = (selected ? Style.selection(dark) : .clear).cgColor

    icon.image = NSImage(systemSymbolName: "desktopcomputer", accessibilityDescription: nil)
    icon.symbolConfiguration = NSImage.SymbolConfiguration(pointSize: 13, weight: .regular)
    icon.contentTintColor = Style.detail(dark)
    addSubview(icon)

    nameLabel.stringValue = machine.name
    nameLabel.font = Style.nameFont
    nameLabel.textColor = Style.title(dark)
    nameLabel.lineBreakMode = .byTruncatingTail
    addSubview(nameLabel)

    detailLabel.stringValue = machine.detail
    detailLabel.font = Style.smallFont
    detailLabel.textColor = Style.faint(dark)
    detailLabel.lineBreakMode = .byTruncatingMiddle
    addSubview(detailLabel)

    statusLabel.font = Style.smallFont
    statusLabel.alignment = .right
    addSubview(statusLabel)

    spinner.style = .spinning
    spinner.controlSize = .small
    spinner.isDisplayedWhenStopped = false
    spinner.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    addSubview(spinner)

    switch machine.state {
    case .added:
      statusLabel.stringValue = selected ? "✓ Selected" : "✓ Added"
      statusLabel.textColor = Style.success(dark)
    case .working:
      statusLabel.stringValue = ""
      spinner.startAnimation(nil)
    case .available, .needsTerminal, .needsInstall, .failed:
      statusLabel.stringValue = ""
    }

    if !machine.actionLabel.isEmpty, machine.state != .working, machine.state != .added {
      let button = RadiusNativeAddProjectDialogButton(frame: .zero)
      button.kind = .compact
      button.dark = dark
      button.title = machine.actionLabel
      button.target = self
      button.action = #selector(actionPressed)
      button.setAccessibilityIdentifier("radius.add-project.machine.\(index).action")
      addSubview(button)
      actionButton = button
    }

    messageLabel.stringValue = machine.message
    messageLabel.font = Style.smallFont
    messageLabel.textColor = machine.state == .failed ? Style.problem(dark) : Style.detail(dark)
    messageLabel.isSelectable = true
    messageLabel.isHidden = machine.message.isEmpty
    messageLabel.setAccessibilityIdentifier("radius.add-project.machine.\(index).message")
    addSubview(messageLabel)

    commandBox.wantsLayer = true
    commandBox.layer?.backgroundColor = Style.input(dark).cgColor
    commandBox.layer?.cornerRadius = 8
    commandBox.layer?.cornerCurve = .continuous
    commandBox.isHidden = machine.command.isEmpty
    addSubview(commandBox)
    commandLabel.stringValue = machine.command
    commandLabel.font = Style.commandFont
    commandLabel.textColor = Style.title(dark)
    commandLabel.isSelectable = true
    commandLabel.setAccessibilityIdentifier("radius.add-project.machine.\(index).command")
    commandBox.addSubview(commandLabel)
    if !machine.command.isEmpty {
      let copy = RadiusNativeAddProjectDialogButton(frame: .zero)
      copy.kind = .compact
      copy.dark = dark
      copy.title = "Copy"
      copy.target = self
      copy.action = #selector(copyPressed)
      copy.setAccessibilityIdentifier("radius.add-project.machine.\(index).copy")
      commandBox.addSubview(copy)
      copyButton = copy
    }

    setAccessibilityElement(true)
    setAccessibilityRole(.group)
    setAccessibilityLabel([machine.name, machine.detail, statusLabel.stringValue].filter { !$0.isEmpty }.joined(separator: ", "))
    setAccessibilityIdentifier("radius.add-project.machine.\(index)")
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  private static func messageWidth(_ width: CGFloat) -> CGFloat { max(0, width - side * 2 - 22) }
  private static let copyWidth: CGFloat = 54
  private static func commandTextWidth(_ width: CGFloat) -> CGFloat {
    max(0, messageWidth(width) - 10 - 8 - copyWidth - 6)
  }

  static func height(for machine: RadiusNativeAddProjectMachine, width: CGFloat) -> CGFloat {
    typealias Style = RadiusNativeAddProjectDialogStyle
    typealias Presentation = RadiusNativeAddProjectDialogPresentation
    var height = Style.rowMinHeight
    if !machine.message.isEmpty {
      height += Presentation.textHeight(machine.message, font: Style.smallFont, width: messageWidth(width)) + 6
    }
    if !machine.command.isEmpty {
      height += commandHeight(machine.command, width: width) + 8
    }
    if !machine.message.isEmpty || !machine.command.isEmpty { height += 4 }
    return height
  }

  private static func commandHeight(_ command: String, width: CGFloat) -> CGFloat {
    let text = RadiusNativeAddProjectDialogPresentation.textHeight(
      command,
      font: RadiusNativeAddProjectDialogStyle.commandFont,
      width: commandTextWidth(width)
    )
    return max(buttonHeight + 8, text + 14)
  }

  override func layout() {
    super.layout()
    typealias Style = RadiusNativeAddProjectDialogStyle
    typealias Presentation = RadiusNativeAddProjectDialogPresentation
    let side = Self.side
    let top = Style.rowMinHeight
    icon.frame = CGRect(x: side, y: floor((top - 16) / 2), width: 16, height: 16)

    var trailing = bounds.width - side
    if let actionButton {
      let width = actionButton.preferredWidth
      actionButton.frame = CGRect(x: trailing - width, y: floor((top - Self.buttonHeight) / 2), width: width, height: Self.buttonHeight)
      trailing = actionButton.frame.minX - 8
    }
    if machine.state == .working {
      spinner.frame = CGRect(x: trailing - 16, y: floor((top - 16) / 2), width: 16, height: 16)
      trailing = spinner.frame.minX - 8
    }
    if !statusLabel.stringValue.isEmpty {
      let width = ceil(statusLabel.attributedStringValue.size().width) + 6
      statusLabel.frame = CGRect(x: trailing - width, y: floor((top - 16) / 2), width: width, height: 16)
      trailing = statusLabel.frame.minX - 8
    }

    let textX = icon.frame.maxX + 8
    let available = max(0, trailing - textX)
    let nameWidth = min(ceil(nameLabel.attributedStringValue.size().width) + 4, available)
    nameLabel.frame = CGRect(x: textX, y: floor((top - 17) / 2), width: nameWidth, height: 17)
    let detailX = nameLabel.frame.maxX + 8
    detailLabel.frame = CGRect(x: detailX, y: floor((top - 16) / 2) + 1, width: max(0, trailing - detailX), height: 16)
    detailLabel.isHidden = detailLabel.frame.width < 24

    var y = top - 2
    let textWidth = Self.messageWidth(bounds.width)
    if !machine.message.isEmpty {
      let height = Presentation.textHeight(machine.message, font: Style.smallFont, width: textWidth)
      messageLabel.frame = CGRect(x: textX, y: y, width: textWidth, height: height)
      y += height + 6
    }
    if !machine.command.isEmpty {
      let height = Self.commandHeight(machine.command, width: bounds.width)
      commandBox.frame = CGRect(x: textX, y: y, width: textWidth, height: height)
      let commandWidth = Self.commandTextWidth(bounds.width)
      let commandTextHeight = Presentation.textHeight(machine.command, font: Style.commandFont, width: commandWidth)
      commandLabel.frame = CGRect(x: 10, y: floor((height - commandTextHeight) / 2), width: commandWidth, height: commandTextHeight)
      copyButton?.frame = CGRect(
        x: textWidth - Self.copyWidth - 6,
        y: floor((height - Self.buttonHeight) / 2),
        width: Self.copyWidth,
        height: Self.buttonHeight
      )
    }
  }

  override func mouseDown(with event: NSEvent) {
    guard machine.state == .added, !machine.machine.isEmpty else {
      super.mouseDown(with: event)
      return
    }
    onSelect?(machine.machine)
  }

  override func accessibilityPerformPress() -> Bool {
    guard machine.state == .added, !machine.machine.isEmpty else { return false }
    onSelect?(machine.machine)
    return true
  }

  @objc private func actionPressed() {
    onAction?(machine.id)
  }

  @objc private func copyPressed() {
    guard !machine.command.isEmpty else { return }
    RadiusNativeAddProjectDialogPresentation.copy(machine.command, to: .general)
    copyButton?.title = "Copied"
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in
      self?.copyButton?.title = "Copy"
    }
  }

  func debugPressAction() { actionPressed() }
}

@MainActor
final class RadiusNativeAddProjectOverlayView: NSView, NSTextFieldDelegate {
  var onEvent: ((RadiusNativeAddProjectDialogEvent) -> Void)?
  private(set) var request: RadiusNativeAddProjectDialogRequest
  private(set) var source: RadiusNativeAddProjectSource
  private(set) var selectedMachine: String?

  private let card = RadiusNativeAddProjectFlippedView(frame: .zero)
  private let titleLabel = RadiusNativeTextField(labelWithString: "")
  private let leadLabel = RadiusNativeTextField(labelWithString: "")
  private let sourceButton = RadiusNativeAddProjectDialogButton(frame: .zero)
  private let thisMacDetail = RadiusNativeTextField(wrappingLabelWithString: "")
  private let machinesHeader = RadiusNativeTextField(labelWithString: "")
  private let listBox = RadiusNativeAddProjectFlippedView(frame: .zero)
  private let listScroll = NSScrollView(frame: .zero)
  private let listContent = RadiusNativeAddProjectFlippedView(frame: .zero)
  private let listNote = RadiusNativeTextField(wrappingLabelWithString: "")
  private let targetHeader = RadiusNativeTextField(labelWithString: "")
  private let targetField = RadiusNativeAddProjectField(frame: .zero)
  private let targetButton = RadiusNativeAddProjectDialogButton(frame: .zero)
  private let folderHeader = RadiusNativeTextField(labelWithString: "")
  private let folderField = RadiusNativeAddProjectField(frame: .zero)
  private let noteLabel = RadiusNativeTextField(wrappingLabelWithString: "")
  private let cancelButton = RadiusNativeAddProjectDialogButton(frame: .zero)
  private let primaryButton = RadiusNativeAddProjectDialogButton(frame: .zero)
  private var rows: [RadiusNativeAddProjectMachineRow] = []
  /// The folder error is about what was asked for: typing or picking again clears it here.
  private var folderErrorDismissed = false

  override var isFlipped: Bool { true }
  override var acceptsFirstResponder: Bool { true }

  init(request: RadiusNativeAddProjectDialogRequest, frame: CGRect) {
    self.request = request
    source = request.source
    super.init(frame: frame)
    wantsLayer = true
    layer?.zPosition = RadiusNativeChromeLayer.overlay
    configure()
    apply(request, previous: [])
    setAccessibilityElement(true)
    setAccessibilityRole(.group)
    setAccessibilityLabel(RadiusNativeAddProjectDialogPresentation.title)
    setAccessibilityIdentifier("radius.add-project-dialog")
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  // MARK: Updates

  func update(_ next: RadiusNativeAddProjectDialogRequest) {
    let previous = request.machines
    // A new answer about the folder is shown again, even after an earlier one was typed past.
    if next.folderError != request.folderError || next.busy { folderErrorDismissed = false }
    request = next
    apply(next, previous: previous)
  }

  private func apply(
    _ request: RadiusNativeAddProjectDialogRequest,
    previous: [RadiusNativeAddProjectMachine]
  ) {
    selectedMachine = RadiusNativeAddProjectDialogPresentation.selectedMachine(
      current: selectedMachine,
      previous: previous,
      next: request.machines
    )
    refresh()
  }

  private func refresh() {
    typealias Style = RadiusNativeAddProjectDialogStyle
    typealias Presentation = RadiusNativeAddProjectDialogPresentation
    let dark = request.dark
    layer?.backgroundColor = Style.scrim(dark).cgColor
    card.layer?.backgroundColor = Style.background(dark).cgColor
    card.layer?.borderColor = Style.border(dark).cgColor
    card.layer?.shadowOpacity = dark ? 0.38 : 0.28

    titleLabel.stringValue = Presentation.title
    titleLabel.textColor = Style.title(dark)
    leadLabel.stringValue = Presentation.sourceLead
    leadLabel.textColor = Style.title(dark)
    sourceButton.dark = dark
    sourceButton.title = Presentation.sourceTitle(source)
    sourceButton.setAccessibilityLabel("\(Presentation.sourceLead) \(Presentation.sourceTitle(source))")
    thisMacDetail.stringValue = Presentation.thisMacDetail
    thisMacDetail.textColor = Style.detail(dark)
    machinesHeader.stringValue = Presentation.machinesHeader
    machinesHeader.textColor = Style.faint(dark)
    listBox.layer?.borderColor = Style.border(dark).cgColor
    listNote.stringValue = request.machinesNote
    listNote.textColor = Style.detail(dark)
    targetHeader.stringValue = Presentation.targetHeader
    targetHeader.textColor = Style.faint(dark)
    targetField.dark = dark
    targetField.placeholder = Presentation.targetPlaceholder
    targetButton.dark = dark
    folderHeader.stringValue = Presentation.folderHeader(machine: selectedMachine)
    folderHeader.textColor = Style.faint(dark)
    folderField.dark = dark
    folderField.placeholder = Presentation.folderPlaceholder
    folderField.field.isEnabled = selectedMachine != nil && !request.busy
    folderField.alphaValue = selectedMachine == nil ? 0.55 : 1

    let folderError = folderErrorDismissed ? "" : request.folderError
    if request.busy {
      noteLabel.stringValue = Presentation.checkingFolder
      noteLabel.textColor = Style.detail(dark)
    } else {
      noteLabel.stringValue = folderError
      noteLabel.textColor = Style.problem(dark)
    }

    cancelButton.dark = dark
    primaryButton.dark = dark
    primaryButton.title = Presentation.primaryTitle(source)
    refreshEnabled()
    rebuildRows()
    needsLayout = true
    layoutSubtreeIfNeeded()
  }

  private func refreshEnabled() {
    switch source {
    case .thisMac:
      primaryButton.isEnabled = true
    case .otherMac:
      primaryButton.isEnabled = selectedMachine != nil && !request.busy
    }
    // Not tied to what is in the field: text put there by an assistive tool arrives without a
    // change notice, and the button would stay off. A press with nothing usable does nothing.
    targetButton.isEnabled = !request.busy
  }

  private func rebuildRows() {
    rows.forEach { $0.removeFromSuperview() }
    rows = request.machines.enumerated().map { index, machine in
      let row = RadiusNativeAddProjectMachineRow(
        machine: machine,
        dark: request.dark,
        selected: machine.state == .added && !machine.machine.isEmpty && machine.machine == selectedMachine,
        index: index
      )
      row.onAction = { [weak self] id in self?.onEvent?(.addMachine(id: id)) }
      row.onSelect = { [weak self] machine in self?.select(machine) }
      listContent.addSubview(row)
      return row
    }
  }

  private func select(_ machine: String) {
    guard selectedMachine != machine else { return }
    selectedMachine = machine
    folderErrorDismissed = true
    refresh()
  }

  // MARK: Layout

  private func configure() {
    typealias Style = RadiusNativeAddProjectDialogStyle
    card.wantsLayer = true
    card.layer?.cornerRadius = Style.cornerRadius
    card.layer?.cornerCurve = .continuous
    card.layer?.borderWidth = 1
    card.layer?.shadowColor = NSColor.black.cgColor
    card.layer?.shadowRadius = 22
    card.layer?.shadowOffset = CGSize(width: 0, height: -10)
    card.setAccessibilityElement(true)
    card.setAccessibilityRole(.group)
    card.setAccessibilityLabel(RadiusNativeAddProjectDialogPresentation.title)
    card.setAccessibilityIdentifier("radius.add-project-dialog.card")
    addSubview(card)

    titleLabel.font = Style.titleFont
    titleLabel.setAccessibilityIdentifier("radius.add-project-dialog.title")
    leadLabel.font = Style.bodyFont
    sourceButton.kind = .secondary
    sourceButton.disclosure = true
    sourceButton.target = self
    sourceButton.action = #selector(sourcePressed)
    sourceButton.setAccessibilityIdentifier("radius.add-project-dialog.source")
    thisMacDetail.font = Style.bodyFont
    machinesHeader.font = Style.smallFont
    targetHeader.font = Style.smallFont
    folderHeader.font = Style.smallFont
    noteLabel.font = Style.smallFont
    noteLabel.isSelectable = true
    noteLabel.setAccessibilityIdentifier("radius.add-project-dialog.note")
    listNote.font = Style.bodyFont
    listNote.alignment = .center

    listBox.wantsLayer = true
    listBox.layer?.cornerRadius = Style.controlRadius
    listBox.layer?.cornerCurve = .continuous
    listBox.layer?.borderWidth = 1
    listBox.layer?.masksToBounds = true
    listScroll.drawsBackground = false
    listScroll.borderType = .noBorder
    listScroll.hasVerticalScroller = true
    listScroll.autohidesScrollers = true
    // An overlay scroller takes no width from the rows, whatever the system setting.
    listScroll.scrollerStyle = .overlay
    listScroll.documentView = listContent
    listScroll.setAccessibilityIdentifier("radius.add-project-dialog.machines")
    listBox.addSubview(listScroll)
    listBox.addSubview(listNote)

    targetField.field.delegate = self
    targetField.field.setAccessibilityIdentifier("radius.add-project-dialog.target")
    targetField.field.setAccessibilityLabel(RadiusNativeAddProjectDialogPresentation.targetHeader)
    targetButton.kind = .secondary
    targetButton.title = "Add"
    targetButton.target = self
    targetButton.action = #selector(targetPressed)
    targetButton.setAccessibilityIdentifier("radius.add-project-dialog.target-add")
    folderField.field.delegate = self
    folderField.field.setAccessibilityIdentifier("radius.add-project-dialog.folder")

    cancelButton.kind = .secondary
    cancelButton.title = "Cancel"
    cancelButton.target = self
    cancelButton.action = #selector(cancelPressed)
    cancelButton.setAccessibilityIdentifier("radius.add-project-dialog.cancel")
    primaryButton.kind = .primary
    primaryButton.target = self
    primaryButton.action = #selector(primaryPressed)
    primaryButton.setAccessibilityIdentifier("radius.add-project-dialog.primary")

    for view in [
      titleLabel, leadLabel, sourceButton, thisMacDetail, machinesHeader, listBox, targetHeader,
      targetField, targetButton, folderHeader, folderField, noteLabel, cancelButton, primaryButton,
    ] as [NSView] {
      card.addSubview(view)
    }
    setAccessibilityChildren([card])
  }

  private var contentWidth: CGFloat {
    RadiusNativeAddProjectDialogStyle.width - RadiusNativeAddProjectDialogStyle.padding * 2
  }

  /// Lays the card's parts out top to bottom and returns its height. The list
  /// is the part that gives way: it scrolls, so it can be any height.
  @discardableResult
  private func layoutCard(listLimit: CGFloat) -> CGFloat {
    typealias Style = RadiusNativeAddProjectDialogStyle
    typealias Presentation = RadiusNativeAddProjectDialogPresentation
    let x = Style.padding
    let width = contentWidth
    var y = Style.topPadding

    titleLabel.frame = CGRect(x: x, y: y, width: width, height: 21)
    y += 21 + 18

    let leadWidth = ceil(leadLabel.attributedStringValue.size().width) + 4
    let sourceHeight: CGFloat = 30
    leadLabel.frame = CGRect(x: x, y: y + floor((sourceHeight - 17) / 2), width: leadWidth, height: 17)
    sourceButton.frame = CGRect(x: x + leadWidth + 8, y: y, width: sourceButton.preferredWidth, height: sourceHeight)
    y += sourceHeight + 16

    let other = source == .otherMac
    thisMacDetail.isHidden = other
    for view in [machinesHeader, listBox, targetHeader, targetField, targetButton, folderHeader, folderField] as [NSView] {
      view.isHidden = !other
    }

    if other {
      machinesHeader.frame = CGRect(x: x, y: y, width: width, height: 16)
      y += 16 + 7

      let rowWidth = width
      var contentHeight: CGFloat = 0
      for row in rows {
        let height = RadiusNativeAddProjectMachineRow.height(for: row.machine, width: rowWidth)
        row.frame = CGRect(x: 0, y: contentHeight, width: rowWidth, height: height)
        contentHeight += height
      }
      let noteHeight = rows.isEmpty
        ? max(Style.rowMinHeight, Presentation.textHeight(request.machinesNote, font: Style.bodyFont, width: width - 32) + 28)
        : 0
      let listHeight = rows.isEmpty ? noteHeight : min(contentHeight, listLimit)
      listBox.frame = CGRect(x: x, y: y, width: width, height: listHeight)
      listScroll.frame = listBox.bounds
      listScroll.isHidden = rows.isEmpty
      listContent.frame = CGRect(x: 0, y: 0, width: rowWidth, height: max(contentHeight, listHeight))
      listNote.isHidden = !rows.isEmpty
      let noteTextHeight = Presentation.textHeight(request.machinesNote, font: Style.bodyFont, width: width - 32)
      listNote.frame = CGRect(x: 16, y: floor((listHeight - noteTextHeight) / 2), width: width - 32, height: noteTextHeight)
      y += listHeight + 14

      targetHeader.frame = CGRect(x: x, y: y, width: width, height: 16)
      y += 16 + 6
      let addWidth = max(64, targetButton.preferredWidth)
      targetField.frame = CGRect(x: x, y: y, width: width - addWidth - 8, height: Style.fieldHeight)
      targetButton.frame = CGRect(x: x + width - addWidth, y: y, width: addWidth, height: Style.fieldHeight)
      y += Style.fieldHeight + 14

      folderHeader.frame = CGRect(x: x, y: y, width: width, height: 16)
      y += 16 + 6
      folderField.frame = CGRect(x: x, y: y, width: width, height: Style.fieldHeight)
      y += Style.fieldHeight
    } else {
      let height = Presentation.textHeight(Presentation.thisMacDetail, font: Style.bodyFont, width: width)
      thisMacDetail.frame = CGRect(x: x, y: y - 4, width: width, height: height)
      y += height - 4
    }

    let note = other ? noteLabel.stringValue : ""
    noteLabel.isHidden = note.isEmpty
    if !note.isEmpty {
      let height = min(Style.noteMaxHeight, Presentation.textHeight(note, font: Style.smallFont, width: width))
      noteLabel.frame = CGRect(x: x, y: y + 8, width: width, height: height)
      y += 8 + height
    }
    y += 22

    let primaryWidth = max(96, primaryButton.preferredWidth)
    let cancelWidth = max(80, cancelButton.preferredWidth)
    primaryButton.frame = CGRect(x: x + width - primaryWidth, y: y, width: primaryWidth, height: Style.buttonHeight)
    cancelButton.frame = CGRect(x: primaryButton.frame.minX - 8 - cancelWidth, y: y, width: cancelWidth, height: Style.buttonHeight)
    y += Style.buttonHeight + Style.bottomPadding
    return y
  }

  override func layout() {
    super.layout()
    typealias Style = RadiusNativeAddProjectDialogStyle
    // The card is never taller than the window: what it has too much of comes out of the list,
    // which scrolls. `fits(in:)` is what makes the list's least height enough.
    let available = bounds.height - Style.outerInset * 2
    var height = layoutCard(listLimit: Style.listMaxHeight)
    if height > available {
      height = layoutCard(listLimit: max(Style.listMinHeight, Style.listMaxHeight - (height - available)))
    }
    let size = CGSize(width: Style.width, height: height)
    // Shown wherever it lands rather than hidden: a card that is up always has its Cancel.
    let origin = RadiusNativeAddProjectDialogPresentation.cardOrigin(size: size, in: bounds)
      ?? CGPoint(x: floor((bounds.width - size.width) / 2), y: Style.outerInset)
    card.frame = CGRect(origin: origin, size: size)
  }

  /// Whether a window this size has room for the whole card, whatever it comes to show.
  static func fits(in bounds: CGRect) -> Bool {
    typealias Style = RadiusNativeAddProjectDialogStyle
    return bounds.width >= Style.width + Style.outerInset * 2 && bounds.height >= Style.minimumWindowHeight
  }

  // MARK: Input

  override func mouseDown(with event: NSEvent) {
    // A click beside the card is not a decision: the card stays. Clicks never reach the page behind.
    let point = convert(event.locationInWindow, from: nil)
    if card.frame.contains(point) { window?.makeFirstResponder(self) }
  }

  override func scrollWheel(with event: NSEvent) {}

  override func keyDown(with event: NSEvent) {
    if event.keyCode == 53 {
      emit(.cancel)
      return
    }
    if event.keyCode == 36 || event.keyCode == 76 {
      primaryPressed()
      return
    }
    super.keyDown(with: event)
  }

  func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
    if commandSelector == #selector(NSResponder.cancelOperation(_:)) {
      emit(.cancel)
      return true
    }
    if commandSelector == #selector(NSResponder.insertNewline(_:)) {
      if control === targetField.field { targetPressed() } else { primaryPressed() }
      return true
    }
    return false
  }

  func controlTextDidChange(_ notification: Notification) {
    guard let field = notification.object as? NSTextField else { return }
    if field === folderField.field, !folderErrorDismissed, !request.folderError.isEmpty {
      folderErrorDismissed = true
      refresh()
      return
    }
    refreshEnabled()
  }

  private func emit(_ event: RadiusNativeAddProjectDialogEvent) {
    onEvent?(event)
  }

  @objc private func cancelPressed() {
    emit(.cancel)
  }

  @objc private func primaryPressed() {
    guard primaryButton.isEnabled else { return }
    switch source {
    case .thisMac:
      emit(.chooseLocalFolder)
    case .otherMac:
      guard let selectedMachine else { return }
      emit(.addRemoteProject(
        machine: selectedMachine,
        folder: folderField.field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
      ))
    }
  }

  @objc private func targetPressed() {
    guard !request.busy,
      let target = RadiusNativeAddProjectDialogPresentation.usableTarget(targetField.field.stringValue)
    else { return }
    targetField.field.stringValue = ""
    refreshEnabled()
    emit(.addTarget(target: target))
  }

  @objc private func sourcePressed() {
    let menu = NSMenu()
    for choice in [RadiusNativeAddProjectSource.thisMac, .otherMac] {
      let item = NSMenuItem(
        title: RadiusNativeAddProjectDialogPresentation.sourceTitle(choice),
        action: #selector(sourceChosen(_:)),
        keyEquivalent: ""
      )
      item.target = self
      item.representedObject = choice.rawValue
      item.state = choice == source ? .on : .off
      menu.addItem(item)
    }
    menu.popUp(positioning: nil, at: CGPoint(x: 0, y: sourceButton.bounds.height + 4), in: sourceButton)
  }

  @objc private func sourceChosen(_ item: NSMenuItem) {
    guard let raw = item.representedObject as? String,
      let choice = RadiusNativeAddProjectSource(rawValue: raw)
    else { return }
    setSource(choice)
  }

  func setSource(_ choice: RadiusNativeAddProjectSource) {
    guard source != choice else { return }
    source = choice
    refresh()
    if choice == .otherMac, window?.firstResponder === self, selectedMachine != nil {
      window?.makeFirstResponder(folderField.field)
    }
  }

  // MARK: Tests

  var debugCardFrame: CGRect { card.frame }
  var debugPrimaryTitle: String { primaryButton.title }
  var debugPrimaryEnabled: Bool { primaryButton.isEnabled }
  var debugTargetEnabled: Bool { targetButton.isEnabled }
  var debugNote: String { noteLabel.isHidden ? "" : noteLabel.stringValue }
  var debugFolderHeader: String { folderHeader.stringValue }
  var debugRowCount: Int { rows.count }
  var debugListFrame: CGRect { listBox.frame }
  func debugRowFrame(_ index: Int) -> CGRect { rows[index].frame }
  func debugPressRowAction(_ index: Int) { rows[index].debugPressAction() }
  func debugSelectRow(_ index: Int) { _ = rows[index].accessibilityPerformPress() }
  func debugTypeTarget(_ text: String) {
    targetField.field.stringValue = text
    refreshEnabled()
  }
  func debugTypeFolder(_ text: String) {
    folderField.field.stringValue = text
    controlTextDidChange(Notification(name: NSControl.textDidChangeNotification, object: folderField.field))
  }
  func debugPressTargetAdd() { targetPressed() }
  func debugPressPrimary() { primaryPressed() }
  func debugPressCancel() { cancelPressed() }
}

@MainActor
final class RadiusNativeAddProjectDialogSession {
  let promptId: String
  private weak var rootView: NSView?
  private weak var previousFirstResponder: NSResponder?
  private let onEvent: (RadiusNativeAddProjectDialogEvent) -> Void
  private(set) var overlay: RadiusNativeAddProjectOverlayView?
  private var closed = false

  init(
    promptId: String,
    request: RadiusNativeAddProjectDialogRequest,
    rootView: NSView,
    overlayFrame: CGRect,
    onEvent: @escaping (RadiusNativeAddProjectDialogEvent) -> Void
  ) {
    self.promptId = promptId
    self.rootView = rootView
    self.onEvent = onEvent
    let overlay = RadiusNativeAddProjectOverlayView(request: request, frame: overlayFrame)
    overlay.onEvent = { [weak self] event in self?.handle(event) }
    self.overlay = overlay
  }

  var isVisible: Bool { overlay?.superview != nil }

  func present(beforePresent: () -> Void = {}) -> Bool {
    guard let rootView, let overlay,
      RadiusNativeAddProjectOverlayView.fits(in: overlay.bounds)
    else { return false }
    beforePresent()
    previousFirstResponder = rootView.window?.firstResponder
    rootView.addSubview(overlay, positioned: .above, relativeTo: nil)
    overlay.needsLayout = true
    overlay.layoutSubtreeIfNeeded()
    rootView.window?.makeFirstResponder(overlay)
    NSAccessibility.post(element: overlay, notification: .created)
    return true
  }

  func update(_ request: RadiusNativeAddProjectDialogRequest) -> Bool {
    guard let overlay, !closed else { return false }
    overlay.update(request)
    return true
  }

  /// Follows the window. One too small to hold the card closes it, as a cancel.
  @discardableResult
  func updateOverlayFrame(_ frame: CGRect) -> Bool {
    guard let overlay else { return false }
    guard RadiusNativeAddProjectOverlayView.fits(in: CGRect(origin: .zero, size: frame.size)) else {
      _ = dismiss(notify: .cancel)
      return false
    }
    overlay.frame = frame
    overlay.needsLayout = true
    return true
  }

  /// Takes the card away. `notify` is said once, and only if nothing closed it before.
  @discardableResult
  func dismiss(notify event: RadiusNativeAddProjectDialogEvent? = nil) -> Bool {
    guard let overlay else { return false }
    self.overlay = nil
    overlay.removeFromSuperview()
    if let previousFirstResponder, previousFirstResponder !== overlay {
      rootView?.window?.makeFirstResponder(previousFirstResponder)
    }
    if let event, !closed {
      closed = true
      onEvent(event)
    }
    return true
  }

  private func handle(_ event: RadiusNativeAddProjectDialogEvent) {
    guard !closed else { return }
    if event.closesDialog {
      closed = true
      _ = dismiss()
    }
    onEvent(event)
  }
}
