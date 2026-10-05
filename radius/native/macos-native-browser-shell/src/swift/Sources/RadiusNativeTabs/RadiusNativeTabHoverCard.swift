import AppKit
import Foundation
import ImageIO

enum RadiusNativeTabHoverPreview {
  // Match the renderer transport budget for a 528x336 Retina PNG.
  static let maximumDataURILength = 1_048_576

  static func validatedDataURI(_ value: String?) -> String? {
    guard let value, value.utf8.count <= maximumDataURILength,
      let comma = value.firstIndex(of: ","),
      ["data:image/png;base64", "data:image/jpeg;base64"].contains(value[..<comma].lowercased())
    else { return nil }
    return value
  }

  static func image(_ value: String?) -> CGImage? {
    guard let value = validatedDataURI(value), let comma = value.firstIndex(of: ","),
      let data = Data(base64Encoded: String(value[value.index(after: comma)...])),
      let source = CGImageSourceCreateWithData(data as CFData,
        [kCGImageSourceShouldCache: false] as CFDictionary),
      CGImageSourceGetCount(source) == 1,
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = properties[kCGImagePropertyPixelWidth] as? NSNumber,
      let height = properties[kCGImagePropertyPixelHeight] as? NSNumber,
      (2...2_048).contains(width.intValue), (2...2_048).contains(height.intValue)
    else { return nil }
    // Bound decoded memory as well as transport size. Never load an external URL.
    return CGImageSourceCreateThumbnailAtIndex(source, 0, [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: 528,
    ] as CFDictionary)
  }
}

@MainActor
private final class RadiusNativeTabHoverPreviewView: NSView {
  init(image: CGImage, title: String, frame: CGRect) {
    super.init(frame: frame)
    wantsLayer = true
    layer?.contents = image
    layer?.contentsGravity = .resizeAspectFill
    layer?.cornerRadius = 6
    layer?.masksToBounds = true
    layer?.actions = ["contents": NSNull(), "bounds": NSNull(), "position": NSNull()]
    setAccessibilityElement(true)
    setAccessibilityRole(.image)
    setAccessibilityLabel("Preview of \(title)")
    setAccessibilityIdentifier("radius.tab-hover-card.preview-image")
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

struct RadiusNativeTabHoverCardDiffStats: Decodable, Equatable, Sendable {
  let additions: Int
  let deletions: Int

  private enum CodingKeys: String, CodingKey {
    case additions
    case deletions
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    additions = max(0, try values.decodeIfPresent(Int.self, forKey: .additions) ?? 0)
    deletions = max(0, try values.decodeIfPresent(Int.self, forKey: .deletions) ?? 0)
  }

  var isVisible: Bool { additions > 0 || deletions > 0 }

  init(additions: Int, deletions: Int) {
    self.additions = max(0, additions); self.deletions = max(0, deletions)
  }
}

struct RadiusNativeTabHoverCardPreviewItem: Decodable, Equatable, Sendable {
  let title: String
  let url: String
  let host: String
  let symbolName: String?
  let hostIconName: String?
  let diffStats: RadiusNativeTabHoverCardDiffStats?

  private enum CodingKeys: String, CodingKey {
    case title
    case url
    case host
    case symbolName
    case hostIconName
    case diffStats
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    title = String((try values.decodeIfPresent(String.self, forKey: .title) ?? "").prefix(1_000))
    url = String((try values.decodeIfPresent(String.self, forKey: .url) ?? "").prefix(4_000))
    host = String((try values.decodeIfPresent(String.self, forKey: .host) ?? "").prefix(1_000))
    symbolName = try values.decodeIfPresent(String.self, forKey: .symbolName)
      .map { String($0.prefix(160)) }
    hostIconName = try values.decodeIfPresent(String.self, forKey: .hostIconName)
      .map { String($0.prefix(160)) }
    let decodedStats = try values.decodeIfPresent(
      RadiusNativeTabHoverCardDiffStats.self,
      forKey: .diffStats
    )
    diffStats = decodedStats?.isVisible == true ? decodedStats : nil
  }

  var displayTitle: String {
    let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.isEmpty && diffStats == nil ? "New Tab" : trimmed
  }

  init(title: String, url: String, host: String, symbolName: String?,
       hostIconName: String?, diffStats: RadiusNativeTabHoverCardDiffStats?) {
    self.title = String(title.prefix(1_000)); self.url = String(url.prefix(4_000))
    self.host = String(host.prefix(1_000)); self.symbolName = symbolName
    self.hostIconName = hostIconName; self.diffStats = diffStats
  }
}

struct RadiusNativeTabHoverCardRequest: Decodable, Equatable, Sendable {
  let anchorRect: RadiusNativeBrowserGeometryRect
  let coordinateSpace: String
  let title: String
  let url: String
  let host: String
  let faviconDataUri: String?
  let previewDataUri: String?
  let previewPanes: [RadiusNativeTabHoverPreviewPane]?
  let items: [RadiusNativeTabHoverCardPreviewItem]
  let pinned: Bool
  let showBookmarkAction: Bool
  let bookmarkFilled: Bool
  let placement: String

  private enum CodingKeys: String, CodingKey {
    case anchorRect
    case coordinateSpace
    case title
    case url
    case host
    case faviconDataUri
    case previewDataUri
    case previewPanes
    case items
    case pinned
    case showBookmarkAction
    case bookmarkFilled
    case placement
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    anchorRect = try values.decode(RadiusNativeBrowserGeometryRect.self, forKey: .anchorRect)
    coordinateSpace =
      (try values.decodeIfPresent(String.self, forKey: .coordinateSpace)) == "screen"
      ? "screen" : "view"
    title = String((try values.decodeIfPresent(String.self, forKey: .title) ?? "").prefix(1_000))
    url = String((try values.decodeIfPresent(String.self, forKey: .url) ?? "").prefix(4_000))
    host = String((try values.decodeIfPresent(String.self, forKey: .host) ?? "").prefix(1_000))
    let favicon = try values.decodeIfPresent(String.self, forKey: .faviconDataUri)
    faviconDataUri = favicon.map { String($0.prefix(1_500_000)) }
    previewDataUri = RadiusNativeTabHoverPreview.validatedDataURI(
      try values.decodeIfPresent(String.self, forKey: .previewDataUri))
    previewPanes = RadiusNativeTabHoverPreviewPane.validated(
      try values.decodeIfPresent([RadiusNativeTabHoverPreviewPane].self, forKey: .previewPanes))
    pinned = try values.decodeIfPresent(Bool.self, forKey: .pinned) ?? false
    showBookmarkAction = try values.decodeIfPresent(Bool.self, forKey: .showBookmarkAction) ?? true
    bookmarkFilled = try values.decodeIfPresent(Bool.self, forKey: .bookmarkFilled) ?? false
    placement =
      (try values.decodeIfPresent(String.self, forKey: .placement)) == "right"
      ? "right" : "below"
    let decodedItems = Array(
      (try values.decodeIfPresent([RadiusNativeTabHoverCardPreviewItem].self, forKey: .items) ?? [])
        .prefix(32)
    )
    if decodedItems.isEmpty {
      let fallbackData = try JSONSerialization.data(withJSONObject: [
        "title": title,
        "url": url,
        "host": host,
      ])
      items = [try JSONDecoder().decode(
        RadiusNativeTabHoverCardPreviewItem.self,
        from: fallbackData
      )]
    } else {
      items = decodedItems
    }
  }

  init(
    anchorRect: RadiusNativeBrowserGeometryRect,
    coordinateSpace: String,
    title: String,
    url: String,
    host: String,
    faviconDataUri: String?,
    items: [RadiusNativeTabHoverCardPreviewItem],
    pinned: Bool,
    showBookmarkAction: Bool,
    bookmarkFilled: Bool,
    placement: String,
    previewDataUri: String? = nil,
    previewPanes: [RadiusNativeTabHoverPreviewPane]? = nil
  ) {
    self.anchorRect = anchorRect
    self.coordinateSpace = coordinateSpace
    self.title = title
    self.url = url
    self.host = host
    self.faviconDataUri = faviconDataUri
    self.items = items
    self.pinned = pinned
    self.showBookmarkAction = showBookmarkAction
    self.bookmarkFilled = bookmarkFilled
    self.placement = placement
    self.previewDataUri = RadiusNativeTabHoverPreview.validatedDataURI(previewDataUri)
    self.previewPanes = RadiusNativeTabHoverPreviewPane.validated(previewPanes)
  }
}

struct RadiusNativeTabHoverCardUpdate: Decodable, Equatable, Sendable {
  let title: String
  let url: String
  let host: String
  let faviconDataUri: String?
  let previewDataUri: String?
  let updatesPreview: Bool
  let previewPanes: [RadiusNativeTabHoverPreviewPane]?
  let updatesPreviewPanes: Bool
  let items: [RadiusNativeTabHoverCardPreviewItem]?
  let pinned: Bool?
  let bookmarkFilled: Bool?

  private enum CodingKeys: String, CodingKey {
    case title
    case url
    case host
    case faviconDataUri
    case previewDataUri
    case previewPanes
    case items
    case pinned
    case bookmarkFilled
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    title = String((try values.decodeIfPresent(String.self, forKey: .title) ?? "").prefix(1_000))
    url = String((try values.decodeIfPresent(String.self, forKey: .url) ?? "").prefix(4_000))
    host = String((try values.decodeIfPresent(String.self, forKey: .host) ?? "").prefix(1_000))
    let favicon = try values.decodeIfPresent(String.self, forKey: .faviconDataUri)
    faviconDataUri = favicon.map { String($0.prefix(1_500_000)) }
    updatesPreview = values.contains(.previewDataUri)
    previewDataUri = RadiusNativeTabHoverPreview.validatedDataURI(
      try values.decodeIfPresent(String.self, forKey: .previewDataUri))
    updatesPreviewPanes = values.contains(.previewPanes)
    previewPanes = RadiusNativeTabHoverPreviewPane.validated(
      try values.decodeIfPresent([RadiusNativeTabHoverPreviewPane].self, forKey: .previewPanes))
    items = try values.decodeIfPresent(
      [RadiusNativeTabHoverCardPreviewItem].self,
      forKey: .items
    ).map { Array($0.prefix(32)) }
    pinned = try values.decodeIfPresent(Bool.self, forKey: .pinned)
    bookmarkFilled = try values.decodeIfPresent(Bool.self, forKey: .bookmarkFilled)
  }
}

struct RadiusNativeTabHoverCardEvent: Encodable, Equatable, Sendable {
  let action: String
  let buttonId: String?
  let anchorRect: RadiusNativeBrowserGeometryRect?
}

struct RadiusNativeTabHoverCardActionSpec: Equatable, Sendable {
  let id: String
  let symbolName: String
  let tooltip: String
}

enum RadiusNativeTabHoverCardPresentation {
  // Keep one silhouette while moving between tabs or waiting for a snapshot.
  static let cardWidth: CGFloat = 264
  static let cornerRadius: CGFloat = 9
  static let anchorGap: CGFloat = 6
  static let hostHorizontalInset: CGFloat = 4

  static func actionSpecs(
    pinned: Bool,
    bookmarkFilled: Bool,
    showBookmarkAction: Bool
  ) -> [RadiusNativeTabHoverCardActionSpec] {
    var specs = [
      RadiusNativeTabHoverCardActionSpec(
        id: "pin",
        symbolName: pinned ? "pin.slash" : "pin",
        tooltip: pinned ? "Unpin tab" : "Pin tab"
      )
    ]
    if showBookmarkAction {
      specs.append(
        .init(
          id: "bookmark",
          symbolName: bookmarkFilled ? "bookmark.fill" : "bookmark",
          tooltip: bookmarkFilled ? "Bookmarked" : "Bookmark this page"
        ))
    }
    specs.append(.init(id: "split", symbolName: "rectangle.split.2x1", tooltip: "Split tab"))

    return specs
  }

  static func panelFrame(
    anchorScreenRect: CGRect,
    cardSize: CGSize,
    hostWindowFrame: CGRect,
    placement: String
  ) -> CGRect {
    var x = placement == "right"
      ? anchorScreenRect.maxX + anchorGap
      : anchorScreenRect.midX - cardSize.width / 2
    var y = placement == "right"
      ? anchorScreenRect.maxY - cardSize.height
      : anchorScreenRect.minY - cardSize.height - anchorGap
    let minimumX = hostWindowFrame.minX + hostHorizontalInset
    let maximumX = hostWindowFrame.maxX - cardSize.width - hostHorizontalInset
    x = min(maximumX, max(minimumX, x))
    y = min(hostWindowFrame.maxY - cardSize.height - hostHorizontalInset,
      max(hostWindowFrame.minY + hostHorizontalInset, y))
    return CGRect(origin: CGPoint(x: x, y: y), size: cardSize)
  }
}

@MainActor
private final class RadiusNativeTabHoverCardTooltip {
  private var panel: NSPanel?
  private weak var parentWindow: NSWindow?
  private weak var label: NSTextField?

  func show(text: String, below anchorView: NSView) {
    guard !text.isEmpty, let anchorWindow = anchorView.window else {
      hide()
      return
    }
    let panel = ensurePanel()
    guard let label, let container = panel.contentView else { return }
    label.stringValue = text
    label.frame = CGRect(x: 0, y: 0, width: 4_096, height: 100)
    label.sizeToFit()
    let labelSize = label.frame.size
    let labelWidth = ceil(labelSize.width) + 2
    let labelHeight = ceil(labelSize.height)
    let width = labelWidth + 10
    let height = labelHeight + 8
    let anchorWindowRect = anchorView.convert(anchorView.bounds, to: nil)
    let anchorScreenRect = anchorWindow.convertToScreen(anchorWindowRect)
    let frame = CGRect(
      x: ceil(anchorScreenRect.midX - width / 2),
      y: floor(anchorScreenRect.minY - height - 6),
      width: width,
      height: height
    )
    container.frame = CGRect(origin: .zero, size: frame.size)
    label.frame = CGRect(x: 5, y: 4, width: frame.width - 10, height: frame.height - 8)
    panel.setFrame(frame, display: true)
    if parentWindow !== anchorWindow {
      if let parentWindow { parentWindow.removeChildWindow(panel) }
      anchorWindow.addChildWindow(panel, ordered: .above)
      parentWindow = anchorWindow
    }
    panel.orderFront(nil)
    panel.invalidateShadow()
  }

  func hide() {
    guard let panel else { return }
    if let parentWindow { parentWindow.removeChildWindow(panel) }
    parentWindow = nil
    panel.orderOut(nil)
  }

  private func ensurePanel() -> NSPanel {
    if let panel { return panel }
    let panel = NSPanel(
      contentRect: CGRect(x: 0, y: 0, width: 80, height: 22),
      styleMask: [.borderless, .nonactivatingPanel],
      backing: .buffered,
      defer: false
    )
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.hasShadow = true
    panel.isMovable = false
    panel.becomesKeyOnlyIfNeeded = true
    panel.hidesOnDeactivate = false
    panel.isReleasedWhenClosed = false
    panel.level = .popUpMenu
    panel.collectionBehavior = [.transient, .ignoresCycle, .fullScreenAuxiliary]

    let container = NSView(frame: panel.contentLayoutRect)
    container.autoresizingMask = [.width, .height]
    container.wantsLayer = true
    container.layer?.backgroundColor = NSColor.black.withAlphaComponent(0.92).cgColor
    container.layer?.cornerRadius = 5
    container.layer?.cornerCurve = .continuous
    container.layer?.masksToBounds = true
    let label = RadiusNativeTextField(labelWithString: "")
    label.font = .systemFont(ofSize: 11, weight: .medium)
    label.textColor = .white
    label.alignment = .center
    label.lineBreakMode = .byTruncatingTail
    label.cell?.usesSingleLineMode = true
    container.addSubview(label)
    panel.contentView = container
    self.panel = panel
    self.label = label
    return panel
  }
}

@MainActor
private final class RadiusNativeTabHoverCardActionButton: NSView {
  var onClick: ((String, RadiusNativeBrowserGeometryRect) -> Void)?
  var onHoverChange: ((String, Bool, RadiusNativeBrowserGeometryRect) -> Void)?

  let buttonId: String
  private let tooltipText: String
  private let tooltip: RadiusNativeTabHoverCardTooltip
  private let hoverLayer = CALayer()
  private let iconView = NSImageView(frame: .zero)
  private var trackingAreaRef: NSTrackingArea?
  private var tooltipTimer: Timer?
  private var hovered = false
  private var pressed = false

  init(spec: RadiusNativeTabHoverCardActionSpec, tooltip: RadiusNativeTabHoverCardTooltip) {
    buttonId = spec.id
    tooltipText = spec.tooltip
    self.tooltip = tooltip
    super.init(frame: CGRect(x: 0, y: 0, width: 44, height: 30))
    wantsLayer = true
    hoverLayer.cornerRadius = 8
    hoverLayer.cornerCurve = .continuous
    hoverLayer.actions = ["backgroundColor": NSNull()]
    layer?.addSublayer(hoverLayer)
    iconView.imageScaling = .scaleNone
    iconView.imageAlignment = .alignCenter
    iconView.image = NSImage(
      systemSymbolName: spec.symbolName,
      accessibilityDescription: spec.tooltip
    )?.withSymbolConfiguration(.init(pointSize: 13, weight: .regular))
    addSubview(iconView)
    setAccessibilityElement(true)
    setAccessibilityRole(.button)
    setAccessibilityLabel(spec.tooltip)
    setAccessibilityIdentifier("radius.tab-hover-card.action.\(spec.id)")
    refreshPresentation()
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override var acceptsFirstResponder: Bool { true }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

  override func layout() {
    super.layout()
    hoverLayer.frame = bounds
    iconView.frame = bounds
  }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    refreshPresentation()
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

  override func resetCursorRects() {
    addCursorRect(bounds, cursor: .pointingHand)
  }

  override func mouseEntered(with event: NSEvent) {
    hovered = true
    refreshPresentation()
    onHoverChange?(buttonId, true, electronScreenRect())
    if buttonId != "split" { scheduleTooltip() }
  }

  override func mouseExited(with event: NSEvent) {
    hovered = false
    pressed = false
    refreshPresentation()
    onHoverChange?(buttonId, false, electronScreenRect())
    cancelTooltip()
  }

  override func mouseDown(with event: NSEvent) {
    pressed = true
    refreshPresentation()
    cancelTooltip()
  }

  override func mouseUp(with event: NSEvent) {
    let wasPressed = pressed
    pressed = false
    refreshPresentation()
    guard wasPressed, bounds.contains(convert(event.locationInWindow, from: nil)) else { return }
    onClick?(buttonId, electronScreenRect())
  }

  override func accessibilityPerformPress() -> Bool {
    onClick?(buttonId, electronScreenRect())
    return true
  }

  override func keyDown(with event: NSEvent) {
    if event.keyCode == 36 || event.keyCode == 49 || event.keyCode == 76 {
      _ = accessibilityPerformPress()
    } else { super.keyDown(with: event) }
  }

  func prepareForRemoval() {
    cancelTooltip()
  }

  private func scheduleTooltip() {
    cancelTooltip()
    tooltipTimer = Timer.scheduledTimer(
      timeInterval: 0.35,
      target: self,
      selector: #selector(showTooltipTimerFired),
      userInfo: nil,
      repeats: false
    )
  }

  @objc private func showTooltipTimerFired() {
    tooltipTimer = nil
    guard hovered else { return }
    tooltip.show(text: tooltipText, below: self)
  }

  private func cancelTooltip() {
    tooltipTimer?.invalidate()
    tooltipTimer = nil
    tooltip.hide()
  }

  private func refreshPresentation() {
    effectiveAppearance.performAsCurrentDrawingAppearance {
      let dark = effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
      let fill: NSColor
      if pressed {
        fill = dark ? NSColor.white.withAlphaComponent(0.20) : NSColor.labelColor.withAlphaComponent(0.14)
      } else if hovered {
        fill = dark ? NSColor.white.withAlphaComponent(0.14) : NSColor.labelColor.withAlphaComponent(0.08)
      } else {
        fill = .clear
      }
      hoverLayer.backgroundColor = fill.cgColor
      iconView.contentTintColor = dark
        ? NSColor.white.withAlphaComponent(hovered || pressed ? 0.95 : 0.76)
        : NSColor.labelColor.withAlphaComponent(hovered || pressed ? 0.82 : 0.62)
    }
  }

  private func electronScreenRect() -> RadiusNativeBrowserGeometryRect {
    guard let window else { return .init(x: 0, y: 0, width: 0, height: 0) }
    let screenRect = window.convertToScreen(convert(bounds, to: nil))
    let screenTop = NSScreen.screens.first?.frame.maxY ?? 0
    return .init(
      x: Double(screenRect.minX),
      y: Double(screenTop - screenRect.maxY),
      width: Double(screenRect.width),
      height: Double(screenRect.height)
    )
  }
}

@MainActor
final class RadiusNativeTabHoverCardContentView: NSView {
  var onButtonClick: ((String, RadiusNativeBrowserGeometryRect) -> Void)?
  var onButtonHoverChange: ((String, Bool, RadiusNativeBrowserGeometryRect) -> Void)?
  var onCardHoverChange: ((Bool) -> Void)?

  private var request: RadiusNativeTabHoverCardRequest
  private var previewImage: CGImage?
  private let lastActiveTabID: ([Int]) -> Int?
  private var displayedItems: [RadiusNativeTabHoverCardPreviewItem] = []
  private var trackingAreaRef: NSTrackingArea?
  private var actionButtons: [RadiusNativeTabHoverCardActionButton] = []
  private let tooltip = RadiusNativeTabHoverCardTooltip()
  private let glassBackdrop = RadiusNativeGlassEffectView(
    placement: .detachedPopover, cornerRadius: RadiusNativeTabHoverCardPresentation.cornerRadius)
  private let selectionSurface = RadiusNativeTabSelectionSurface()
  private(set) var preferredSize: CGSize = .zero

  var debugActionButtonIDs: [String] { actionButtons.map(\.buttonId) }

  init(request: RadiusNativeTabHoverCardRequest,
       lastActiveTabID: @escaping ([Int]) -> Int? = { _ in nil }) {
    self.request = request
    self.lastActiveTabID = lastActiveTabID
    previewImage = Self.image(for: request)
    super.init(frame: CGRect(x: 0, y: 0, width: RadiusNativeTabHoverCardPresentation.cardWidth, height: 96))
    wantsLayer = true
    glassBackdrop.frame = bounds
    glassBackdrop.autoresizingMask = [.width, .height]
    addSubview(glassBackdrop)
    // Keep the live material underneath the same raised paint used by selected tabs.
    selectionSurface.frame = bounds
    selectionSurface.autoresizingMask = [.width, .height]
    addSubview(selectionSurface)
    updateGlassPresentation()
    setAccessibilityElement(true)
    setAccessibilityRole(.group)
    setAccessibilityLabel("Tab preview")
    setAccessibilityIdentifier("radius.tab-hover-card.content")
    rebuild()
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override var isFlipped: Bool { true }

  override func layout() {
    super.layout()
    glassBackdrop.frame = bounds
    selectionSurface.frame = bounds
    for button in actionButtons { button.frame.origin.y = bounds.height - 32 }
  }

  func fitViewport(_ size: CGSize) {
    frame.size = CGSize(width: preferredSize.width, height: max(preferredSize.height, size.height))
    needsLayout = true
    layoutSubtreeIfNeeded()
  }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    updateGlassPresentation()
  }

  private func updateGlassPresentation() {
    selectionSurface.configure(
      selected: true,
      dark: isDark(),
      cornerRadius: RadiusNativeTabHoverCardPresentation.cornerRadius,
      appearance: .radiusDefaults
    )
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

  override func resetCursorRects() {
    addCursorRect(bounds, cursor: .arrow)
  }

  override func mouseEntered(with event: NSEvent) {
    onCardHoverChange?(true)
  }

  override func mouseExited(with event: NSEvent) {
    onCardHoverChange?(false)
    tooltip.hide()
  }

  func prepareForRemoval() {
    for button in actionButtons { button.prepareForRemoval() }
    tooltip.hide()
  }

  func apply(_ request: RadiusNativeTabHoverCardRequest) {
    if self.request.previewDataUri != request.previewDataUri || self.request.previewPanes != request.previewPanes {
      previewImage = Self.image(for: request)
    }
    self.request = request
    rebuild()
  }

  private static func image(for request: RadiusNativeTabHoverCardRequest) -> CGImage? {
    if let panes = request.previewPanes { return RadiusNativeTabHoverSplitPreview.image(panes) }
    return RadiusNativeTabHoverPreview.image(request.previewDataUri)
  }

  func apply(_ update: RadiusNativeTabHoverCardUpdate) {
    apply(RadiusNativeTabHoverCardRequest(
      anchorRect: request.anchorRect,
      coordinateSpace: request.coordinateSpace,
      title: update.title,
      url: update.url,
      host: update.host,
      faviconDataUri: update.faviconDataUri,
      items: update.items ?? request.items,
      pinned: update.pinned ?? request.pinned,
      showBookmarkAction: request.showBookmarkAction,
      bookmarkFilled: update.bookmarkFilled ?? request.bookmarkFilled,
      placement: request.placement,
      previewDataUri: update.updatesPreview || update.url != request.url
        ? update.previewDataUri : request.previewDataUri,
      previewPanes: update.updatesPreviewPanes || update.url != request.url
        ? update.previewPanes : request.previewPanes
    ))
  }

  @discardableResult
  func refreshSelection() -> Bool {
    guard currentDisplayItems != displayedItems else { return false }
    rebuild()
    return true
  }

  private var currentDisplayItems: [RadiusNativeTabHoverCardPreviewItem] {
    RadiusNativeTabHoverSelection.displayItems(for: request,
      lastActiveTabID: lastActiveTabID(request.previewPanes?.map(\.tabId) ?? []))
  }

  private func rebuild() {
    displayedItems = currentDisplayItems
    for button in actionButtons { button.prepareForRemoval() }
    actionButtons.removeAll()
    subviews.filter { $0 !== glassBackdrop && $0 !== selectionSurface }
      .forEach { $0.removeFromSuperview() }

    let cardWidth = RadiusNativeTabHoverCardPresentation.cardWidth
    frame.size.width = cardWidth
    let sidePadding: CGFloat = 12
    let titleWidth = cardWidth - sidePadding * 2
    let titleMaximumHeight: CGFloat = 30
    let titleHostGap: CGFloat = 1
    let hostHeight: CGFloat = 14
    let diffHeight: CGFloat = 16
    let itemToSeparatorGap: CGFloat = 7
    let separatorToNextItemGap: CGFloat = 6
    let rowToButtonsGap: CGFloat = 12
    var cursorY: CGFloat = 11

    if let previewImage {
      let previewWidth = cardWidth - 12
      let imageView = RadiusNativeTabHoverPreviewView(image: previewImage,
        title: request.previewPanes?.map(\.title).joined(separator: ", ")
          ?? (request.title.isEmpty ? "tab" : request.title),
        frame: CGRect(x: 6, y: 6, width: previewWidth, height: previewWidth * 168 / 264))
      addSubview(imageView)
      cursorY = imageView.frame.maxY + 10
    }

    for (index, item) in displayedItems.enumerated() {
      if let stats = item.diffStats {
        var nextX = sidePadding
        if stats.additions > 0 {
          let label = makeLabel(
            text: "+\(stats.additions)",
            font: .systemFont(ofSize: 12, weight: .semibold),
            color: diffColor(addition: true),
            singleLine: true
          )
          label.frame = CGRect(x: nextX, y: cursorY, width: titleWidth, height: diffHeight)
          let width = min(titleWidth, ceil(label.fittingSize.width))
          label.frame.size.width = width
          addSubview(label)
          nextX += width + 7
        }
        if stats.deletions > 0 {
          let label = makeLabel(
            text: "-\(stats.deletions)",
            font: .systemFont(ofSize: 12, weight: .semibold),
            color: diffColor(addition: false),
            singleLine: true
          )
          let available = max(0, sidePadding + titleWidth - nextX)
          label.frame = CGRect(
            x: nextX,
            y: cursorY,
            width: min(available, ceil(label.fittingSize.width)),
            height: diffHeight
          )
          addSubview(label)
        }
        cursorY += diffHeight
        cursorY = appendSeparatorIfNeeded(
          after: index,
          itemCount: displayedItems.count,
          cursorY: cursorY,
          sidePadding: sidePadding,
          itemGap: itemToSeparatorGap,
          nextGap: separatorToNextItemGap,
          finalGap: rowToButtonsGap
        )
        continue
      }

      var textX = sidePadding
      var textWidth = titleWidth
      if let symbolName = item.symbolName,
        let image = NSImage(systemSymbolName: symbolName, accessibilityDescription: nil)?
          .withSymbolConfiguration(.init(pointSize: 12, weight: .medium))
      {
        let icon = NSImageView(frame: CGRect(x: sidePadding, y: cursorY + 1, width: 14, height: 14))
        icon.imageScaling = .scaleNone
        icon.imageAlignment = .alignCenter
        icon.image = image
        icon.contentTintColor = .secondaryLabelColor
        addSubview(icon)
        textX += 20
        textWidth -= 20
      }

      let title = makeLabel(
        text: item.displayTitle,
        font: .systemFont(ofSize: 12, weight: .semibold),
        color: .labelColor,
        singleLine: false
      )
      title.maximumNumberOfLines = 2
      title.preferredMaxLayoutWidth = textWidth
      let naturalHeight = max(15, min(titleMaximumHeight, ceil(title.intrinsicContentSize.height)))
      title.frame = CGRect(x: textX, y: cursorY, width: textWidth, height: naturalHeight)
      addSubview(title)
      // One- and two-line titles share the same host/action baseline.
      cursorY += titleMaximumHeight + titleHostGap

      var hostX = textX
      var hostWidth = textWidth
      if item.hostIconName == "git-branch" {
        let icon = NSImageView(frame: CGRect(x: hostX, y: cursorY + 1, width: 12, height: 12))
        icon.imageScaling = .scaleNone
        icon.imageAlignment = .alignCenter
        icon.image = Self.gitBranchImage()
        icon.contentTintColor = .secondaryLabelColor
        addSubview(icon)
        hostX += 16
        hostWidth -= 16
      }
      let host = makeLabel(
        text: item.host,
        font: .systemFont(ofSize: 11, weight: .regular),
        color: .secondaryLabelColor,
        singleLine: true
      )
      host.frame = CGRect(x: hostX, y: cursorY, width: max(0, hostWidth), height: hostHeight)
      addSubview(host)
      cursorY += hostHeight
      cursorY = appendSeparatorIfNeeded(
        after: index,
        itemCount: displayedItems.count,
        cursorY: cursorY,
        sidePadding: sidePadding,
        itemGap: itemToSeparatorGap,
        nextGap: separatorToNextItemGap,
        finalGap: rowToButtonsGap
      )
    }

    let specs = RadiusNativeTabHoverCardPresentation.actionSpecs(
      pinned: request.pinned,
      bookmarkFilled: request.bookmarkFilled,
      showBookmarkAction: request.showBookmarkAction
    )
    let buttonsSidePadding: CGFloat = 2
    let buttonHeight: CGFloat = 30
    let buttonWidth = (cardWidth - buttonsSidePadding * 2) / CGFloat(max(1, specs.count))
    for (index, spec) in specs.enumerated() {
      let button = RadiusNativeTabHoverCardActionButton(spec: spec, tooltip: tooltip)
      button.frame = CGRect(
        x: buttonsSidePadding + CGFloat(index) * buttonWidth,
        y: cursorY,
        width: buttonWidth,
        height: buttonHeight
      )
      button.onClick = { [weak self] in self?.onButtonClick?($0, $1) }
      button.onHoverChange = { [weak self] in self?.onButtonHoverChange?($0, $1, $2) }
      addSubview(button)
      actionButtons.append(button)
    }
    cursorY += buttonHeight + 2
    preferredSize = CGSize(width: cardWidth, height: cursorY)
    frame.size = preferredSize
    setAccessibilityChildren(subviews.filter { $0 !== glassBackdrop && $0 !== selectionSurface })
    needsLayout = true
  }

  private func appendSeparatorIfNeeded(
    after index: Int,
    itemCount: Int,
    cursorY: CGFloat,
    sidePadding: CGFloat,
    itemGap: CGFloat,
    nextGap: CGFloat,
    finalGap: CGFloat
  ) -> CGFloat {
    guard index + 1 < itemCount else { return cursorY + finalGap }
    let separatorY = cursorY + itemGap
    let separator = NSView(
      frame: CGRect(
        x: sidePadding,
        y: separatorY,
        width: bounds.width - sidePadding * 2,
        height: 1
      ))
    separator.wantsLayer = true
    separator.layer?.backgroundColor = NSColor.separatorColor.withAlphaComponent(0.08).cgColor
    addSubview(separator)
    return separatorY + 1 + nextGap
  }

  private func makeLabel(
    text: String,
    font: NSFont,
    color: NSColor,
    singleLine: Bool
  ) -> NSTextField {
    let label = RadiusNativeTextField(labelWithString: text)
    label.font = font
    label.textColor = color
    label.lineBreakMode = .byTruncatingTail
    label.cell?.usesSingleLineMode = singleLine
    label.cell?.wraps = !singleLine
    return label
  }

  private func isDark() -> Bool {
    effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
  }

  private func diffColor(addition: Bool) -> NSColor {
    let color: NSColor = addition ? .systemGreen : .systemRed
    return isDark() ? color : color.withAlphaComponent(0.95)
  }

  private static func gitBranchImage() -> NSImage {
    let image = NSImage(size: CGSize(width: 12, height: 12), flipped: false) { rect in
      let scale = min(rect.width, rect.height) / 24
      let originX = rect.minX + (rect.width - 24 * scale) / 2
      let originY = rect.minY + (rect.height - 24 * scale) / 2
      func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
        CGPoint(x: originX + x * scale, y: originY + (24 - y) * scale)
      }
      let path = NSBezierPath()
      path.lineWidth = 1.8 * scale
      path.lineCapStyle = .round
      path.lineJoinStyle = .round
      path.move(to: point(6, 3))
      path.line(to: point(6, 15))
      path.appendOval(in: CGRect(x: originX + 15 * scale, y: originY + 15 * scale, width: 6 * scale, height: 6 * scale))
      path.appendOval(in: CGRect(x: originX + 3 * scale, y: originY + 3 * scale, width: 6 * scale, height: 6 * scale))
      path.move(to: point(18, 9))
      path.curve(to: point(9, 18), controlPoint1: point(18, 13.9706), controlPoint2: point(13.9706, 18))
      NSColor.black.setStroke()
      path.stroke()
      return true
    }
    image.isTemplate = true
    return image
  }
}

@MainActor
final class RadiusNativeTabHoverCardSession {
  let promptId: String

  private weak var sourceView: NSView?
  private var request: RadiusNativeTabHoverCardRequest
  private var onEvent: (RadiusNativeTabHoverCardEvent) -> Void
  private var panel: NSPanel?
  private var contentView: RadiusNativeTabHoverCardContentView?
  private var scrollView: NSScrollView?
  private let motionClock: RadiusRowAnimationClock
  private let reducedMotion: () -> Bool
  private let lastActiveTabID: ([Int]) -> Int?
  private var fromFrame: CGRect = .zero
  private var targetFrame: CGRect = .zero
  private var motionElapsed: Double = 0

  var debugIsPresented: Bool { panel?.isVisible == true && panel?.parent != nil }
  var debugPanelFrame: CGRect? { panel?.frame }
  var debugIsGliding: Bool { motionClock.contains(self) }
  var debugActionButtonIDs: [String] { contentView?.debugActionButtonIDs ?? [] }

  init(
    promptId: String,
    request: RadiusNativeTabHoverCardRequest,
    sourceView: NSView,
    motionClock: RadiusRowAnimationClock? = nil,
    reducedMotion: @escaping () -> Bool = { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion },
    lastActiveTabID: @escaping ([Int]) -> Int? = { _ in nil },
    onEvent: @escaping (RadiusNativeTabHoverCardEvent) -> Void
  ) {
    self.promptId = promptId
    self.request = request
    self.sourceView = sourceView
    self.motionClock = motionClock ?? RadiusRowAnimationClock()
    self.reducedMotion = reducedMotion
    self.lastActiveTabID = lastActiveTabID
    self.onEvent = onEvent
  }

  func present() -> Bool {
    guard let sourceView, let parentWindow = sourceView.window,
      parentWindow.frame.width >= RadiusNativeTabHoverCardPresentation.cardWidth + 8,
      parentWindow.contentLayoutRect.height >= 48 else { return false }
    if let contentView, let panel {
      panel.appearance = sourceView.effectiveAppearance
      contentView.appearance = sourceView.effectiveAppearance
      reposition(panel: panel, contentView: contentView, parentWindow: parentWindow)
      panel.orderFront(nil)
      return true
    }

    let contentView = RadiusNativeTabHoverCardContentView(request: request, lastActiveTabID: lastActiveTabID)
    contentView.appearance = sourceView.effectiveAppearance
    contentView.onButtonClick = { [weak self] buttonId, anchorRect in
      self?.emit(action: "button-click", buttonId: buttonId, anchorRect: anchorRect)
    }
    contentView.onButtonHoverChange = { [weak self] buttonId, hovered, anchorRect in
      self?.emit(
        action: hovered ? "button-hover-enter" : "button-hover-leave",
        buttonId: buttonId,
        anchorRect: anchorRect
      )
    }
    contentView.onCardHoverChange = { [weak self] hovered in
      self?.emit(action: hovered ? "card-hover-enter" : "card-hover-leave")
    }

    let panel = NSPanel(
      contentRect: CGRect(origin: .zero, size: contentView.frame.size),
      styleMask: [.borderless, .nonactivatingPanel],
      backing: .buffered,
      defer: false
    )
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.hasShadow = true
    panel.isMovable = false
    panel.isMovableByWindowBackground = false
    // A nonactivating panel still needs to own mouse movement. Otherwise the
    // key browser window can keep updating the live page beneath this preview.
    panel.acceptsMouseMovedEvents = true
    panel.becomesKeyOnlyIfNeeded = true
    panel.hidesOnDeactivate = false
    panel.isReleasedWhenClosed = false
    panel.level = .popUpMenu
    panel.collectionBehavior = [.transient, .ignoresCycle, .fullScreenAuxiliary]
    let scroll = NSScrollView(frame: contentView.frame)
    scroll.drawsBackground = false
    scroll.borderType = .noBorder
    // Preview updates can outgrow the panel during its size glide. Autohiding
    // still flashes a scroller in that interval, so never install one here.
    // Keep NSScrollView's scrolling for cards taller than the available window.
    scroll.hasVerticalScroller = false
    scroll.autohidesScrollers = false
    scroll.hasHorizontalScroller = false
    scroll.documentView = contentView
    panel.contentView = scroll
    panel.appearance = sourceView.effectiveAppearance
    self.panel = panel
    self.contentView = contentView
    self.scrollView = scroll
    reposition(panel: panel, contentView: contentView, parentWindow: parentWindow)
    parentWindow.addChildWindow(panel, ordered: .above)
    panel.orderFront(nil)
    panel.invalidateShadow()
    return true
  }

  func update(_ update: RadiusNativeTabHoverCardUpdate) -> Bool {
    guard let panel, let contentView, let parentWindow = sourceView?.window else { return false }
    contentView.apply(update)
    panel.appearance = sourceView?.effectiveAppearance
    contentView.appearance = sourceView?.effectiveAppearance
    reposition(panel: panel, contentView: contentView, parentWindow: parentWindow, animated: true)
    panel.invalidateShadow()
    return true
  }

  func refreshSelection() {
    guard let panel, let contentView, let parentWindow = sourceView?.window,
      contentView.refreshSelection() else { return }
    reposition(panel: panel, contentView: contentView, parentWindow: parentWindow, animated: true)
  }

  func replace(with request: RadiusNativeTabHoverCardRequest,
               eventHandler: ((RadiusNativeTabHoverCardEvent) -> Void)? = nil) -> Bool {
    guard let panel, let contentView, let parentWindow = sourceView?.window else { return false }
    if let eventHandler { onEvent = eventHandler }
    self.request = request
    contentView.apply(request)
    panel.appearance = sourceView?.effectiveAppearance
    contentView.appearance = sourceView?.effectiveAppearance
    scrollView?.contentView.scroll(to: .zero)
    reposition(panel: panel, contentView: contentView, parentWindow: parentWindow, animated: true)
    panel.orderFront(nil)
    panel.invalidateShadow()
    return true
  }

  @discardableResult
  func dismiss() -> Bool {
    motionClock.stop(self)
    guard let panel else { return false }
    contentView?.prepareForRemoval()
    if let parent = panel.parent { parent.removeChildWindow(panel) }
    panel.orderOut(nil)
    panel.close()
    self.panel = nil
    contentView = nil
    scrollView = nil
    return true
  }

  private func reposition(
    panel: NSPanel,
    contentView: RadiusNativeTabHoverCardContentView,
    parentWindow: NSWindow,
    animated: Bool = false
  ) {
    guard let sourceView else { return }
    let rawAnchor = request.anchorRect.cgRect
    let anchorScreenRect: CGRect
    if request.coordinateSpace == "screen" {
      let screenTop = NSScreen.screens.first?.frame.maxY ?? 0
      anchorScreenRect = CGRect(
        x: rawAnchor.minX,
        y: screenTop - rawAnchor.minY - rawAnchor.height,
        width: rawAnchor.width,
        height: rawAnchor.height
      )
    } else {
      var localAnchor = rawAnchor
      if !sourceView.isFlipped {
        localAnchor.origin.y = sourceView.bounds.height - rawAnchor.minY - rawAnchor.height
      }
      anchorScreenRect = parentWindow.convertToScreen(sourceView.convert(localAnchor, to: nil))
    }
    let effectiveAnchor: CGRect
    if anchorScreenRect.isEmpty {
      let fallbackAnchor = CGRect(
        x: sourceView.bounds.midX - 1,
        y: sourceView.bounds.midY - 1,
        width: 2,
        height: 2
      )
      effectiveAnchor = parentWindow.convertToScreen(sourceView.convert(fallbackAnchor, to: nil))
    } else {
      effectiveAnchor = anchorScreenRect
    }
    let frame = RadiusNativeTabHoverCardPresentation.panelFrame(
      anchorScreenRect: effectiveAnchor,
      cardSize: CGSize(width: contentView.preferredSize.width,
        height: min(contentView.preferredSize.height, max(40, parentWindow.contentLayoutRect.height - 8))),
      hostWindowFrame: parentWindow.frame,
      placement: request.placement
    )
    guard animated, panel.isVisible, !reducedMotion() else {
      motionClock.stop(self)
      targetFrame = frame
      paintFrame(frame)
      return
    }
    // A metadata refresh must not restart an in-flight glide to the same anchor.
    if targetFrame == frame, motionClock.contains(self) {
      paintFrame(panel.frame)
      return
    }
    motionClock.stop(self)
    fromFrame = panel.frame
    targetFrame = frame
    motionElapsed = 0
    guard fromFrame != targetFrame,
      motionClock.start(self, view: sourceView, tick: { [weak self] delta in
        self?.advance(by: delta)
      }) else { paintFrame(frame); return }
    paintFrame(fromFrame)
  }

  private func advance(by delta: Double) {
    motionElapsed += delta
    let duration = RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000
    let t = min(1, motionElapsed / duration)
    guard !reducedMotion(), t < 1 - 0.000000001 else {
      motionClock.stop(self)
      paintFrame(targetFrame)
      return
    }
    // Match the finite cubic ease of the sidebar's selection glide.
    let p = CGFloat(1 - pow(1 - t, 3))
    paintFrame(CGRect(
      x: fromFrame.minX + (targetFrame.minX - fromFrame.minX) * p,
      y: fromFrame.minY + (targetFrame.minY - fromFrame.minY) * p,
      width: fromFrame.width + (targetFrame.width - fromFrame.width) * p,
      height: fromFrame.height + (targetFrame.height - fromFrame.height) * p
    ))
  }

  private func paintFrame(_ frame: CGRect) {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    panel?.setFrame(frame, display: true)
    // AppKit rounds window frames to display pixels. Match that actual viewport
    // so shrinking the card never exposes an unpainted strip below the glass.
    let viewportSize = panel?.frame.size ?? frame.size
    scrollView?.frame = CGRect(origin: .zero, size: viewportSize)
    contentView?.fitViewport(viewportSize)
  }

  private func emit(
    action: String,
    buttonId: String? = nil,
    anchorRect: RadiusNativeBrowserGeometryRect? = nil
  ) {
    onEvent(.init(action: action, buttonId: buttonId, anchorRect: anchorRect))
  }
}
