import AppKit
import Foundation

enum RadiusNativeChooserKind: String, Codable, CaseIterable, Sendable {
  case bluetoothDevice = "bluetooth-device"
  case clientCertificate = "client-certificate"
  case hidDevice = "hid-device"
  case serialPort = "serial-port"
  case usbDevice = "usb-device"
}

struct RadiusNativeChooserDevice: Decodable, Equatable, Sendable {
  let deviceId: String
  let name: String
  let vendorId: Int?
  let productId: Int?
  let serialNumber: String?

  private enum CodingKeys: String, CodingKey {
    case deviceId, name, vendorId, productId, serialNumber
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    deviceId = String(
      (try values.decodeIfPresent(String.self, forKey: .deviceId) ?? "").prefix(4_000)
    )
    name = String(
      (try values.decodeIfPresent(String.self, forKey: .name) ?? "").prefix(1_000)
    )
    vendorId = try values.decodeIfPresent(Int.self, forKey: .vendorId)
    productId = try values.decodeIfPresent(Int.self, forKey: .productId)
    let decodedSerial = String(
      (try values.decodeIfPresent(String.self, forKey: .serialNumber) ?? "").prefix(1_000)
    )
    serialNumber = decodedSerial.isEmpty ? nil : decodedSerial
  }
}

struct RadiusNativeChooserCertificate: Decodable, Equatable, Sendable {
  let certIndex: Int
  let subject: String
  let issuer: String
  let validNotBefore: String
  let validNotAfter: String
  let serialNumber: String
  let fingerprintSha256: String

  private enum CodingKeys: String, CodingKey {
    case certIndex, subject, issuer, validNotBefore, validNotAfter, serialNumber
    case fingerprintSha256
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    certIndex = try values.decode(Int.self, forKey: .certIndex)
    subject = String(
      (try values.decodeIfPresent(String.self, forKey: .subject) ?? "").prefix(2_000)
    )
    issuer = String(
      (try values.decodeIfPresent(String.self, forKey: .issuer) ?? "").prefix(2_000)
    )
    validNotBefore = String(
      (try values.decodeIfPresent(String.self, forKey: .validNotBefore) ?? "").prefix(256)
    )
    validNotAfter = String(
      (try values.decodeIfPresent(String.self, forKey: .validNotAfter) ?? "").prefix(256)
    )
    serialNumber = String(
      (try values.decodeIfPresent(String.self, forKey: .serialNumber) ?? "").prefix(1_000)
    )
    fingerprintSha256 = String(
      (try values.decodeIfPresent(String.self, forKey: .fingerprintSha256) ?? "").prefix(1_000)
    )
  }
}

struct RadiusNativeChooserDialogRequest: Decodable, Equatable, Sendable {
  let kind: RadiusNativeChooserKind
  let origin: String
  let devices: [RadiusNativeChooserDevice]
  let certificates: [RadiusNativeChooserCertificate]
  let host: String
  let port: Int?

  private enum CodingKeys: String, CodingKey {
    case kind, origin, devices, certificates, host, port
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    kind = try values.decode(RadiusNativeChooserKind.self, forKey: .kind)
    origin = String(
      (try values.decodeIfPresent(String.self, forKey: .origin) ?? "").prefix(4_000)
    )
    devices = Array(
      (try values.decodeIfPresent([RadiusNativeChooserDevice].self, forKey: .devices) ?? [])
        .prefix(500)
    )
    certificates = Array(
      (try values.decodeIfPresent(
        [RadiusNativeChooserCertificate].self,
        forKey: .certificates
      ) ?? []).prefix(500)
    )
    host = String(
      (try values.decodeIfPresent(String.self, forKey: .host) ?? "").prefix(1_000)
    )
    port = try values.decodeIfPresent(Int.self, forKey: .port)
  }
}

enum RadiusNativeChooserDialogResponse: Equatable, Sendable, Encodable {
  case cancel
  case selectCertificate(certIndex: Int)
  case selectDevice(deviceId: String)

  private enum CodingKeys: String, CodingKey {
    case action, certIndex, deviceId
  }

  func encode(to encoder: Encoder) throws {
    var values = encoder.container(keyedBy: CodingKeys.self)
    switch self {
    case .cancel:
      try values.encode("cancel", forKey: .action)
    case let .selectCertificate(certIndex):
      try values.encode("select-certificate", forKey: .action)
      try values.encode(certIndex, forKey: .certIndex)
    case let .selectDevice(deviceId):
      try values.encode("select-device", forKey: .action)
      try values.encode(deviceId, forKey: .deviceId)
    }
  }
}

enum RadiusNativeChooserDialogPresentation {
  static let preferredCardSize = CGSize(width: 340, height: 286)
  static let outerInset: CGFloat = 24

  static func cardFrame(in bounds: CGRect) -> CGRect? {
    guard bounds.width >= preferredCardSize.width + outerInset * 2,
      bounds.height >= preferredCardSize.height + outerInset * 2
    else { return nil }
    return CGRect(
      x: floor((bounds.width - preferredCardSize.width) / 2),
      y: floor((bounds.height - preferredCardSize.height) / 2),
      width: preferredCardSize.width,
      height: preferredCardSize.height
    )
  }

  static func displayHost(_ origin: String) -> String {
    let trimmed = origin.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return "this site" }
    return URL(string: trimmed)?.host?.isEmpty == false
      ? URL(string: trimmed)?.host ?? trimmed
      : trimmed
  }

  static func title(kind: RadiusNativeChooserKind, origin: String) -> String {
    let host = displayHost(origin)
    switch kind {
    case .bluetoothDevice: return "\(host) wants to pair"
    case .serialPort: return "\(host) wants to connect to a serial port"
    case .hidDevice: return "\(host) wants to connect to a HID device"
    case .clientCertificate: return "\(host) wants to use a certificate"
    case .usbDevice: return "\(host) wants to connect"
    }
  }

  static func primaryTitle(kind: RadiusNativeChooserKind) -> String {
    switch kind {
    case .bluetoothDevice: return "Pair"
    case .clientCertificate: return "Select"
    case .hidDevice, .serialPort, .usbDevice: return "Connect"
    }
  }

  static func deviceLabel(_ device: RadiusNativeChooserDevice) -> String {
    if !device.name.isEmpty { return device.name }
    if (device.vendorId ?? 0) != 0 || (device.productId ?? 0) != 0 {
      let vendor = String(format: "%04x", (device.vendorId ?? 0) & 0xffff)
      let product = String(format: "%04x", (device.productId ?? 0) & 0xffff)
      return "Unknown Device (\(vendor):\(product))"
    }
    return device.deviceId.isEmpty ? "Unknown Device" : device.deviceId
  }

  static func certificateLabel(
    _ certificate: RadiusNativeChooserCertificate,
    row: Int
  ) -> String {
    if !certificate.subject.isEmpty { return certificate.subject }
    if !certificate.issuer.isEmpty { return certificate.issuer }
    return "Certificate \(row + 1)"
  }
}

@MainActor
private final class RadiusNativeChooserButton: NSButton {
  var primary = false { didSet { refreshStyle() } }

  override var isEnabled: Bool { didSet { refreshStyle() } }

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    isBordered = false
    focusRingType = .none
    wantsLayer = true
    layer?.cornerRadius = frameRect.height / 2
    font = .systemFont(ofSize: 12, weight: .medium)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layout() {
    super.layout()
    layer?.cornerRadius = bounds.height / 2
  }

  func refreshStyle() {
    let background: NSColor
    let foreground: NSColor
    if !isEnabled {
      background = NSColor(srgbRed: 232 / 255, green: 232 / 255, blue: 232 / 255, alpha: 1)
      foreground = NSColor(srgbRed: 155 / 255, green: 155 / 255, blue: 155 / 255, alpha: 1)
    } else if primary {
      background = NSColor(srgbRed: 26 / 255, green: 115 / 255, blue: 232 / 255, alpha: 1)
      foreground = .white
    } else {
      background = NSColor(srgbRed: 218 / 255, green: 232 / 255, blue: 255 / 255, alpha: 1)
      foreground = NSColor(srgbRed: 46 / 255, green: 72 / 255, blue: 122 / 255, alpha: 1)
    }
    layer?.backgroundColor = background.cgColor
    attributedTitle = NSAttributedString(
      string: title,
      attributes: [.foregroundColor: foreground, .font: font as Any]
    )
  }
}

@MainActor
private final class RadiusNativeChooserFlippedView: NSView {
  override var isFlipped: Bool { true }
}

@MainActor
private final class RadiusNativeChooserOverlayView: NSView,
  NSTableViewDataSource,
  NSTableViewDelegate
{
  var onResolve: ((RadiusNativeChooserDialogResponse) -> Void)?
  private var request: RadiusNativeChooserDialogRequest
  private let card = RadiusNativeChooserFlippedView(frame: .zero)
  private let tableView = NSTableView(frame: .zero)
  private let titleLabel = RadiusNativeTextField(labelWithString: "")
  private let statusLabel = RadiusNativeTextField(labelWithString: "")
  private let progressIndicator = NSProgressIndicator(frame: .zero)
  private let primaryButton = RadiusNativeChooserButton(frame: .zero)

  override var isFlipped: Bool { true }
  override var acceptsFirstResponder: Bool { true }

  init(request: RadiusNativeChooserDialogRequest, frame: CGRect) {
    self.request = request
    super.init(frame: frame)
    wantsLayer = true
    layer?.zPosition = RadiusNativeChromeLayer.interaction
    configureCard()
    apply(request, preserveSelection: false)
    setAccessibilityElement(true)
    setAccessibilityRole(.group)
    setAccessibilityLabel(RadiusNativeChooserDialogPresentation.title(
      kind: request.kind,
      origin: request.origin
    ))
    setAccessibilityIdentifier("radius.chooser-dialog.swift")
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layout() {
    super.layout()
    guard let frame = RadiusNativeChooserDialogPresentation.cardFrame(in: bounds) else {
      card.isHidden = true
      return
    }
    card.isHidden = false
    card.frame = frame
  }

  override func mouseDown(with event: NSEvent) {
    let point = convert(event.locationInWindow, from: nil)
    if !card.frame.contains(point) {
      onResolve?(.cancel)
      return
    }
    super.mouseDown(with: event)
  }

  override func keyDown(with event: NSEvent) {
    if event.keyCode == 53 {
      onResolve?(.cancel)
      return
    }
    super.keyDown(with: event)
  }

  func update(_ request: RadiusNativeChooserDialogRequest) {
    apply(request, preserveSelection: true)
  }

  var debugSelectedRow: Int { tableView.selectedRow }
  var debugItemCount: Int { itemCount }
  var debugPrimaryEnabled: Bool { primaryButton.isEnabled }
  var debugCardIsFlipped: Bool { card.isFlipped }

  func debugSelect(row: Int) {
    guard row >= 0, row < itemCount else { return }
    tableView.selectRowIndexes(IndexSet(integer: row), byExtendingSelection: false)
  }

  func debugCommitSelection() { commitSelection() }

  func numberOfRows(in tableView: NSTableView) -> Int { itemCount }

  func tableView(
    _ tableView: NSTableView,
    viewFor tableColumn: NSTableColumn?,
    row: Int
  ) -> NSView? {
    let identifier = NSUserInterfaceItemIdentifier("radius.chooser.item-cell")
    let label: NSTextField
    if let reused = tableView.makeView(withIdentifier: identifier, owner: self) as? NSTextField {
      label = reused
    } else {
      label = RadiusNativeTextField(labelWithString: "")
      label.identifier = identifier
      label.font = .systemFont(ofSize: 11)
      label.textColor = NSColor(srgbRed: 36 / 255, green: 36 / 255, blue: 36 / 255, alpha: 1)
      label.lineBreakMode = .byTruncatingTail
      label.cell?.usesSingleLineMode = true
    }
    label.stringValue = itemLabel(row: row)
    label.setAccessibilityLabel(label.stringValue)
    label.setAccessibilityIdentifier("radius.chooser-dialog.item.\(row)")
    return label
  }

  func tableViewSelectionDidChange(_ notification: Notification) {
    refreshPrimaryEnabled()
  }

  private var itemCount: Int {
    request.kind == .clientCertificate
      ? request.certificates.count
      : request.devices.count
  }

  private func configureCard() {
    card.wantsLayer = true
    card.layer?.backgroundColor = NSColor.white.cgColor
    card.layer?.cornerRadius = 8
    card.layer?.cornerCurve = .continuous
    card.layer?.shadowColor = NSColor.black.cgColor
    card.layer?.shadowOpacity = 0.22
    card.layer?.shadowRadius = 18
    card.layer?.shadowOffset = CGSize(width: 0, height: -2)
    card.setAccessibilityElement(true)
    card.setAccessibilityRole(.group)
    card.setAccessibilityLabel(RadiusNativeChooserDialogPresentation.title(
      kind: request.kind,
      origin: request.origin
    ))
    card.setAccessibilityIdentifier("radius.chooser-dialog.card")
    addSubview(card)

    titleLabel.font = .systemFont(ofSize: 13, weight: .semibold)
    titleLabel.textColor = NSColor(srgbRed: 48 / 255, green: 48 / 255, blue: 48 / 255, alpha: 1)
    titleLabel.lineBreakMode = .byTruncatingTail
    titleLabel.cell?.usesSingleLineMode = true
    titleLabel.frame = CGRect(x: 16, y: 14, width: 308, height: 18)
    titleLabel.setAccessibilityIdentifier("radius.chooser-dialog.title")
    card.addSubview(titleLabel)

    let scrollView = NSScrollView(frame: CGRect(x: 16, y: 43, width: 308, height: 170))
    scrollView.borderType = .lineBorder
    scrollView.hasVerticalScroller = true
    scrollView.autohidesScrollers = true
    scrollView.drawsBackground = true
    scrollView.backgroundColor = .white
    scrollView.setAccessibilityIdentifier("radius.chooser-dialog.items")

    tableView.frame = CGRect(x: 0, y: 0, width: 308, height: 170)
    tableView.headerView = nil
    tableView.dataSource = self
    tableView.delegate = self
    tableView.allowsEmptySelection = true
    tableView.usesAlternatingRowBackgroundColors = true
    tableView.intercellSpacing = .zero
    tableView.rowHeight = 30
    let column = NSTableColumn(identifier: NSUserInterfaceItemIdentifier("radius.chooser.item"))
    column.width = 300
    tableView.addTableColumn(column)
    scrollView.documentView = tableView
    card.addSubview(scrollView)

    let helpIcon = NSImageView(frame: CGRect(x: 17, y: 237, width: 14, height: 14))
    helpIcon.image = NSImage(
      systemSymbolName: "questionmark.circle",
      accessibilityDescription: "Help"
    )
    helpIcon.contentTintColor = NSColor(srgbRed: 85 / 255, green: 85 / 255, blue: 85 / 255, alpha: 1)
    helpIcon.setAccessibilityIdentifier("radius.chooser-dialog.help")
    card.addSubview(helpIcon)

    progressIndicator.frame = CGRect(x: 45, y: 236, width: 14, height: 14)
    progressIndicator.style = .spinning
    progressIndicator.controlSize = .small
    progressIndicator.isDisplayedWhenStopped = false
    progressIndicator.setAccessibilityIdentifier("radius.chooser-dialog.scanning")
    card.addSubview(progressIndicator)

    statusLabel.font = .systemFont(ofSize: 11)
    statusLabel.textColor = NSColor(srgbRed: 90 / 255, green: 90 / 255, blue: 90 / 255, alpha: 1)
    statusLabel.frame = CGRect(x: 63, y: 236, width: 105, height: 16)
    statusLabel.setAccessibilityIdentifier("radius.chooser-dialog.status")
    card.addSubview(statusLabel)

    let cancel = RadiusNativeChooserButton(frame: CGRect(x: 217, y: 231, width: 58, height: 28))
    cancel.title = "Cancel"
    cancel.primary = false
    cancel.target = self
    cancel.action = #selector(cancelPressed)
    cancel.keyEquivalent = "\u{1b}"
    cancel.setAccessibilityIdentifier("radius.chooser-dialog.cancel")
    cancel.refreshStyle()
    card.addSubview(cancel)

    primaryButton.frame = CGRect(x: 282, y: 231, width: 50, height: 28)
    primaryButton.primary = true
    primaryButton.target = self
    primaryButton.action = #selector(primaryPressed)
    primaryButton.setAccessibilityIdentifier("radius.chooser-dialog.primary")
    card.addSubview(primaryButton)
    setAccessibilityChildren([card])
  }

  private func apply(
    _ request: RadiusNativeChooserDialogRequest,
    preserveSelection: Bool
  ) {
    let selection = preserveSelection ? selectedIdentity() : nil
    self.request = request
    let title = RadiusNativeChooserDialogPresentation.title(
      kind: request.kind,
      origin: request.origin
    )
    titleLabel.stringValue = title
    titleLabel.setAccessibilityLabel(title)
    setAccessibilityLabel(title)
    card.setAccessibilityLabel(title)
    primaryButton.title = RadiusNativeChooserDialogPresentation.primaryTitle(kind: request.kind)
    primaryButton.setAccessibilityLabel(primaryButton.title)
    primaryButton.refreshStyle()
    tableView.reloadData()
    if let selection, let row = row(for: selection) {
      tableView.selectRowIndexes(IndexSet(integer: row), byExtendingSelection: false)
    } else {
      tableView.deselectAll(nil)
    }
    if request.kind == .bluetoothDevice {
      statusLabel.stringValue = "Scanning..."
      progressIndicator.startAnimation(nil)
    } else {
      statusLabel.stringValue = ""
      progressIndicator.stopAnimation(nil)
    }
    refreshPrimaryEnabled()
  }

  private enum ItemIdentity: Equatable {
    case certificate(Int)
    case device(String)
  }

  private func selectedIdentity() -> ItemIdentity? {
    let row = tableView.selectedRow
    guard row >= 0, row < itemCount else { return nil }
    if request.kind == .clientCertificate {
      return .certificate(request.certificates[row].certIndex)
    }
    let deviceId = request.devices[row].deviceId
    return deviceId.isEmpty ? nil : .device(deviceId)
  }

  private func row(for identity: ItemIdentity) -> Int? {
    switch identity {
    case let .certificate(certIndex):
      return request.certificates.firstIndex(where: { $0.certIndex == certIndex })
    case let .device(deviceId):
      return request.devices.firstIndex(where: { $0.deviceId == deviceId })
    }
  }

  private func itemLabel(row: Int) -> String {
    guard row >= 0, row < itemCount else { return "" }
    if request.kind == .clientCertificate {
      return RadiusNativeChooserDialogPresentation.certificateLabel(
        request.certificates[row],
        row: row
      )
    }
    return RadiusNativeChooserDialogPresentation.deviceLabel(request.devices[row])
  }

  private func refreshPrimaryEnabled() {
    primaryButton.isEnabled = tableView.selectedRow >= 0 && tableView.selectedRow < itemCount
  }

  @objc private func cancelPressed() {
    onResolve?(.cancel)
  }

  @objc private func primaryPressed() {
    commitSelection()
  }

  private func commitSelection() {
    let row = tableView.selectedRow
    guard row >= 0, row < itemCount else { return }
    if request.kind == .clientCertificate {
      onResolve?(.selectCertificate(certIndex: request.certificates[row].certIndex))
      return
    }
    let deviceId = request.devices[row].deviceId
    onResolve?(deviceId.isEmpty ? .cancel : .selectDevice(deviceId: deviceId))
  }
}

@MainActor
final class RadiusNativeChooserDialogSession {
  let promptId: String
  private weak var rootView: NSView?
  private weak var previousFirstResponder: NSResponder?
  private let onResolve: (RadiusNativeChooserDialogResponse) -> Void
  private var overlay: RadiusNativeChooserOverlayView?
  private var resolved = false

  init(
    promptId: String,
    request: RadiusNativeChooserDialogRequest,
    rootView: NSView,
    overlayFrame: CGRect,
    onResolve: @escaping (RadiusNativeChooserDialogResponse) -> Void
  ) {
    self.promptId = promptId
    self.rootView = rootView
    self.onResolve = onResolve
    let overlay = RadiusNativeChooserOverlayView(request: request, frame: overlayFrame)
    overlay.onResolve = { [weak self] response in self?.resolve(response) }
    self.overlay = overlay
  }

  var isVisible: Bool { overlay?.superview != nil }
  var debugOverlayFrame: CGRect? { overlay?.frame }
  var debugCardFrame: CGRect? {
    overlay.flatMap { RadiusNativeChooserDialogPresentation.cardFrame(in: $0.bounds) }
  }
  var debugItemCount: Int { overlay?.debugItemCount ?? 0 }
  var debugSelectedRow: Int { overlay?.debugSelectedRow ?? -1 }
  var debugPrimaryEnabled: Bool { overlay?.debugPrimaryEnabled ?? false }
  var debugCardIsFlipped: Bool { overlay?.debugCardIsFlipped ?? false }

  func present(beforePresent: () -> Void = {}) -> Bool {
    guard let rootView, let overlay,
      overlay.frame.width > 0,
      overlay.frame.height > 0,
      RadiusNativeChooserDialogPresentation.cardFrame(in: overlay.bounds) != nil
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

  func update(_ request: RadiusNativeChooserDialogRequest) -> Bool {
    guard let overlay, !resolved else { return false }
    overlay.update(request)
    return true
  }

  @discardableResult
  func updateOverlayFrame(_ frame: CGRect) -> Bool {
    guard let overlay else { return false }
    guard RadiusNativeChooserDialogPresentation.cardFrame(
      in: CGRect(origin: .zero, size: frame.size)
    ) != nil else {
      _ = dismiss(notify: .cancel)
      return false
    }
    overlay.frame = frame
    overlay.needsLayout = true
    return true
  }

  @discardableResult
  func dismiss(notify response: RadiusNativeChooserDialogResponse? = nil) -> Bool {
    guard let overlay else { return false }
    self.overlay = nil
    overlay.removeFromSuperview()
    if let previousFirstResponder, previousFirstResponder !== overlay {
      rootView?.window?.makeFirstResponder(previousFirstResponder)
    }
    if let response, !resolved {
      resolved = true
      onResolve(response)
    }
    return true
  }

  func debugSelect(row: Int) { overlay?.debugSelect(row: row) }
  func debugCommitSelection() { overlay?.debugCommitSelection() }

  private func resolve(_ response: RadiusNativeChooserDialogResponse) {
    guard !resolved else { return }
    resolved = true
    _ = dismiss()
    onResolve(response)
  }
}
