import AppKit
import Foundation

enum RadiusNativePermissionKind: String, Codable, CaseIterable, Sendable {
  case geolocation
  case notifications
  case camera
  case microphone
  case displayCapture = "display-capture"
  case clipboardRead = "clipboard-read"
  case localFonts = "local-fonts"
  case windowManagement = "window-management"
  case persistentStorage = "persistent-storage"
  case storageAccess = "storage-access"
  case automaticFullscreen = "automatic-fullscreen"
  case keyboardLock = "keyboard-lock"
  case protocolHandler = "protocol-handler"
  case midiSysex = "midi-sysex"
  case idleDetection = "idle-detection"
  case wakeLockScreen = "wake-lock-screen"
  case sensors
  case backgroundSync = "background-sync"
  case backgroundFetch = "background-fetch"
}

enum RadiusNativePermissionDecision: String, Codable, Sendable {
  case allow
  case notNow = "not-now"
  case dismiss
}

struct RadiusNativePermissionPopoverRequest: Decodable, Equatable, Sendable {
  let sourceTabId: Int?
  let sourceCellId: String?
  let sourcePromptId: String?
  let host: String
  let kind: RadiusNativePermissionKind

  private enum CodingKeys: String, CodingKey {
    case sourceTabId
    case sourceCellId
    case sourcePromptId
    case host
    case kind
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    let decodedSourceTabId = try values.decodeIfPresent(Int.self, forKey: .sourceTabId)
    sourceTabId = decodedSourceTabId.map { $0 > 0 ? $0 : nil } ?? nil
    let decodedSourceCellId = String(
      (try values.decodeIfPresent(String.self, forKey: .sourceCellId) ?? "").prefix(256)
    )
    sourceCellId = decodedSourceCellId.isEmpty ? nil : decodedSourceCellId
    let decodedSourcePromptId = String(
      (try values.decodeIfPresent(String.self, forKey: .sourcePromptId) ?? "").prefix(512)
    )
    sourcePromptId = decodedSourcePromptId.isEmpty ? nil : decodedSourcePromptId
    host = String(
      (try values.decodeIfPresent(String.self, forKey: .host) ?? "")
        .trimmingCharacters(in: .whitespacesAndNewlines)
        .prefix(512)
    )
    kind = try values.decode(RadiusNativePermissionKind.self, forKey: .kind)
  }
}

enum RadiusNativePermissionPopoverPresentation {
  static let width: CGFloat = 250
  static let sidePadding: CGFloat = 14
  static let topPadding: CGFloat = 10
  static let bottomPadding: CGFloat = 10
  static let iconCircleSize: CGFloat = 32
  static let iconLabelGap: CGFloat = 10
  static let labelButtonGap: CGFloat = 12
  static let buttonHeight: CGFloat = 36
  static let buttonGap: CGFloat = 8

  static func hostLabel(_ host: String) -> String {
    let trimmed = host.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.isEmpty ? "This site" : trimmed
  }

  static func title(host: String, kind: RadiusNativePermissionKind) -> String {
    let host = hostLabel(host)
    switch kind {
    case .geolocation: return "Allow \(host) to access your location?"
    case .notifications: return "Allow \(host) to send notifications?"
    case .camera: return "Allow \(host) to use your camera?"
    case .microphone: return "Allow \(host) to use your microphone?"
    case .displayCapture: return "Allow \(host) to share your screen?"
    case .clipboardRead: return "Allow \(host) to read your clipboard?"
    case .localFonts: return "Allow \(host) to use your local fonts?"
    case .windowManagement: return "Allow \(host) to see information about your screens?"
    case .persistentStorage: return "Allow \(host) to store data on this device?"
    case .storageAccess: return "Allow \(host) to access its cookies and site data?"
    case .automaticFullscreen: return "Allow \(host) to enter full screen automatically?"
    case .keyboardLock: return "Allow \(host) to lock your keyboard?"
    case .protocolHandler: return "Allow \(host) to open supported links?"
    case .midiSysex: return "Allow \(host) to access MIDI devices?"
    case .idleDetection: return "Allow \(host) to know when you are active or idle?"
    case .wakeLockScreen: return "Allow \(host) to keep your screen awake?"
    case .sensors: return "Allow \(host) to access motion and light sensors?"
    case .backgroundSync: return "Allow \(host) to finish syncing in the background?"
    case .backgroundFetch: return "Allow \(host) to finish downloads in the background?"
    }
  }

  static func symbolName(kind: RadiusNativePermissionKind) -> String {
    switch kind {
    case .geolocation: "location.fill"
    case .notifications: "bell.fill"
    case .camera: "camera.fill"
    case .microphone: "mic.fill"
    case .displayCapture: "rectangle.on.rectangle"
    case .clipboardRead: "doc.on.clipboard"
    case .localFonts: "textformat"
    case .windowManagement: "macwindow.on.rectangle"
    case .persistentStorage: "internaldrive.fill"
    case .storageAccess: "lock.shield.fill"
    case .automaticFullscreen: "arrow.up.left.and.arrow.down.right"
    case .keyboardLock: "keyboard.fill"
    case .protocolHandler: "link"
    case .midiSysex: "music.note"
    case .idleDetection: "moon.zzz.fill"
    case .wakeLockScreen: "sun.max.fill"
    case .sensors: "dot.radiowaves.left.and.right"
    case .backgroundSync: "arrow.triangle.2.circlepath"
    case .backgroundFetch: "tray.and.arrow.down.fill"
    }
  }
}

@MainActor
private final class RadiusNativePermissionPopoverContentView: NSView {
  override var isFlipped: Bool { true }
}

@MainActor
private final class RadiusNativePermissionPopoverViewController: NSViewController {
  var onDecision: ((RadiusNativePermissionDecision) -> Void)?

  private let request: RadiusNativePermissionPopoverRequest

  init(request: RadiusNativePermissionPopoverRequest) {
    self.request = request
    super.init(nibName: nil, bundle: nil)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func loadView() {
    let content = RadiusNativePermissionPopoverContentView(
      frame: CGRect(x: 0, y: 0, width: RadiusNativePermissionPopoverPresentation.width, height: 110)
    )
    content.setAccessibilityElement(true)
    content.setAccessibilityRole(.group)
    content.setAccessibilityLabel("Permission request")
    content.setAccessibilityIdentifier("radius.permission-popover.swift")
    view = content
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    let metrics = RadiusNativePermissionPopoverPresentation.self
    let labelFont = NSFont.systemFont(ofSize: 14, weight: .regular)
    let labelWidth = metrics.width - metrics.sidePadding * 2 - metrics.iconCircleSize - metrics.iconLabelGap
    let title = metrics.title(host: request.host, kind: request.kind)
    let labelBounds = (title as NSString).boundingRect(
      with: CGSize(width: labelWidth, height: .greatestFiniteMagnitude),
      options: [.usesLineFragmentOrigin, .usesFontLeading],
      attributes: [.font: labelFont]
    )
    let labelHeight = ceil(labelBounds.height)
    let contentBlockHeight = max(metrics.iconCircleSize, labelHeight)
    let buttonY = metrics.topPadding + contentBlockHeight + metrics.labelButtonGap
    let totalHeight = buttonY + metrics.buttonHeight + metrics.bottomPadding
    view.frame = CGRect(x: 0, y: 0, width: metrics.width, height: totalHeight)

    let iconCircle = NSView(frame: CGRect(
      x: metrics.sidePadding,
      y: metrics.topPadding,
      width: metrics.iconCircleSize,
      height: metrics.iconCircleSize
    ))
    iconCircle.wantsLayer = true
    iconCircle.layer?.cornerRadius = metrics.iconCircleSize / 2
    iconCircle.layer?.backgroundColor = NSColor.labelColor.withAlphaComponent(0.10).cgColor
    iconCircle.layer?.masksToBounds = true
    iconCircle.setAccessibilityElement(false)

    let iconSize: CGFloat = 20
    let icon = NSImageView(frame: CGRect(
      x: (metrics.iconCircleSize - iconSize) / 2,
      y: (metrics.iconCircleSize - iconSize) / 2,
      width: iconSize,
      height: iconSize
    ))
    icon.image = NSImage(
      systemSymbolName: metrics.symbolName(kind: request.kind),
      accessibilityDescription: nil
    )?.withSymbolConfiguration(
      .init(pointSize: iconSize - 2, weight: .semibold)
    )
    icon.imageScaling = .scaleProportionallyDown
    icon.contentTintColor = .labelColor
    iconCircle.addSubview(icon)
    view.addSubview(iconCircle)

    let label = RadiusNativeTextField(wrappingLabelWithString: title)
    label.font = labelFont
    label.textColor = .labelColor
    label.lineBreakMode = .byWordWrapping
    label.maximumNumberOfLines = 0
    label.preferredMaxLayoutWidth = labelWidth
    label.frame = CGRect(
      x: metrics.sidePadding + metrics.iconCircleSize + metrics.iconLabelGap,
      y: metrics.topPadding,
      width: labelWidth,
      height: labelHeight
    )
    label.setAccessibilityIdentifier("radius.permission-popover.message")
    view.addSubview(label)

    let firstLineHeight = ceil(labelFont.ascender - labelFont.descender)
    iconCircle.frame.origin.y = metrics.topPadding + max(0, (firstLineHeight - metrics.iconCircleSize) / 2)

    let rowWidth = metrics.width - metrics.sidePadding * 2
    let buttonWidth = (rowWidth - metrics.buttonGap) / 2
    let notNowButton = makeButton(
      title: "Not Now",
      identifier: "radius.permission-popover.not-now",
      fill: NSColor.labelColor.withAlphaComponent(0.10),
      titleColor: .labelColor,
      borderColor: nil,
      action: #selector(notNowClicked)
    )
    notNowButton.keyEquivalent = "\u{1b}"
    notNowButton.frame = CGRect(
      x: metrics.sidePadding,
      y: buttonY,
      width: buttonWidth,
      height: metrics.buttonHeight
    )
    view.addSubview(notNowButton)

    let allowButton = makeButton(
      title: "Allow",
      identifier: "radius.permission-popover.allow",
      fill: .white,
      titleColor: .black,
      borderColor: NSColor.black.withAlphaComponent(0.32),
      action: #selector(allowClicked)
    )
    allowButton.frame = CGRect(
      x: metrics.sidePadding + buttonWidth + metrics.buttonGap,
      y: buttonY,
      width: buttonWidth,
      height: metrics.buttonHeight
    )
    view.addSubview(allowButton)

    let enterCatcher = NSButton(title: "", target: self, action: #selector(allowClicked))
    enterCatcher.keyEquivalent = "\r"
    enterCatcher.frame = CGRect(x: -200, y: -200, width: 1, height: 1)
    view.addSubview(enterCatcher)
  }

  private func makeButton(
    title: String,
    identifier: String,
    fill: NSColor,
    titleColor: NSColor,
    borderColor: NSColor?,
    action: Selector
  ) -> NSButton {
    let button = NSButton(title: title, target: self, action: action)
    button.isBordered = false
    button.wantsLayer = true
    button.layer?.cornerRadius = 6
    button.layer?.backgroundColor = fill.cgColor
    if let borderColor {
      button.layer?.borderWidth = 0.5
      button.layer?.borderColor = borderColor.cgColor
    }
    button.attributedTitle = NSAttributedString(
      string: title,
      attributes: [
        .foregroundColor: titleColor,
        .font: NSFont.systemFont(ofSize: 14, weight: .semibold),
      ]
    )
    button.setAccessibilityIdentifier(identifier)
    button.setAccessibilityLabel(title)
    return button
  }

  @objc private func allowClicked() {
    onDecision?(.allow)
  }

  @objc private func notNowClicked() {
    onDecision?(.notNow)
  }
}

@MainActor
final class RadiusNativePermissionPopoverSession: NSObject, NSPopoverDelegate {
  let promptId: String

  private weak var sourceView: NSView?
  private let request: RadiusNativePermissionPopoverRequest
  private let onResolve: (RadiusNativePermissionDecision) -> Void
  private var popover: NSPopover?
  private var controller: RadiusNativePermissionPopoverViewController?
  private var resolved = false

  init(
    promptId: String,
    request: RadiusNativePermissionPopoverRequest,
    sourceView: NSView,
    onResolve: @escaping (RadiusNativePermissionDecision) -> Void
  ) {
    self.promptId = promptId
    self.request = request
    self.sourceView = sourceView
    self.onResolve = onResolve
  }

  func present() -> Bool {
    guard !resolved, let sourceView, sourceView.window != nil else {
      finish(with: .dismiss, close: false)
      return false
    }
    let controller = RadiusNativePermissionPopoverViewController(request: request)
    controller.onDecision = { [weak self] decision in
      self?.finish(with: decision)
    }
    self.controller = controller

    let popover = NSPopover()
    popover.contentViewController = controller
    popover.behavior = .transient
    popover.animates = true
    popover.delegate = self
    self.popover = popover
    popover.show(relativeTo: sourceView.bounds, of: sourceView,
      preferredEdge: RadiusNativePopoverPlacement.pageEdge(anchorIsFlipped: sourceView.isFlipped))
    return popover.isShown
  }

  @discardableResult
  func dismiss() -> Bool {
    guard !resolved else { return false }
    finish(with: .dismiss)
    return true
  }

  func popoverDidClose(_ notification: Notification) {
    guard !resolved else { return }
    finish(with: .dismiss, close: false)
  }

  private func finish(
    with decision: RadiusNativePermissionDecision,
    close: Bool = true
  ) {
    guard !resolved else { return }
    resolved = true
    if close { popover?.close() }
    onResolve(decision)
    popover = nil
    controller = nil
  }
}
