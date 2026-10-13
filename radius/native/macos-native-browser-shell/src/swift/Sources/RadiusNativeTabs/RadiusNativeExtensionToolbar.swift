import AppKit

private func radiusExtensionColor(_ components: [Int], fallback: NSColor) -> NSColor {
  guard components.count == 4 else { return fallback }
  return NSColor(
    srgbRed: CGFloat(min(255, max(0, components[0]))) / 255,
    green: CGFloat(min(255, max(0, components[1]))) / 255,
    blue: CGFloat(min(255, max(0, components[2]))) / 255,
    alpha: CGFloat(min(255, max(0, components[3]))) / 255
  )
}

private func radiusExtensionImage(from dataURL: String) -> NSImage? {
  guard dataURL.hasPrefix("data:"), let comma = dataURL.firstIndex(of: ",") else { return nil }
  let metadata = String(dataURL[..<comma])
  let payload = String(dataURL[dataURL.index(after: comma)...])
  let data: Data?
  if metadata.localizedCaseInsensitiveContains(";base64") {
    data = Data(base64Encoded: payload, options: [.ignoreUnknownCharacters])
  } else {
    data = payload.removingPercentEncoding?.data(using: .utf8)
  }
  guard let data, let image = NSImage(data: data) else { return nil }
  return image
}

private final class RadiusNativeExtensionActionButton: NSButton {
  var onExecute: ((NSView) -> Void)?
  var onOpenContextMenu: ((NSView, CGPoint) -> Void)?

  private let badgeLabel = RadiusNativeTextField(labelWithString: "")
  private var actionModel = RadiusNativeExtensionAction(extensionId: "")
  private var dark = false
  private var hovered = false
  private var trackingAreaRef: NSTrackingArea?

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    isBordered = false
    title = ""
    imagePosition = .imageOnly
    imageScaling = .scaleProportionallyDown
    focusRingType = .none
    wantsLayer = true
    layer?.cornerRadius = 6
    target = self
    action = #selector(execute)

    badgeLabel.alignment = .center
    badgeLabel.font = .systemFont(ofSize: 9, weight: .semibold)
    badgeLabel.lineBreakMode = .byTruncatingTail
    badgeLabel.maximumNumberOfLines = 1
    badgeLabel.wantsLayer = true
    badgeLabel.layer?.cornerRadius = 3
    badgeLabel.layer?.masksToBounds = true
    badgeLabel.setAccessibilityHidden(true)
    addSubview(badgeLabel)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override var isFlipped: Bool { true }
  override var mouseDownCanMoveWindow: Bool { false }

  override func layout() {
    super.layout()
    let badgeWidth = min(24, max(12, badgeLabel.intrinsicContentSize.width + 6))
    badgeLabel.frame = CGRect(
      x: bounds.maxX - badgeWidth + 1,
      y: bounds.maxY - 12,
      width: badgeWidth,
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
    updatePresentation()
  }

  override func mouseExited(with event: NSEvent) {
    hovered = false
    updatePresentation()
  }

  override func highlight(_ flag: Bool) {
    super.highlight(flag)
    updatePresentation()
  }

  override func rightMouseDown(with event: NSEvent) {
    onOpenContextMenu?(self, convert(event.locationInWindow, from: nil))
  }

  func update(
    action: RadiusNativeExtensionAction,
    dark: Bool,
    commandsEnabled: Bool,
    accessibilityScope: String?
  ) {
    actionModel = action
    self.dark = dark
    isEnabled = action.enabled && commandsEnabled
    toolTip = action.accessibilityLabel
    setAccessibilityRole(.button)
    setAccessibilityLabel(action.accessibilityLabel)
    let identifier = "radius.toolbar.extension.\(action.extensionId)"
    setAccessibilityIdentifier(
      accessibilityScope.map { "\(identifier).\($0)" } ?? identifier
    )
    setAccessibilityValue(action.popupOpen ? "Popup open" : "Popup closed")

    if let extensionImage = radiusExtensionImage(from: action.iconUrl) {
      extensionImage.size = NSSize(width: 17, height: 17)
      extensionImage.isTemplate = false
      image = extensionImage
    } else {
      image = NSImage(
        systemSymbolName: "puzzlepiece.extension",
        accessibilityDescription: action.accessibilityLabel
      )?.withSymbolConfiguration(.init(pointSize: 13, weight: .regular))
      image?.isTemplate = true
    }

    badgeLabel.stringValue = action.badgeText
    badgeLabel.isHidden = action.badgeText.isEmpty
    badgeLabel.textColor = radiusExtensionColor(
      action.badgeTextColor,
      fallback: .white
    )
    badgeLabel.layer?.backgroundColor = radiusExtensionColor(
      action.badgeBackgroundColor,
      fallback: .systemRed
    ).cgColor
    updatePresentation()
    needsLayout = true
  }

  private func updatePresentation() {
    alphaValue = isEnabled ? 1 : 0.6
    contentTintColor = isEnabled
      ? NSColor.labelColor.withAlphaComponent(0.82)
      : NSColor.tertiaryLabelColor
    layer?.backgroundColor =
      (hovered || isHighlighted || actionModel.popupOpen) && isEnabled
      ? NSColor.labelColor.withAlphaComponent(dark ? 0.12 : 0.07).cgColor
      : NSColor.clear.cgColor
  }

  @objc private func execute() {
    onExecute?(self)
  }
}

final class RadiusNativeExtensionToolbarView: RadiusNativeInteractiveView {
  var onExecute: ((String, NSView) -> Void)?
  var onOpenContextMenu: ((String, NSView, CGPoint) -> Void)?

  private var buttonsByExtensionId: [String: RadiusNativeExtensionActionButton] = [:]
  private var orderedExtensionIds: [String] = []

  override var isFlipped: Bool { true }

  func update(
    actions: [RadiusNativeExtensionAction],
    dark: Bool,
    commandsEnabled: Bool = true,
    accessibilityScope: String? = nil
  ) {
    let orderedActions = actions.sorted {
      $0.toolbarOrder == $1.toolbarOrder
        ? $0.extensionId < $1.extensionId
        : $0.toolbarOrder < $1.toolbarOrder
    }
    let nextIds = Set(orderedActions.map(\.extensionId))
    for extensionId in buttonsByExtensionId.keys where !nextIds.contains(extensionId) {
      buttonsByExtensionId.removeValue(forKey: extensionId)?.removeFromSuperview()
    }
    orderedExtensionIds = orderedActions.map(\.extensionId)
    for action in orderedActions {
      let button = buttonsByExtensionId[action.extensionId] ?? {
        let button = RadiusNativeExtensionActionButton(frame: .zero)
        button.onExecute = { [weak self] view in
          self?.onExecute?(action.extensionId, view)
        }
        button.onOpenContextMenu = { [weak self] view, point in
          self?.onOpenContextMenu?(action.extensionId, view, point)
        }
        buttonsByExtensionId[action.extensionId] = button
        addSubview(button)
        return button
      }()
      button.update(
        action: action,
        dark: dark,
        commandsEnabled: commandsEnabled,
        accessibilityScope: accessibilityScope
      )
    }
    needsLayout = true
    setAccessibilityRole(.group)
    setAccessibilityLabel("Extensions")
    setAccessibilityIdentifier(
      accessibilityScope.map { "radius.toolbar.extensions.\($0)" }
        ?? "radius.toolbar.extensions"
    )
  }

  override func layout() {
    super.layout()
    let size = RadiusNativeToolbarGeometryEngine.trailingControlSize
    let gap = RadiusNativeToolbarGeometryEngine.extensionControlGap
    for (index, extensionId) in orderedExtensionIds.enumerated() {
      buttonsByExtensionId[extensionId]?.frame = CGRect(
        x: CGFloat(index) * (size + gap),
        y: max(0, (bounds.height - size) / 2),
        width: size,
        height: size
      )
    }
  }

  var debugAccessibilityIdentifiers: [String] {
    orderedExtensionIds.compactMap { buttonsByExtensionId[$0]?.accessibilityIdentifier() }
  }

  func debugPerformExecute(extensionId: String) {
    buttonsByExtensionId[extensionId]?.performClick(nil)
  }
}
