import AppKit
import Foundation

/// The card that opens from the sidebar's "add a project" button. It asks one
/// thing, "Add a folder on [this Mac ⌄]", and the menu on the place is the
/// whole choice: this Mac, each of the person's other Macs by name, and adding
/// another. A folder on this Mac is chosen in the system's folder picker, shown
/// over the card. A folder on another Mac is chosen by walking that Mac's
/// folders in the card. Adding a Mac lists the hosts named in the ssh config;
/// what ssh needs a person for is shown as the line to run in a terminal.
///
/// Everything it shows comes from the main process and is replaced whole on
/// each update. What the person is in the middle of (which Mac is picked, which
/// of the card's three faces is up, what they have typed) is kept here.

enum RadiusNativeAddProjectSource: String, Codable, Equatable, Sendable {
  case thisMac = "this-mac"
  case otherMac = "other-mac"
}

/// Where the project's folder is.
enum RadiusNativeAddProjectPlace: Equatable, Sendable {
  case thisMac
  /// One of the person's other Macs, by the name it was added under.
  case machine(String)
}

/// What the card is showing.
enum RadiusNativeAddProjectFace: Equatable, Sendable {
  /// "Add a folder on …": the place and the way to choose a folder there.
  case project
  /// The hosts that could become one of the person's Macs.
  case addMac
  /// The folders on the Mac that is picked.
  case folders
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

/// The folders in one folder on another Mac.
struct RadiusNativeAddProjectFolders: Decodable, Equatable, Sendable {
  /// The Mac being looked at, by the name it was added under.
  let machine: String
  /// The folder as it is really named there; empty until the first answer.
  let path: String
  let names: [String]
  /// Another folder is being read: `path` and `names` are still the last one's.
  let loading: Bool
  /// Why the folder that was asked for could not be read.
  let error: String

  private enum CodingKeys: String, CodingKey {
    case machine, path, names, loading, error
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    machine = String((try values.decodeIfPresent(String.self, forKey: .machine) ?? "").prefix(200))
    path = String((try values.decodeIfPresent(String.self, forKey: .path) ?? "").prefix(4_000))
    names = Array(
      (try values.decodeIfPresent([String].self, forKey: .names) ?? [])
        // A name is one step down: nothing that would be read as more than that.
        .filter { !$0.isEmpty && !$0.contains("/") && $0 != "." && $0 != ".." }
        .map { String($0.prefix(255)) }
        .prefix(1_000)
    )
    loading = try values.decodeIfPresent(Bool.self, forKey: .loading) ?? false
    error = String((try values.decodeIfPresent(String.self, forKey: .error) ?? "").prefix(2_000))
  }
}

struct RadiusNativeAddProjectDialogRequest: Decodable, Equatable, Sendable {
  let dark: Bool
  /// What the card opens on: this Mac, or the first of the person's other Macs
  /// (adding one when there is none). Later updates do not move the person.
  let source: RadiusNativeAddProjectSource
  /// The person's Macs (`added`), and the hosts that could become one.
  let machines: [RadiusNativeAddProjectMachine]
  /// Said in place of the list when it is empty.
  let machinesNote: String
  /// What was last read of another Mac's folders.
  let folders: RadiusNativeAddProjectFolders?
  /// Why the folder that was asked for cannot be used.
  let folderError: String
  /// The project is being made: the folder on the other Mac is being checked.
  let busy: Bool

  private enum CodingKeys: String, CodingKey {
    case dark, source, machines, machinesNote, folders, folderError, busy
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
    folders = (try? values.decodeIfPresent(RadiusNativeAddProjectFolders.self, forKey: .folders)) ?? nil
    folderError = String(
      (try values.decodeIfPresent(String.self, forKey: .folderError) ?? "").prefix(2_000)
    )
    busy = try values.decodeIfPresent(Bool.self, forKey: .busy) ?? false
  }
}

enum RadiusNativeAddProjectDialogEvent: Equatable, Sendable, Encodable {
  /// Closed without choosing anything.
  case cancel
  /// A folder on this Mac: the folder picker comes next, over the card. The
  /// card is taken away when a folder is chosen, and stays when none is.
  case chooseLocalFolder
  /// The button of a row in the list of hosts.
  case addMachine(id: String)
  /// A typed ssh destination.
  case addTarget(target: String)
  /// Read the folders in a folder on an added Mac; an empty path is its home folder.
  case listFolders(machine: String, path: String)
  /// A folder on an added Mac; an empty folder is that Mac's home folder.
  case addRemoteProject(machine: String, folder: String)

  private enum CodingKeys: String, CodingKey {
    case action, id, target, machine, folder, path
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
    case let .listFolders(machine, path):
      try values.encode("list-folders", forKey: .action)
      try values.encode(machine, forKey: .machine)
      try values.encode(path, forKey: .path)
    case let .addRemoteProject(machine, folder):
      try values.encode("add-remote-project", forKey: .action)
      try values.encode(machine, forKey: .machine)
      try values.encode(folder, forKey: .folder)
    }
  }

  /// Whether the card closes itself on this, without waiting to be told.
  var closesDialog: Bool {
    switch self {
    case .cancel: return true
    case .chooseLocalFolder, .addMachine, .addTarget, .listFolders, .addRemoteProject: return false
    }
  }
}

/// The look of the card: a soft rounded sheet with one boxed question, plain
/// text for what backs out and one dark button for what goes on.
enum RadiusNativeAddProjectDialogStyle {
  static let width: CGFloat = 480
  static let padding: CGFloat = 24
  static let topPadding: CGFloat = 22
  static let bottomPadding: CGFloat = 22
  static let cornerRadius: CGFloat = 20
  static let titleHeight: CGFloat = 24
  static let titleGap: CGFloat = 16
  static let footerGap: CGFloat = 18
  static let buttonHeight: CGFloat = 34
  static let fieldHeight: CGFloat = 34
  static let controlRadius: CGFloat = 10
  static let boxRadius: CGFloat = 12
  static let outerInset: CGFloat = 16
  /// The box that holds "Add a folder on …" and the button under it.
  static let placeBoxHeight: CGFloat = 108
  static let listMaxHeight: CGFloat = 236
  /// What a list is cut down to before anything else gives way: two plain rows.
  static let listMinHeight: CGFloat = 84
  /// The tallest the note under the folders gets; longer text is cut off there.
  static let noteMaxHeight: CGFloat = 72
  static let rowMinHeight: CGFloat = 42
  static let folderRowHeight: CGFloat = 34

  /// The title above and the buttons below: the same on every face.
  static var frameHeight: CGFloat {
    topPadding + titleHeight + titleGap + footerGap + buttonHeight + bottomPadding
  }
  static var projectHeight: CGFloat { frameHeight + placeBoxHeight }
  /// "Add a Mac" but for its list. `layoutCard` is where this adds up; a test holds the two together.
  static var addMacChromeHeight: CGFloat { frameHeight + (16 + 7) + 14 + (16 + 6) + fieldHeight }
  /// The folders of a Mac but for the list, with the note at its tallest.
  static var foldersChromeHeight: CGFloat { frameHeight + fieldHeight + 10 + 8 + noteMaxHeight }
  /// The shortest window the card is shown in: there every face still fits whole, its list cut down.
  static var minimumWindowHeight: CGFloat {
    max(projectHeight, max(addMacChromeHeight, foldersChromeHeight) + listMinHeight) + outerInset * 2
  }

  private static func rgb(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ alpha: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: r / 255, green: g / 255, blue: b / 255, alpha: alpha)
  }
  static func background(_ dark: Bool) -> NSColor { dark ? rgb(35, 36, 40) : rgb(250, 250, 250) }
  static func box(_ dark: Bool) -> NSColor { dark ? rgb(41, 42, 46) : .white }
  static func title(_ dark: Bool) -> NSColor { dark ? rgb(241, 243, 245) : rgb(31, 35, 40) }
  static func detail(_ dark: Bool) -> NSColor { title(dark).withAlphaComponent(0.72) }
  static func faint(_ dark: Bool) -> NSColor { title(dark).withAlphaComponent(0.52) }
  /// The words of the question before the place it asks about.
  static func lead(_ dark: Bool) -> NSColor { title(dark).withAlphaComponent(0.62) }
  static func border(_ dark: Bool) -> NSColor { dark ? NSColor.white.withAlphaComponent(0.12) : rgb(31, 35, 40, 0.10) }
  static func input(_ dark: Bool) -> NSColor { dark ? rgb(48, 49, 53) : rgb(240, 240, 241) }
  static func secondary(_ dark: Bool) -> NSColor { dark ? NSColor.white.withAlphaComponent(0.08) : rgb(245, 245, 246) }
  static func secondaryHover(_ dark: Bool) -> NSColor { dark ? NSColor.white.withAlphaComponent(0.13) : rgb(236, 236, 238) }
  static func pill(_ dark: Bool) -> NSColor { dark ? NSColor.white.withAlphaComponent(0.10) : rgb(240, 240, 241) }
  static func pillHover(_ dark: Bool) -> NSColor { dark ? NSColor.white.withAlphaComponent(0.16) : rgb(230, 230, 232) }
  static func primary(_ dark: Bool) -> NSColor { dark ? rgb(241, 243, 245) : rgb(29, 29, 32) }
  static func primaryText(_ dark: Bool) -> NSColor { dark ? rgb(29, 29, 32) : .white }
  static func scrim(_ dark: Bool) -> NSColor { dark ? rgb(2, 6, 23, 0.42) : rgb(15, 23, 42, 0.28) }
  static func success(_ dark: Bool) -> NSColor { dark ? rgb(134, 214, 150) : rgb(31, 136, 61) }
  static func problem(_ dark: Bool) -> NSColor { dark ? rgb(255, 161, 150) : rgb(196, 43, 28) }
  static func selection(_ dark: Bool) -> NSColor { dark ? NSColor.white.withAlphaComponent(0.07) : rgb(31, 35, 40, 0.05) }

  static let titleFont = NSFont.systemFont(ofSize: 18, weight: .semibold)
  static let bodyFont = NSFont.systemFont(ofSize: 13, weight: .regular)
  static let nameFont = NSFont.systemFont(ofSize: 13, weight: .medium)
  static let smallFont = NSFont.systemFont(ofSize: 12, weight: .regular)
  static let buttonFont = NSFont.systemFont(ofSize: 13, weight: .medium)
  static let commandFont = NSFont.monospacedSystemFont(ofSize: 11.5, weight: .regular)
}

enum RadiusNativeAddProjectDialogPresentation {
  static let projectTitle = "Add a project"
  static let addMacTitle = "Add a Mac"
  static let sourceLead = "Add a folder on"
  static let thisMac = "this Mac"
  static let thisMacMenu = "This Mac"
  static let otherMacsMenu = "Other Macs"
  static let addMacMenu = "Add a Mac…"
  static let chooseFolder = "Choose Folder…"
  static let useFolder = "Use Folder"
  static let cancel = "Cancel"
  static let back = "Back"
  static let machinesHeader = "Your Macs and the hosts in your ssh config"
  static let targetHeader = "Or type how ssh reaches it"
  static let targetPlaceholder = "user@host"
  static let checkingFolder = "Checking the folder…"
  static let noFolders = "No folders in here."

  static func foldersTitle(machine: String) -> String { "Choose a folder on \(machine)" }
  static func readingFolders(machine: String) -> String { "Reading the folders on \(machine)…" }
  static func pathPlaceholder(machine: String) -> String { "A folder on \(machine)" }

  static func title(_ face: RadiusNativeAddProjectFace, place: RadiusNativeAddProjectPlace) -> String {
    switch (face, place) {
    case (.addMac, _): return addMacTitle
    case let (.folders, .machine(machine)): return foldersTitle(machine: machine)
    case (.project, _), (.folders, .thisMac): return projectTitle
    }
  }

  /// The place as the sentence says it: "Add a folder on this Mac", "Add a folder on mini".
  static func placeTitle(_ place: RadiusNativeAddProjectPlace) -> String {
    switch place {
    case .thisMac: return thisMac
    case let .machine(machine): return machine
    }
  }

  /// A typed destination that could be handed on: something, in one word, that ssh would not read as an option.
  static func usableTarget(_ text: String) -> String? {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, !trimmed.hasPrefix("-"),
      trimmed.rangeOfCharacter(from: .whitespacesAndNewlines) == nil
    else { return nil }
    return trimmed
  }

  /// The person's other Macs, each once, in the order the list has them.
  static func addedMachines(_ machines: [RadiusNativeAddProjectMachine]) -> [String] {
    var seen = Set<String>()
    return machines
      .filter { $0.state == .added && !$0.machine.isEmpty }
      .map(\.machine)
      .filter { seen.insert($0).inserted }
  }

  /// The Mac a row has just become: it was in the list before, and only now is one of the person's Macs.
  static func newlyAdded(
    previous: [RadiusNativeAddProjectMachine],
    next: [RadiusNativeAddProjectMachine]
  ) -> String? {
    let known = Set(previous.map(\.id))
    let wasAdded = Set(previous.filter { $0.state == .added }.map(\.id))
    return next.last {
      $0.state == .added && !$0.machine.isEmpty && known.contains($0.id) && !wasAdded.contains($0.id)
    }?.machine
  }

  /// The place that is picked, as long as it is still there to pick: a Mac that is gone leaves this Mac.
  static func place(
    _ current: RadiusNativeAddProjectPlace,
    among machines: [RadiusNativeAddProjectMachine]
  ) -> RadiusNativeAddProjectPlace {
    guard case let .machine(machine) = current else { return .thisMac }
    return addedMachines(machines).contains(machine) ? current : .thisMac
  }

  /// The folder above one, read off its path: paths here are as the folders are really named. Nil above `/`.
  static func parent(of path: String) -> String? {
    let trimmed = path.count > 1 && path.hasSuffix("/") ? String(path.dropLast()) : path
    guard trimmed.hasPrefix("/"), trimmed != "/", let slash = trimmed.lastIndex(of: "/") else { return nil }
    let above = String(trimmed[..<slash])
    return above.isEmpty ? "/" : above
  }

  /// The folder with this name in one.
  static func child(of path: String, named name: String) -> String {
    path.hasSuffix("/") ? path + name : path + "/" + name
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
  enum Kind {
    /// The one dark button: what goes on.
    case primary
    /// A bordered button in a row of the list.
    case compact
    /// A soft rounded button in the middle of the card.
    case pill
    /// Words alone: what backs out.
    case plain
    /// Part of a sentence, with a chevron after it: it opens a menu.
    case inline
    /// A picture alone.
    case icon
  }

  var kind: Kind = .compact { didSet { refresh() } }
  var dark = false { didSet { refresh() } }
  /// An SF Symbol: before the words, after them on an inline button, alone on an icon button.
  var symbol: String? { didSet { refresh() } }
  override var isEnabled: Bool { didSet { refresh() } }
  private var hovering = false { didSet { refresh() } }
  private var trackingArea: NSTrackingArea?
  /// The words on the button. Kept here: `attributedTitle`, which draws them,
  /// is also what AppKit reads `title` back from.
  private var words = ""

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    isBordered = false
    focusRingType = .none
    wantsLayer = true
    layer?.cornerCurve = .continuous
    setButtonType(.momentaryChange)
    imageHugsTitle = true
    refresh()
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override var title: String {
    get { words }
    set {
      words = newValue
      refresh()
    }
  }

  private var side: CGFloat {
    switch kind {
    case .primary: return 16
    case .compact, .pill: return 12
    case .plain: return 10
    case .inline: return 6
    case .icon: return 0
    }
  }

  private var pictureConfiguration: NSImage.SymbolConfiguration {
    switch kind {
    case .inline: return NSImage.SymbolConfiguration(pointSize: 9, weight: .semibold)
    case .icon: return NSImage.SymbolConfiguration(pointSize: 12, weight: .medium)
    case .primary, .compact, .pill, .plain: return NSImage.SymbolConfiguration(pointSize: 12, weight: .regular)
    }
  }

  private var symbolImage: NSImage? {
    guard let symbol else { return nil }
    return NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
      .withSymbolConfiguration(pictureConfiguration)
  }

  var preferredWidth: CGFloat {
    let text = words.isEmpty ? 0 : NSAttributedString(
      string: words,
      attributes: [.font: RadiusNativeAddProjectDialogStyle.buttonFont]
    ).size().width
    let picture = symbolImage.map { $0.size.width + (words.isEmpty ? 0 : 6) } ?? 0
    return ceil(text) + ceil(picture) + side * 2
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

  override func layout() {
    super.layout()
    // A pill is as round as it is tall.
    if kind == .pill { layer?.cornerRadius = bounds.height / 2 }
  }

  private func refresh() {
    typealias Style = RadiusNativeAddProjectDialogStyle
    let lit = hovering && isEnabled
    var fill = NSColor.clear
    var text = Style.title(dark)
    var radius = Style.controlRadius
    var bordered = false
    switch kind {
    case .primary:
      fill = Style.primary(dark).withAlphaComponent(lit ? 0.88 : 1)
      text = Style.primaryText(dark)
    case .compact:
      fill = lit ? Style.secondaryHover(dark) : Style.secondary(dark)
      radius = 8
      bordered = true
    case .pill:
      fill = lit ? Style.pillHover(dark) : Style.pill(dark)
      radius = bounds.height / 2
    case .plain:
      text = lit ? Style.title(dark) : Style.faint(dark)
    case .inline:
      fill = lit ? Style.selection(dark) : .clear
      radius = 7
    case .icon:
      fill = lit ? Style.selection(dark) : .clear
      text = Style.detail(dark)
      radius = 8
    }
    if !isEnabled {
      text = text.withAlphaComponent(0.45)
      fill = fill.withAlphaComponent(fill.alphaComponent * (kind == .primary ? 0.4 : 0.6))
    }
    layer?.backgroundColor = fill.cgColor
    layer?.cornerRadius = radius
    layer?.borderWidth = bordered ? 1 : 0
    layer?.borderColor = Style.border(dark).cgColor
    let picture = symbolImage
    let leads = picture != nil && !words.isEmpty && kind != .inline
    // AppKit sets a picture hard against the words after it: a space keeps them apart.
    attributedTitle = NSAttributedString(
      string: leads ? " \(words)" : words,
      attributes: [.foregroundColor: text, .font: Style.buttonFont]
    )
    if let picture {
      image = picture
      imagePosition = words.isEmpty ? .imageOnly : kind == .inline ? .imageTrailing : .imageLeading
      contentTintColor = kind == .inline ? text.withAlphaComponent(0.7) : text
    } else {
      image = nil
      imagePosition = .noImage
    }
  }

  // MARK: Tests

  /// What is drawn as the button's words.
  var debugDrawnTitle: String { attributedTitle.string.trimmingCharacters(in: .whitespaces) }
  func debugHover(_ inside: Bool) { hovering = inside }
}

/// A rounded box holding a plain text field, edged like the boxes of the card.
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
    layer?.backgroundColor = Style.box(dark).cgColor
    layer?.borderWidth = 1
    layer?.borderColor = Style.border(dark).cgColor
    field.textColor = Style.title(dark)
    field.placeholderAttributedString = NSAttributedString(
      string: placeholder,
      attributes: [.foregroundColor: Style.faint(dark), .font: Style.bodyFont]
    )
  }
}

/// One Mac in the list: its name and how it is reached, what can be done with
/// it, and under that whatever has to be said about it. One that is already the
/// person's is picked by pressing its row.
@MainActor
private final class RadiusNativeAddProjectMachineRow: NSView {
  static let side: CGFloat = 12
  static let buttonHeight: CGFloat = 26

  let machine: RadiusNativeAddProjectMachine
  var onAction: ((String) -> Void)?
  var onSelect: ((String) -> Void)?
  private let dark: Bool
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

  init(machine: RadiusNativeAddProjectMachine, dark: Bool, index: Int) {
    self.machine = machine
    self.dark = dark
    super.init(frame: .zero)
    typealias Style = RadiusNativeAddProjectDialogStyle
    wantsLayer = true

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
      statusLabel.stringValue = "✓ Added"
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

/// One folder in the list of a Mac's folders: pressing it goes into it.
@MainActor
private final class RadiusNativeAddProjectFolderRow: NSView {
  let name: String
  var onOpen: ((String) -> Void)?
  private let dark: Bool
  private let icon = NSImageView(frame: .zero)
  private let label = RadiusNativeTextField(labelWithString: "")
  private var hovering = false { didSet { refresh() } }
  private var trackingArea: NSTrackingArea?

  override var isFlipped: Bool { true }

  init(name: String, dark: Bool, index: Int) {
    self.name = name
    self.dark = dark
    super.init(frame: .zero)
    typealias Style = RadiusNativeAddProjectDialogStyle
    wantsLayer = true
    icon.image = NSImage(systemSymbolName: "folder", accessibilityDescription: nil)
    icon.symbolConfiguration = NSImage.SymbolConfiguration(pointSize: 13, weight: .regular)
    icon.contentTintColor = Style.detail(dark)
    addSubview(icon)
    label.stringValue = name
    label.font = Style.bodyFont
    label.textColor = Style.title(dark)
    label.lineBreakMode = .byTruncatingMiddle
    addSubview(label)
    setAccessibilityElement(true)
    setAccessibilityRole(.button)
    setAccessibilityLabel(name)
    setAccessibilityIdentifier("radius.add-project.folder.\(index)")
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layout() {
    super.layout()
    icon.frame = CGRect(x: 14, y: floor((bounds.height - 16) / 2), width: 18, height: 16)
    label.frame = CGRect(x: 40, y: floor((bounds.height - 17) / 2), width: max(0, bounds.width - 54), height: 17)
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
  override func mouseDown(with event: NSEvent) {}

  override func mouseUp(with event: NSEvent) {
    guard bounds.contains(convert(event.locationInWindow, from: nil)) else { return }
    onOpen?(name)
  }

  override func accessibilityPerformPress() -> Bool {
    onOpen?(name)
    return true
  }

  private func refresh() {
    layer?.backgroundColor = (hovering ? RadiusNativeAddProjectDialogStyle.selection(dark) : .clear).cgColor
  }
}

@MainActor
final class RadiusNativeAddProjectOverlayView: NSView, NSTextFieldDelegate {
  var onEvent: ((RadiusNativeAddProjectDialogEvent) -> Void)?
  private(set) var request: RadiusNativeAddProjectDialogRequest
  private(set) var place: RadiusNativeAddProjectPlace = .thisMac
  private(set) var face: RadiusNativeAddProjectFace = .project

  private let card = RadiusNativeAddProjectFlippedView(frame: .zero)
  private let titleLabel = RadiusNativeTextField(labelWithString: "")
  private let closeButton = RadiusNativeAddProjectDialogButton(frame: .zero)
  // The question.
  private let placeBox = RadiusNativeAddProjectFlippedView(frame: .zero)
  private let leadLabel = RadiusNativeTextField(labelWithString: "")
  private let placeButton = RadiusNativeAddProjectDialogButton(frame: .zero)
  private let chooseButton = RadiusNativeAddProjectDialogButton(frame: .zero)
  // Adding a Mac.
  private let machinesHeader = RadiusNativeTextField(labelWithString: "")
  private let listBox = RadiusNativeAddProjectFlippedView(frame: .zero)
  private let listScroll = NSScrollView(frame: .zero)
  private let listContent = RadiusNativeAddProjectFlippedView(frame: .zero)
  private let listNote = RadiusNativeTextField(wrappingLabelWithString: "")
  private let targetHeader = RadiusNativeTextField(labelWithString: "")
  private let targetField = RadiusNativeAddProjectField(frame: .zero)
  private let targetButton = RadiusNativeAddProjectDialogButton(frame: .zero)
  // The folders of a Mac.
  private let upButton = RadiusNativeAddProjectDialogButton(frame: .zero)
  private let pathField = RadiusNativeAddProjectField(frame: .zero)
  private let folderBox = RadiusNativeAddProjectFlippedView(frame: .zero)
  private let folderScroll = NSScrollView(frame: .zero)
  private let folderContent = RadiusNativeAddProjectFlippedView(frame: .zero)
  private let folderNote = RadiusNativeTextField(wrappingLabelWithString: "")
  private let noteLabel = RadiusNativeTextField(wrappingLabelWithString: "")
  private let cancelButton = RadiusNativeAddProjectDialogButton(frame: .zero)
  private let primaryButton = RadiusNativeAddProjectDialogButton(frame: .zero)
  private var rows: [RadiusNativeAddProjectMachineRow] = []
  private var folderRows: [RadiusNativeAddProjectFolderRow] = []
  /// The folder whose rows are built, so an update that changes nothing about them leaves them be.
  private var builtFolders: RadiusNativeAddProjectFolders?
  /// The path last put in the field from an answer: what the person types over it is theirs until the next answer.
  private var shownPath: String?
  /// What went wrong is about what was asked for: typing again clears it here.
  private var problemDismissed = false

  override var isFlipped: Bool { true }
  override var acceptsFirstResponder: Bool { true }

  init(request: RadiusNativeAddProjectDialogRequest, frame: CGRect) {
    self.request = request
    super.init(frame: frame)
    if request.source == .otherMac {
      // One of the person's other Macs when there is one; else the way to get one.
      if let first = RadiusNativeAddProjectDialogPresentation.addedMachines(request.machines).first {
        place = .machine(first)
      } else {
        face = .addMac
      }
    }
    wantsLayer = true
    layer?.zPosition = RadiusNativeChromeLayer.overlay
    configure()
    refresh()
    setAccessibilityElement(true)
    setAccessibilityRole(.group)
    setAccessibilityLabel(RadiusNativeAddProjectDialogPresentation.projectTitle)
    setAccessibilityIdentifier("radius.add-project-dialog")
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  /// What is known of the folders on the Mac that is picked.
  private var folders: RadiusNativeAddProjectFolders? {
    guard case let .machine(machine) = place, let folders = request.folders, folders.machine == machine
    else { return nil }
    return folders
  }

  // MARK: Updates

  func update(_ next: RadiusNativeAddProjectDialogRequest) {
    typealias Presentation = RadiusNativeAddProjectDialogPresentation
    let previous = request
    // A new answer is shown again, even after an earlier one was typed past.
    if next.folderError != previous.folderError || next.folders?.error != previous.folders?.error || next.busy {
      problemDismissed = false
    }
    request = next
    if face == .addMac,
      let fresh = Presentation.newlyAdded(previous: previous.machines, next: next.machines)
    {
      // The Mac that was just added is the one the person means: back to the question, with it picked.
      place = .machine(fresh)
      face = .project
    }
    let kept = Presentation.place(place, among: next.machines)
    if kept != place {
      place = kept
      if face == .folders { face = .project }
    }
    refresh()
  }

  private func refresh() {
    typealias Style = RadiusNativeAddProjectDialogStyle
    typealias Presentation = RadiusNativeAddProjectDialogPresentation
    let dark = request.dark
    layer?.backgroundColor = Style.scrim(dark).cgColor
    card.layer?.backgroundColor = Style.background(dark).cgColor
    card.layer?.borderColor = Style.border(dark).cgColor
    card.layer?.shadowOpacity = dark ? 0.36 : 0.18

    let title = Presentation.title(face, place: place)
    titleLabel.stringValue = title
    titleLabel.textColor = Style.title(dark)
    card.setAccessibilityLabel(title)
    closeButton.dark = dark

    for box in [placeBox, listBox, folderBox] {
      box.layer?.backgroundColor = Style.box(dark).cgColor
      box.layer?.borderColor = Style.border(dark).cgColor
    }
    leadLabel.stringValue = Presentation.sourceLead
    leadLabel.textColor = Style.lead(dark)
    placeButton.dark = dark
    placeButton.title = Presentation.placeTitle(place)
    placeButton.setAccessibilityLabel("\(Presentation.sourceLead) \(Presentation.placeTitle(place))")
    chooseButton.dark = dark

    machinesHeader.stringValue = Presentation.machinesHeader
    machinesHeader.textColor = Style.faint(dark)
    listNote.stringValue = request.machinesNote
    listNote.textColor = Style.detail(dark)
    targetHeader.stringValue = Presentation.targetHeader
    targetHeader.textColor = Style.faint(dark)
    targetField.dark = dark
    targetField.placeholder = Presentation.targetPlaceholder
    targetButton.dark = dark
    targetButton.isEnabled = !request.busy

    upButton.dark = dark
    pathField.dark = dark
    cancelButton.dark = dark
    cancelButton.title = face == .project ? Presentation.cancel : Presentation.back
    primaryButton.dark = dark

    refreshFolders()
    if face == .addMac { rebuildRows() }
    needsLayout = true
    layoutSubtreeIfNeeded()
  }

  /// The folders face: the path, the rows, what is said in place of them, and what went wrong.
  private func refreshFolders() {
    typealias Style = RadiusNativeAddProjectDialogStyle
    typealias Presentation = RadiusNativeAddProjectDialogPresentation
    let dark = request.dark
    guard face == .folders, case let .machine(machine) = place else {
      noteLabel.stringValue = ""
      return
    }
    let folders = folders
    pathField.placeholder = Presentation.pathPlaceholder(machine: machine)
    // Each answer puts its folder in the field; between answers the field is the person's.
    if let folders, !folders.loading, folders.error.isEmpty, shownPath != folders.path {
      shownPath = folders.path
      pathField.field.stringValue = folders.path
    }
    let reading = folders?.loading ?? true
    let path = folders?.path ?? ""
    pathField.field.isEnabled = !request.busy
    upButton.isEnabled = !request.busy && !reading && Presentation.parent(of: path) != nil
    primaryButton.isEnabled = !request.busy && !reading
      && (!path.isEmpty || !pathField.field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)

    if builtFolders?.path != folders?.path || builtFolders?.names != folders?.names {
      builtFolders = folders
      folderRows.forEach { $0.removeFromSuperview() }
      folderRows = (folders?.names ?? []).enumerated().map { index, name in
        let row = RadiusNativeAddProjectFolderRow(name: name, dark: dark, index: index)
        row.onOpen = { [weak self] name in self?.open(folder: name) }
        folderContent.addSubview(row)
        return row
      }
      folderScroll.contentView.scroll(to: .zero)
    }
    // While another folder is read, the last one's stay put, dimmed: nothing jumps.
    folderContent.alphaValue = reading || request.busy ? 0.45 : 1
    if folderRows.isEmpty {
      folderNote.stringValue = reading ? Presentation.readingFolders(machine: machine) : Presentation.noFolders
    } else {
      folderNote.stringValue = ""
    }
    folderNote.textColor = Style.faint(dark)

    let problem = [folders?.error ?? "", request.folderError].first { !$0.isEmpty } ?? ""
    if request.busy {
      noteLabel.stringValue = Presentation.checkingFolder
      noteLabel.textColor = Style.detail(dark)
    } else {
      noteLabel.stringValue = problemDismissed ? "" : problem
      noteLabel.textColor = Style.problem(dark)
    }
  }

  private func rebuildRows() {
    rows.forEach { $0.removeFromSuperview() }
    rows = request.machines.enumerated().map { index, machine in
      let row = RadiusNativeAddProjectMachineRow(machine: machine, dark: request.dark, index: index)
      row.onAction = { [weak self] id in self?.onEvent?(.addMachine(id: id)) }
      row.onSelect = { [weak self] machine in self?.choose(.machine(machine)) }
      listContent.addSubview(row)
      return row
    }
  }

  // MARK: Layout

  private func configure() {
    typealias Style = RadiusNativeAddProjectDialogStyle
    typealias Presentation = RadiusNativeAddProjectDialogPresentation
    card.wantsLayer = true
    card.layer?.cornerRadius = Style.cornerRadius
    card.layer?.cornerCurve = .continuous
    card.layer?.borderWidth = 1
    card.layer?.shadowColor = NSColor.black.cgColor
    card.layer?.shadowRadius = 28
    card.layer?.shadowOffset = CGSize(width: 0, height: -12)
    card.setAccessibilityElement(true)
    card.setAccessibilityRole(.group)
    card.setAccessibilityIdentifier("radius.add-project-dialog.card")
    addSubview(card)

    titleLabel.font = Style.titleFont
    titleLabel.lineBreakMode = .byTruncatingMiddle
    titleLabel.setAccessibilityIdentifier("radius.add-project-dialog.title")
    closeButton.kind = .icon
    closeButton.symbol = "xmark"
    closeButton.target = self
    closeButton.action = #selector(closePressed)
    closeButton.setAccessibilityLabel("Close")
    closeButton.setAccessibilityIdentifier("radius.add-project-dialog.close")

    for box in [placeBox, listBox, folderBox] {
      box.wantsLayer = true
      box.layer?.cornerRadius = Style.boxRadius
      box.layer?.cornerCurve = .continuous
      box.layer?.borderWidth = 1
      box.layer?.masksToBounds = true
    }
    leadLabel.font = Style.bodyFont
    placeButton.kind = .inline
    placeButton.symbol = "chevron.down"
    placeButton.target = self
    placeButton.action = #selector(placePressed)
    placeButton.setAccessibilityIdentifier("radius.add-project-dialog.source")
    chooseButton.kind = .pill
    chooseButton.symbol = "folder.badge.plus"
    chooseButton.title = Presentation.chooseFolder
    chooseButton.target = self
    chooseButton.action = #selector(choosePressed)
    chooseButton.setAccessibilityIdentifier("radius.add-project-dialog.choose")
    for view in [leadLabel, placeButton, chooseButton] as [NSView] { placeBox.addSubview(view) }

    machinesHeader.font = Style.smallFont
    targetHeader.font = Style.smallFont
    noteLabel.font = Style.smallFont
    noteLabel.isSelectable = true
    noteLabel.setAccessibilityIdentifier("radius.add-project-dialog.note")
    for (scroll, content, note) in [(listScroll, listContent, listNote), (folderScroll, folderContent, folderNote)] {
      scroll.drawsBackground = false
      scroll.borderType = .noBorder
      scroll.hasVerticalScroller = true
      scroll.autohidesScrollers = true
      // An overlay scroller takes no width from the rows, whatever the system setting.
      scroll.scrollerStyle = .overlay
      scroll.documentView = content
      note.font = Style.bodyFont
      note.alignment = .center
    }
    listScroll.setAccessibilityIdentifier("radius.add-project-dialog.machines")
    listBox.addSubview(listScroll)
    listBox.addSubview(listNote)
    folderScroll.setAccessibilityIdentifier("radius.add-project-dialog.folders")
    folderBox.addSubview(folderScroll)
    folderBox.addSubview(folderNote)

    targetField.field.delegate = self
    targetField.field.setAccessibilityIdentifier("radius.add-project-dialog.target")
    targetField.field.setAccessibilityLabel(Presentation.targetHeader)
    targetButton.kind = .compact
    targetButton.title = "Add"
    targetButton.target = self
    targetButton.action = #selector(targetPressed)
    targetButton.setAccessibilityIdentifier("radius.add-project-dialog.target-add")

    upButton.kind = .icon
    upButton.symbol = "arrow.up"
    upButton.target = self
    upButton.action = #selector(upPressed)
    upButton.setAccessibilityLabel("The folder above")
    upButton.setAccessibilityIdentifier("radius.add-project-dialog.up")
    pathField.field.delegate = self
    pathField.field.setAccessibilityIdentifier("radius.add-project-dialog.folder")

    cancelButton.kind = .plain
    cancelButton.target = self
    cancelButton.action = #selector(cancelPressed)
    cancelButton.setAccessibilityIdentifier("radius.add-project-dialog.cancel")
    primaryButton.kind = .primary
    primaryButton.title = Presentation.useFolder
    primaryButton.target = self
    primaryButton.action = #selector(primaryPressed)
    primaryButton.setAccessibilityIdentifier("radius.add-project-dialog.primary")

    for view in [
      titleLabel, closeButton, placeBox, machinesHeader, listBox, targetHeader, targetField, targetButton,
      upButton, pathField, folderBox, noteLabel, cancelButton, primaryButton,
    ] as [NSView] {
      card.addSubview(view)
    }
    setAccessibilityChildren([card])
  }

  private var contentWidth: CGFloat {
    RadiusNativeAddProjectDialogStyle.width - RadiusNativeAddProjectDialogStyle.padding * 2
  }

  /// Lays the face that is up out top to bottom and returns the card's height.
  /// A list is the part that gives way: it scrolls, so it can be any height.
  @discardableResult
  private func layoutCard(listLimit: CGFloat) -> CGFloat {
    typealias Style = RadiusNativeAddProjectDialogStyle
    typealias Presentation = RadiusNativeAddProjectDialogPresentation
    let x = Style.padding
    let width = contentWidth
    var y = Style.topPadding

    let closeSize: CGFloat = 26
    titleLabel.frame = CGRect(x: x, y: y, width: width - closeSize - 8, height: Style.titleHeight)
    closeButton.frame = CGRect(x: x + width - closeSize + 4, y: y - 1, width: closeSize, height: closeSize)
    y += Style.titleHeight + Style.titleGap

    placeBox.isHidden = face != .project
    for view in [machinesHeader, listBox, targetHeader, targetField, targetButton] as [NSView] {
      view.isHidden = face != .addMac
    }
    for view in [upButton, pathField, folderBox, primaryButton] as [NSView] {
      view.isHidden = face != .folders
    }

    switch face {
    case .project:
      placeBox.frame = CGRect(x: x, y: y, width: width, height: Style.placeBoxHeight)
      // The sentence, as one line in the middle: its words, then the place it is about.
      let leadWidth = ceil(leadLabel.attributedStringValue.size().width) + 2
      let placeWidth = min(placeButton.preferredWidth, width - leadWidth - 32)
      let lineX = floor((width - leadWidth - placeWidth) / 2)
      leadLabel.frame = CGRect(x: lineX, y: 26, width: leadWidth, height: 18)
      // The button's own side margin is the space between the words.
      placeButton.frame = CGRect(x: lineX + leadWidth - 3, y: 23, width: placeWidth, height: 24)
      let chooseWidth = chooseButton.preferredWidth
      chooseButton.frame = CGRect(x: floor((width - chooseWidth) / 2), y: 58, width: chooseWidth, height: 28)
      y += Style.placeBoxHeight

    case .addMac:
      machinesHeader.frame = CGRect(x: x, y: y, width: width, height: 16)
      y += 16 + 7
      var contentHeight: CGFloat = 0
      for row in rows {
        let height = RadiusNativeAddProjectMachineRow.height(for: row.machine, width: width)
        row.frame = CGRect(x: 0, y: contentHeight, width: width, height: height)
        contentHeight += height
      }
      let noteTextHeight = Presentation.textHeight(request.machinesNote, font: Style.bodyFont, width: width - 32)
      let listHeight = rows.isEmpty ? max(Style.rowMinHeight, noteTextHeight + 28) : min(contentHeight, listLimit)
      listBox.frame = CGRect(x: x, y: y, width: width, height: listHeight)
      listScroll.frame = listBox.bounds
      listScroll.isHidden = rows.isEmpty
      listContent.frame = CGRect(x: 0, y: 0, width: width, height: max(contentHeight, listHeight))
      listNote.isHidden = !rows.isEmpty
      listNote.frame = CGRect(x: 16, y: floor((listHeight - noteTextHeight) / 2), width: width - 32, height: noteTextHeight)
      y += listHeight + 14

      targetHeader.frame = CGRect(x: x, y: y, width: width, height: 16)
      y += 16 + 6
      let addWidth = max(64, targetButton.preferredWidth)
      targetField.frame = CGRect(x: x, y: y, width: width - addWidth - 8, height: Style.fieldHeight)
      targetButton.frame = CGRect(x: x + width - addWidth, y: y, width: addWidth, height: Style.fieldHeight)
      y += Style.fieldHeight

    case .folders:
      upButton.frame = CGRect(x: x - 4, y: y, width: Style.fieldHeight, height: Style.fieldHeight)
      let pathX = upButton.frame.maxX + 6
      pathField.frame = CGRect(x: pathX, y: y, width: x + width - pathX, height: Style.fieldHeight)
      y += Style.fieldHeight + 10

      // As tall as it may be, whatever is in it: walking folders does not resize the card.
      let listHeight = listLimit
      let contentHeight = CGFloat(folderRows.count) * Style.folderRowHeight
      for (index, row) in folderRows.enumerated() {
        row.frame = CGRect(x: 0, y: CGFloat(index) * Style.folderRowHeight, width: width, height: Style.folderRowHeight)
      }
      folderBox.frame = CGRect(x: x, y: y, width: width, height: listHeight)
      folderScroll.frame = folderBox.bounds
      folderContent.frame = CGRect(x: 0, y: 0, width: width, height: max(contentHeight, listHeight))
      folderNote.isHidden = folderNote.stringValue.isEmpty
      let noteTextHeight = Presentation.textHeight(folderNote.stringValue, font: Style.bodyFont, width: width - 32)
      folderNote.frame = CGRect(x: 16, y: floor((listHeight - noteTextHeight) / 2), width: width - 32, height: noteTextHeight)
      y += listHeight
    }

    let note = face == .folders ? noteLabel.stringValue : ""
    noteLabel.isHidden = note.isEmpty
    if !note.isEmpty {
      let height = min(Style.noteMaxHeight, Presentation.textHeight(note, font: Style.smallFont, width: width))
      noteLabel.frame = CGRect(x: x, y: y + 8, width: width, height: height)
      y += 8 + height
    }
    y += Style.footerGap

    var trailing = x + width
    if face == .folders {
      let primaryWidth = max(96, primaryButton.preferredWidth)
      primaryButton.frame = CGRect(x: trailing - primaryWidth, y: y, width: primaryWidth, height: Style.buttonHeight)
      trailing = primaryButton.frame.minX - 6
    } else {
      // Words alone have no edge to line up: their last letter sits on the margin.
      trailing += 10
    }
    let cancelWidth = cancelButton.preferredWidth
    cancelButton.frame = CGRect(x: trailing - cancelWidth, y: y, width: cancelWidth, height: Style.buttonHeight)
    y += Style.buttonHeight + Style.bottomPadding
    return y
  }

  override func layout() {
    super.layout()
    typealias Style = RadiusNativeAddProjectDialogStyle
    // The card is never taller than the window: what it has too much of comes out of its list,
    // which scrolls. `fits(in:)` is what makes a list's least height enough.
    let available = bounds.height - Style.outerInset * 2
    var height = layoutCard(listLimit: Style.listMaxHeight)
    if height > available {
      height = layoutCard(listLimit: max(Style.listMinHeight, Style.listMaxHeight - (height - available)))
    }
    let size = CGSize(width: Style.width, height: height)
    // Shown wherever it lands rather than hidden: a card that is up always has its way out.
    let origin = RadiusNativeAddProjectDialogPresentation.cardOrigin(size: size, in: bounds)
      ?? CGPoint(x: floor((bounds.width - size.width) / 2), y: Style.outerInset)
    card.frame = CGRect(origin: origin, size: size)
  }

  /// Whether a window this size has room for the whole card, whichever face it comes to show.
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
      cancelPressed()
      return
    }
    if event.keyCode == 36 || event.keyCode == 76 {
      switch face {
      case .project: choosePressed()
      case .folders: primaryPressed()
      case .addMac: break
      }
      return
    }
    super.keyDown(with: event)
  }

  func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
    if commandSelector == #selector(NSResponder.cancelOperation(_:)) {
      cancelPressed()
      return true
    }
    if commandSelector == #selector(NSResponder.insertNewline(_:)) {
      if control === targetField.field { targetPressed() } else { goToTypedPath() }
      return true
    }
    return false
  }

  func controlTextDidChange(_ notification: Notification) {
    guard let field = notification.object as? NSTextField, field === pathField.field else { return }
    if !problemDismissed, !noteLabel.stringValue.isEmpty, !request.busy { problemDismissed = true }
    refresh()
  }

  private func emit(_ event: RadiusNativeAddProjectDialogEvent) {
    onEvent?(event)
  }

  /// Picks where the folder is. The question is what is shown after.
  func choose(_ next: RadiusNativeAddProjectPlace) {
    place = RadiusNativeAddProjectDialogPresentation.place(next, among: request.machines)
    face = .project
    refresh()
    if window?.firstResponder !== self { window?.makeFirstResponder(self) }
  }

  func showAddMac() {
    face = .addMac
    refresh()
  }

  private func showFolders(of machine: String) {
    face = .folders
    problemDismissed = false
    // What was read of it before is shown at once, and read again: folders change.
    shownPath = nil
    pathField.field.stringValue = ""
    refresh()
    emit(.listFolders(machine: machine, path: folders?.path ?? ""))
  }

  private func open(folder name: String) {
    guard case let .machine(machine) = place, let folders, !folders.loading, !request.busy else { return }
    emit(.listFolders(
      machine: machine,
      path: RadiusNativeAddProjectDialogPresentation.child(of: folders.path, named: name)
    ))
  }

  private func goToTypedPath() {
    guard case let .machine(machine) = place, !request.busy else { return }
    emit(.listFolders(
      machine: machine,
      path: pathField.field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
    ))
  }

  @objc private func closePressed() {
    emit(.cancel)
  }

  /// Backs out one step: from the question that is the card itself, from the other two it is the question.
  @objc private func cancelPressed() {
    if face == .project {
      emit(.cancel)
    } else {
      choose(place)
    }
  }

  @objc private func choosePressed() {
    guard face == .project else { return }
    switch place {
    case .thisMac: emit(.chooseLocalFolder)
    case let .machine(machine): showFolders(of: machine)
    }
  }

  @objc private func upPressed() {
    guard case let .machine(machine) = place, let folders, !folders.loading, !request.busy,
      let above = RadiusNativeAddProjectDialogPresentation.parent(of: folders.path)
    else { return }
    emit(.listFolders(machine: machine, path: above))
  }

  @objc private func primaryPressed() {
    guard face == .folders, primaryButton.isEnabled, case let .machine(machine) = place else { return }
    // What is in the field is what is meant, read or only typed; the main process checks it either way.
    let typed = pathField.field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
    emit(.addRemoteProject(machine: machine, folder: typed.isEmpty ? (folders?.path ?? "") : typed))
  }

  @objc private func targetPressed() {
    guard !request.busy,
      let target = RadiusNativeAddProjectDialogPresentation.usableTarget(targetField.field.stringValue)
    else { return }
    targetField.field.stringValue = ""
    emit(.addTarget(target: target))
  }

  /// The menu on the place: this Mac, the person's other Macs by name, and the way to add one.
  func placeMenu() -> NSMenu {
    typealias Presentation = RadiusNativeAddProjectDialogPresentation
    let menu = NSMenu()
    menu.autoenablesItems = false
    func add(_ title: String, symbol: String, action: Selector, machine: String? = nil, on: Bool = false) {
      let item = NSMenuItem(title: title, action: action, keyEquivalent: "")
      item.target = self
      item.representedObject = machine
      item.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)
      item.state = on ? .on : .off
      menu.addItem(item)
    }
    add(Presentation.thisMacMenu, symbol: "laptopcomputer", action: #selector(thisMacChosen), on: place == .thisMac)
    let machines = Presentation.addedMachines(request.machines)
    if !machines.isEmpty {
      menu.addItem(Self.menuHeader(Presentation.otherMacsMenu))
      for machine in machines {
        add(machine, symbol: "desktopcomputer", action: #selector(machineChosen(_:)), machine: machine, on: place == .machine(machine))
      }
    } else {
      menu.addItem(.separator())
    }
    add(Presentation.addMacMenu, symbol: "plus", action: #selector(addMacChosen))
    return menu
  }

  private static let menuHeaderTag = 1

  /// Words over a group of items: not something to choose.
  private static func menuHeader(_ title: String) -> NSMenuItem {
    let item: NSMenuItem
    if #available(macOS 14.0, *) {
      item = .sectionHeader(title: title)
    } else {
      item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
      item.isEnabled = false
    }
    item.tag = menuHeaderTag
    return item
  }

  @objc private func placePressed() {
    placeMenu().popUp(positioning: nil, at: CGPoint(x: 0, y: placeButton.bounds.height + 4), in: placeButton)
  }

  @objc private func thisMacChosen() { choose(.thisMac) }

  @objc private func machineChosen(_ item: NSMenuItem) {
    guard let machine = item.representedObject as? String else { return }
    choose(.machine(machine))
  }

  @objc private func addMacChosen() { showAddMac() }

  // MARK: Tests

  var debugCardFrame: CGRect { card.frame }
  var debugTitle: String { titleLabel.stringValue }
  var debugPlaceButton: RadiusNativeAddProjectDialogButton { placeButton }
  var debugChooseHidden: Bool { placeBox.isHidden }
  var debugCancelTitle: String { cancelButton.title }
  var debugPrimaryTitle: String { primaryButton.title }
  var debugPrimaryShown: Bool { !primaryButton.isHidden }
  var debugPrimaryEnabled: Bool { primaryButton.isEnabled }
  var debugUpEnabled: Bool { upButton.isEnabled }
  var debugTargetEnabled: Bool { targetButton.isEnabled }
  var debugNote: String { noteLabel.isHidden ? "" : noteLabel.stringValue }
  var debugRowCount: Int { rows.count }
  var debugListFrame: CGRect { face == .folders ? folderBox.frame : listBox.frame }
  var debugFolderNames: [String] { folderRows.map(\.name) }
  var debugFolderNote: String { folderNote.stringValue }
  var debugPath: String { pathField.field.stringValue }
  /// The menu as it reads, top to bottom: a checked item is marked, a header is in brackets.
  var debugMenuTitles: [String] {
    placeMenu().items.map { item in
      if item.isSeparatorItem { return "-" }
      if item.tag == Self.menuHeaderTag { return "[\(item.title)]" }
      return item.state == .on ? "✓ \(item.title)" : item.title
    }
  }
  func debugRowFrame(_ index: Int) -> CGRect { rows[index].frame }
  func debugPressRowAction(_ index: Int) { rows[index].debugPressAction() }
  func debugSelectRow(_ index: Int) { _ = rows[index].accessibilityPerformPress() }
  func debugTypeTarget(_ text: String) { targetField.field.stringValue = text }
  func debugPressTargetAdd() { targetPressed() }
  func debugPressChoose() { choosePressed() }
  func debugPressPrimary() { primaryPressed() }
  func debugPressCancel() { cancelPressed() }
  func debugPressClose() { closePressed() }
  func debugPressUp() { upPressed() }
  func debugOpenFolder(_ index: Int) { _ = folderRows[index].accessibilityPerformPress() }
  func debugTypePath(_ text: String, go: Bool = false) {
    pathField.field.stringValue = text
    controlTextDidChange(Notification(name: NSControl.textDidChangeNotification, object: pathField.field))
    if go { goToTypedPath() }
  }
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
