import AppKit
import Foundation

enum RadiusNativeDownloadsAction: Encodable, Equatable, Sendable {
  case clear
  case open(id: String)
  case showInFolder(id: String)
  case cancel(id: String)
  case pause(id: String)
  case resume(id: String)
  case viewAll
  case popoverClosed

  private enum CodingKeys: String, CodingKey { case type, id }

  func encode(to encoder: Encoder) throws {
    var values = encoder.container(keyedBy: CodingKeys.self)
    switch self {
    case .clear: try values.encode("clear", forKey: .type)
    case .open(let id):
      try values.encode("open", forKey: .type)
      try values.encode(id, forKey: .id)
    case .showInFolder(let id):
      try values.encode("show-in-folder", forKey: .type)
      try values.encode(id, forKey: .id)
    case .cancel(let id):
      try values.encode("cancel", forKey: .type)
      try values.encode(id, forKey: .id)
    case .pause(let id):
      try values.encode("pause", forKey: .type)
      try values.encode(id, forKey: .id)
    case .resume(let id):
      try values.encode("resume", forKey: .type)
      try values.encode(id, forKey: .id)
    case .viewAll: try values.encode("view-all", forKey: .type)
    case .popoverClosed: try values.encode("popover-closed", forKey: .type)
    }
  }
}

struct RadiusNativeDownloadItem: Decodable, Equatable, Sendable {
  let id: String
  let filename: String
  let filePath: String?
  let secondaryText: String
  let status: String
  let progress: Double
  let fileIconDataUrl: String
  let canPause: Bool
  let canResume: Bool
  let canCancel: Bool
  let canOpen: Bool
  let canShowInFolder: Bool

  private enum CodingKeys: String, CodingKey {
    case id, filename, filePath, secondaryText, status, progress, fileIconDataUrl
    case canPause, canResume, canCancel, canOpen, canShowInFolder
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    id = String((try values.decodeIfPresent(String.self, forKey: .id) ?? "").prefix(1_000))
    filename = String(
      (try values.decodeIfPresent(String.self, forKey: .filename) ?? "Unknown file")
        .prefix(4_096)
    )
    filePath = try values.decodeIfPresent(String.self, forKey: .filePath).map {
      String($0.prefix(16_384))
    }
    secondaryText = String(
      (try values.decodeIfPresent(String.self, forKey: .secondaryText) ?? "").prefix(4_096)
    )
    status = String(
      (try values.decodeIfPresent(String.self, forKey: .status) ?? "completed").prefix(128)
    )
    progress = min(1, max(0, try values.decodeIfPresent(Double.self, forKey: .progress) ?? 0))
    fileIconDataUrl = String(
      (try values.decodeIfPresent(String.self, forKey: .fileIconDataUrl) ?? "")
        .prefix(1_000_000)
    )
    canPause = (try values.decodeIfPresent(Bool.self, forKey: .canPause))
      ?? (status == "progressing")
    canResume = (try values.decodeIfPresent(Bool.self, forKey: .canResume))
      ?? (status == "paused")
    canCancel = (try values.decodeIfPresent(Bool.self, forKey: .canCancel))
      ?? (status == "progressing" || status == "paused")
    canOpen = (try values.decodeIfPresent(Bool.self, forKey: .canOpen))
      ?? (status == "completed")
    canShowInFolder = (try values.decodeIfPresent(Bool.self, forKey: .canShowInFolder))
      ?? (status == "completed")
  }
}

struct RadiusNativeDownloadsSnapshot: Decodable, Equatable, Sendable {
  let downloads: [RadiusNativeDownloadItem]

  private enum CodingKeys: String, CodingKey { case downloads }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    downloads = Array(
      (try values.decodeIfPresent([RadiusNativeDownloadItem].self, forKey: .downloads) ?? [])
        .prefix(20)
    )
  }
}

enum RadiusNativeDownloadsPopoverLayout {
  static let width: CGFloat = 268
  static let headerHeight: CGFloat = 44
  static let rowHeight: CGFloat = 40
  static let footerHeight: CGFloat = 34
  static let separatorHeight: CGFloat = 7

  static func contentHeight(downloadCount: Int) -> CGFloat {
    headerHeight
      + CGFloat(max(0, downloadCount)) * rowHeight
      + separatorHeight
      + footerHeight
  }

  static func displayFilename(_ filename: String, maximumLength: Int = 48) -> String {
    guard filename.count > maximumLength else { return filename }
    let suffixCount = max(8, maximumLength / 2)
    let prefixCount = max(8, maximumLength - suffixCount - 1)
    return "\(filename.prefix(prefixCount))…\(filename.suffix(suffixCount))"
  }

  static func draggableFileURL(
    _ filePath: String?,
    fileManager: FileManager = .default
  ) -> URL? {
    guard let filePath, !filePath.isEmpty, (filePath as NSString).isAbsolutePath else {
      return nil
    }
    var isDirectory = ObjCBool(false)
    guard fileManager.fileExists(atPath: filePath, isDirectory: &isDirectory),
      !isDirectory.boolValue
    else { return nil }
    return URL(fileURLWithPath: filePath, isDirectory: false)
  }
}

@MainActor
private final class RadiusNativeDownloadProgressView: NSView {
  var progress = 0.0 { didSet { needsDisplay = true } }

  override func draw(_ dirtyRect: NSRect) {
    super.draw(dirtyRect)
    let lineWidth: CGFloat = 2
    let circle = bounds.insetBy(dx: lineWidth, dy: lineWidth)
    NSColor.separatorColor.withAlphaComponent(0.45).setStroke()
    let track = NSBezierPath(ovalIn: circle)
    track.lineWidth = lineWidth
    track.stroke()
    NSColor.systemBlue.setStroke()
    let arc = NSBezierPath()
    let center = CGPoint(x: bounds.midX, y: bounds.midY)
    arc.appendArc(
      withCenter: center,
      radius: max(0, circle.width / 2),
      startAngle: 90,
      endAngle: 90 - CGFloat(min(1, max(0, progress))) * 360,
      clockwise: true
    )
    arc.lineWidth = lineWidth
    arc.lineCapStyle = .round
    arc.stroke()
  }
}

@MainActor
private final class RadiusNativeDownloadRowView: NSView, NSDraggingSource {
  var onAction: ((RadiusNativeDownloadsAction) -> Void)?
  private let item: RadiusNativeDownloadItem
  private let openButton = NSButton(frame: .zero)
  private let auxiliaryButton = NSButton(frame: .zero)
  private let cancelButton = NSButton(frame: .zero)
  private var trackingAreaRef: NSTrackingArea?
  private var mouseDownPoint = CGPoint.zero
  private var didStartDrag = false
  private var dragImage: NSImage?
  private var hovered = false { didSet { updateHoverPresentation() } }

  override var isFlipped: Bool { true }

  init(item: RadiusNativeDownloadItem) {
    self.item = item
    super.init(frame: CGRect(x: 6, y: 0, width: 256, height: 40))
    wantsLayer = true
    layer?.cornerRadius = 6
    configure()
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func updateTrackingAreas() {
    super.updateTrackingAreas()
    if let trackingAreaRef { removeTrackingArea(trackingAreaRef) }
    let area = NSTrackingArea(
      rect: bounds,
      options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect],
      owner: self,
      userInfo: nil
    )
    addTrackingArea(area)
    trackingAreaRef = area
  }

  override func mouseEntered(with event: NSEvent) { hovered = true }
  override func mouseExited(with event: NSEvent) { hovered = false }

  override func resetCursorRects() {
    super.resetCursorRects()
    if item.canOpen { addCursorRect(bounds, cursor: .pointingHand) }
  }

  override func hitTest(_ point: NSPoint) -> NSView? {
    guard let hitView = super.hitTest(point) else { return nil }
    if isDescendant(hitView, of: openButton)
      || isDescendant(hitView, of: auxiliaryButton)
      || isDescendant(hitView, of: cancelButton)
    {
      return hitView
    }
    return self
  }

  override func mouseDown(with event: NSEvent) {
    mouseDownPoint = convert(event.locationInWindow, from: nil)
    didStartDrag = false
  }

  override func mouseDragged(with event: NSEvent) {
    guard !didStartDrag,
      let fileURL = RadiusNativeDownloadsPopoverLayout.draggableFileURL(item.filePath)
    else { return }
    let currentPoint = convert(event.locationInWindow, from: nil)
    let deltaX = currentPoint.x - mouseDownPoint.x
    let deltaY = currentPoint.y - mouseDownPoint.y
    guard deltaX * deltaX + deltaY * deltaY >= 9 else { return }

    let draggingItem = NSDraggingItem(pasteboardWriter: fileURL as NSURL)
    let image = dragImage ?? NSWorkspace.shared.icon(forFile: fileURL.path)
    draggingItem.setDraggingFrame(
      CGRect(x: currentPoint.x - 16, y: currentPoint.y - 16, width: 32, height: 32),
      contents: image
    )
    didStartDrag = true
    beginDraggingSession(with: [draggingItem], event: event, source: self)
  }

  override func mouseUp(with event: NSEvent) {
    guard !didStartDrag, item.canOpen else { return }
    onAction?(.open(id: item.id))
  }

  func draggingSession(
    _ session: NSDraggingSession,
    sourceOperationMaskFor context: NSDraggingContext
  ) -> NSDragOperation {
    .copy
  }

  private func configure() {
    let iconFrame = CGRect(x: 10, y: 10, width: 20, height: 20)
    if item.status == "progressing" || item.status == "paused" {
      let progressView = RadiusNativeDownloadProgressView(frame: iconFrame)
      progressView.progress = item.progress
      addSubview(progressView)
    } else {
      let icon = NSImageView(frame: iconFrame)
      icon.imageScaling = .scaleProportionallyDown
      icon.image = imageFromDataURL(item.fileIconDataUrl)
        ?? NSImage(systemSymbolName: "arrow.down", accessibilityDescription: nil)
      dragImage = icon.image
      icon.contentTintColor = .secondaryLabelColor
      addSubview(icon)
    }

    let name = RadiusNativeTextField(labelWithString: RadiusNativeDownloadsPopoverLayout.displayFilename(
      item.filename
    ))
    name.frame = CGRect(x: 38, y: 5, width: 158, height: 17)
    name.font = .systemFont(ofSize: 13)
    name.lineBreakMode = .byTruncatingMiddle
    addSubview(name)

    let detail = RadiusNativeTextField(labelWithString: item.secondaryText)
    detail.frame = CGRect(x: 38, y: 22, width: 158, height: 13)
    detail.font = .systemFont(ofSize: 10)
    detail.textColor = .secondaryLabelColor
    detail.lineBreakMode = .byTruncatingTail
    addSubview(detail)

    configureButton(openButton, symbol: "folder", label: "Show in Finder", x: 226)
    openButton.action = #selector(showInFolder)
    openButton.isHidden = true
    openButton.isEnabled = item.canShowInFolder

    if item.canPause || item.canResume {
      configureButton(
        auxiliaryButton,
        symbol: item.canResume ? "play.fill" : "pause.fill",
        label: item.canResume ? "Resume download" : "Pause download",
        x: 202
      )
      auxiliaryButton.action = #selector(pauseOrResume)
      auxiliaryButton.isHidden = !item.canResume
    }
    if item.canCancel {
      configureButton(cancelButton, symbol: "xmark", label: "Cancel download", x: 226)
      cancelButton.action = #selector(cancel)
    }

    setAccessibilityElement(true)
    setAccessibilityRole(item.canOpen ? .button : .group)
    setAccessibilityLabel(item.filename)
    setAccessibilityValue(item.secondaryText)
    setAccessibilityIdentifier("radius.downloads.item.\(item.id)")
  }

  private func configureButton(
    _ button: NSButton,
    symbol: String,
    label: String,
    x: CGFloat
  ) {
    button.frame = CGRect(x: x, y: 7, width: 20, height: 26)
    button.isBordered = false
    button.imagePosition = .imageOnly
    button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: label)?
      .withSymbolConfiguration(.init(pointSize: 11, weight: .medium))
    button.contentTintColor = .secondaryLabelColor
    button.target = self
    button.setAccessibilityLabel(label)
    button.setAccessibilityIdentifier("radius.downloads.\(label.lowercased().replacingOccurrences(of: " ", with: "-"))).\(item.id)")
    addSubview(button)
  }

  private func updateHoverPresentation() {
    layer?.backgroundColor = hovered
      ? NSColor.labelColor.withAlphaComponent(0.06).cgColor
      : NSColor.clear.cgColor
    if item.canOpen || item.canShowInFolder {
      openButton.isHidden = !hovered
    }
    if item.canPause || item.canResume {
      auxiliaryButton.isHidden = !hovered && !item.canResume
    }
  }

  private func imageFromDataURL(_ value: String) -> NSImage? {
    guard let commaIndex = value.firstIndex(of: ",") else { return nil }
    let encoded = String(value[value.index(after: commaIndex)...])
    guard let data = Data(base64Encoded: encoded) else { return nil }
    return NSImage(data: data)
  }

  private func isDescendant(_ view: NSView, of ancestor: NSView) -> Bool {
    var current: NSView? = view
    while let candidate = current {
      if candidate === ancestor { return true }
      current = candidate.superview
    }
    return false
  }

  @objc private func showInFolder() { onAction?(.showInFolder(id: item.id)) }
  @objc private func cancel() { onAction?(.cancel(id: item.id)) }
  @objc private func pauseOrResume() {
    onAction?(item.canResume ? .resume(id: item.id) : .pause(id: item.id))
  }
}

@MainActor
private final class RadiusNativeDownloadsContentView: NSView {
  var onAction: ((RadiusNativeDownloadsAction) -> Void)?
  private(set) var snapshot: RadiusNativeDownloadsSnapshot

  override var isFlipped: Bool { true }

  init(snapshot: RadiusNativeDownloadsSnapshot) {
    self.snapshot = snapshot
    super.init(frame: CGRect(
      x: 0,
      y: 0,
      width: RadiusNativeDownloadsPopoverLayout.width,
      height: RadiusNativeDownloadsPopoverLayout.contentHeight(
        downloadCount: snapshot.downloads.count
      )
    ))
    rebuild()
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  func update(snapshot: RadiusNativeDownloadsSnapshot) {
    self.snapshot = snapshot
    frame.size.height = RadiusNativeDownloadsPopoverLayout.contentHeight(
      downloadCount: snapshot.downloads.count
    )
    rebuild()
  }

  private func rebuild() {
    subviews.forEach { $0.removeFromSuperview() }
    setAccessibilityElement(true)
    setAccessibilityRole(.group)
    setAccessibilityLabel("Recent downloads")
    setAccessibilityIdentifier("radius.downloads.swift")

    let heading = RadiusNativeTextField(labelWithString: "RECENT DOWNLOADS")
    heading.frame = CGRect(x: 14, y: 12, width: 180, height: 16)
    heading.font = .systemFont(ofSize: 11.5, weight: .medium)
    heading.textColor = .secondaryLabelColor
    addSubview(heading)

    let clear = NSButton(title: "Clear", target: self, action: #selector(clearPressed))
    clear.isBordered = false
    clear.font = .systemFont(ofSize: 13)
    clear.sizeToFit()
    clear.frame = CGRect(x: bounds.width - clear.frame.width - 14, y: 8, width: clear.frame.width + 8, height: 24)
    clear.setAccessibilityIdentifier("radius.downloads.clear")
    addSubview(clear)

    var y = RadiusNativeDownloadsPopoverLayout.headerHeight
    for item in snapshot.downloads {
      let row = RadiusNativeDownloadRowView(item: item)
      row.frame.origin.y = y
      row.onAction = { [weak self] action in self?.onAction?(action) }
      addSubview(row)
      y += RadiusNativeDownloadsPopoverLayout.rowHeight
    }

    let separator = NSBox(frame: CGRect(x: 14, y: y + 3, width: bounds.width - 28, height: 1))
    separator.boxType = .separator
    addSubview(separator)
    y += RadiusNativeDownloadsPopoverLayout.separatorHeight

    let footer = NSButton(title: "View all downloads  ↗", target: self, action: #selector(viewAllPressed))
    footer.frame = CGRect(x: 6, y: y, width: bounds.width - 12, height: 30)
    footer.isBordered = false
    footer.alignment = .left
    footer.font = .systemFont(ofSize: 12, weight: .medium)
    footer.setAccessibilityIdentifier("radius.downloads.view-all")
    addSubview(footer)
  }

  @objc private func clearPressed() { onAction?(.clear) }
  @objc private func viewAllPressed() { onAction?(.viewAll) }
}

@MainActor
final class RadiusNativeDownloadsPopoverSession: NSObject, NSPopoverDelegate {
  private weak var sourceView: NSView?
  private let onAction: (RadiusNativeDownloadsAction) -> Void
  private var popover: NSPopover?
  private var content: RadiusNativeDownloadsContentView?
  private var suppressClosedEvent = false

  init(
    snapshot: RadiusNativeDownloadsSnapshot,
    sourceView: NSView,
    onAction: @escaping (RadiusNativeDownloadsAction) -> Void
  ) {
    self.snapshot = snapshot
    self.sourceView = sourceView
    self.onAction = onAction
  }

  private var snapshot: RadiusNativeDownloadsSnapshot

  var isVisible: Bool { popover?.isShown == true }

  func present() -> Bool {
    guard let sourceView, sourceView.window != nil, !sourceView.isHidden else { return false }
    let content = RadiusNativeDownloadsContentView(snapshot: snapshot)
    content.onAction = { [weak self] action in self?.onAction(action) }
    let controller = NSViewController()
    controller.view = content
    controller.preferredContentSize = content.frame.size

    let popover = NSPopover()
    popover.behavior = .transient
    popover.animates = !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    popover.delegate = self
    popover.contentViewController = controller
    self.content = content
    self.popover = popover
    popover.show(relativeTo: sourceView.bounds, of: sourceView,
      preferredEdge: RadiusNativePopoverPlacement.pageEdge(anchorIsFlipped: sourceView.isFlipped))
    return popover.isShown
  }

  func update(_ snapshot: RadiusNativeDownloadsSnapshot) -> Bool {
    guard let popover, popover.isShown, let content else { return false }
    self.snapshot = snapshot
    content.update(snapshot: snapshot)
    popover.contentSize = content.frame.size
    return true
  }

  func dismiss() -> Bool {
    guard let popover, popover.isShown else { return false }
    suppressClosedEvent = true
    popover.close()
    self.popover = nil
    content = nil
    return true
  }

  func popoverDidClose(_ notification: Notification) {
    popover = nil
    content = nil
    if suppressClosedEvent {
      suppressClosedEvent = false
    } else {
      onAction(.popoverClosed)
    }
  }
}
