import AppKit
import Foundation

enum RadiusNativePasswordSavePromptDecision: String, Equatable, Sendable {
  case save
  case decline
  case never
  case dismiss
}

enum RadiusNativePasswordSavePromptAppearance: String, Decodable, Equatable, Sendable {
  case light
  case dark
}

struct RadiusNativePasswordSavePromptRequest: Decodable, Equatable, Sendable {
  let origin: String
  let host: String
  let username: String
  let isUpdate: Bool
  let appearance: RadiusNativePasswordSavePromptAppearance

  private enum CodingKeys: String, CodingKey {
    case origin, host, username, isUpdate, appearance
  }

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    origin = String((try values.decodeIfPresent(String.self, forKey: .origin) ?? "").prefix(4_000))
    host = String((try values.decodeIfPresent(String.self, forKey: .host) ?? "").prefix(1_000))
    username = String((try values.decodeIfPresent(String.self, forKey: .username) ?? "").prefix(4_000))
    isUpdate = try values.decodeIfPresent(Bool.self, forKey: .isUpdate) ?? false
    appearance = try values.decodeIfPresent(
      RadiusNativePasswordSavePromptAppearance.self,
      forKey: .appearance
    ) ?? .light
  }
}

enum RadiusNativePasswordSavePromptLayout {
  static let preferredCardSize = CGSize(width: 455, height: 206)
  static let minimumCardWidth: CGFloat = 455
  static let outerInset: CGFloat = 24

  static func cardFrame(in bounds: CGRect) -> CGRect? {
    guard bounds.width >= minimumCardWidth + outerInset * 2,
      bounds.height >= preferredCardSize.height + outerInset * 2
    else { return nil }
    let width = min(preferredCardSize.width, bounds.width - outerInset * 2)
    return CGRect(
      x: floor((bounds.width - width) / 2),
      y: floor((bounds.height - preferredCardSize.height) / 2),
      width: width,
      height: preferredCardSize.height
    )
  }
}

@MainActor
private final class RadiusNativePasswordSavePromptButton: NSButton {
  private let normalFill: NSColor
  private let hoverFill: NSColor
  private var trackingAreaRef: NSTrackingArea?

  init(
    title: String,
    identifier: String,
    fill: NSColor,
    hoverFill: NSColor,
    textColor: NSColor,
    font: NSFont
  ) {
    normalFill = fill
    self.hoverFill = hoverFill
    super.init(frame: .zero)
    isBordered = false
    focusRingType = .none
    wantsLayer = true
    layer?.cornerRadius = 10
    layer?.cornerCurve = .continuous
    layer?.backgroundColor = fill.cgColor
    attributedTitle = NSAttributedString(
      string: title,
      attributes: [.foregroundColor: textColor, .font: font]
    )
    setAccessibilityLabel(title)
    setAccessibilityIdentifier(identifier)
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

  override func mouseEntered(with event: NSEvent) {
    layer?.backgroundColor = hoverFill.cgColor
  }

  override func mouseExited(with event: NSEvent) {
    layer?.backgroundColor = normalFill.cgColor
  }
}

@MainActor
private final class RadiusNativePasswordSavePromptCardView: NSView {
  // Child views do not inherit their parent's coordinate system. Card content
  // is laid out from the top: title, explanation, site, then footer actions.
  override var isFlipped: Bool { true }
}

@MainActor
private final class RadiusNativePasswordSavePromptOverlayView: NSView {
  var onDecision: ((RadiusNativePasswordSavePromptDecision) -> Void)?
  private let request: RadiusNativePasswordSavePromptRequest
  private let card = RadiusNativePasswordSavePromptCardView(frame: .zero)

  override var isFlipped: Bool { true }
  override var acceptsFirstResponder: Bool { true }

  init(request: RadiusNativePasswordSavePromptRequest, frame: CGRect) {
    self.request = request
    super.init(frame: frame)
    wantsLayer = true
    layer?.zPosition = RadiusNativeChromeLayer.interaction
    configureCard()
    setAccessibilityElement(true)
    setAccessibilityRole(.group)
    setAccessibilityLabel(request.isUpdate ? "Update password" : "Save password")
    setAccessibilityIdentifier("radius.password-save-prompt.swift")
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layout() {
    super.layout()
    guard let frame = RadiusNativePasswordSavePromptLayout.cardFrame(in: bounds) else {
      card.isHidden = true
      return
    }
    card.isHidden = false
    card.frame = frame
  }

  override func draw(_ dirtyRect: NSRect) {
    NSColor.black.withAlphaComponent(0.36).setFill()
    bounds.fill()
  }

  override func mouseDown(with event: NSEvent) {
    let point = convert(event.locationInWindow, from: nil)
    if !card.frame.contains(point) { onDecision?(.decline) }
  }

  override func keyDown(with event: NSEvent) {
    if event.keyCode == 53 {
      onDecision?(.decline)
      return
    }
    if event.keyCode == 36 || event.keyCode == 76 {
      onDecision?(.save)
      return
    }
    super.keyDown(with: event)
  }

  private func configureCard() {
    let dark = request.appearance == .dark
    card.wantsLayer = true
    card.layer?.backgroundColor = (dark
      ? NSColor(srgbRed: 28 / 255, green: 29 / 255, blue: 32 / 255, alpha: 0.98)
      : NSColor.white.withAlphaComponent(0.98)).cgColor
    card.layer?.cornerRadius = 12
    card.layer?.cornerCurve = .continuous
    card.layer?.borderWidth = 0.5
    card.layer?.borderColor = (dark
      ? NSColor.white.withAlphaComponent(0.10)
      : NSColor(srgbRed: 220 / 255, green: 219 / 255, blue: 226 / 255, alpha: 1)).cgColor
    card.layer?.shadowColor = NSColor.black.cgColor
    card.layer?.shadowOpacity = dark ? 0.48 : 0.20
    card.layer?.shadowRadius = 30
    card.layer?.shadowOffset = CGSize(width: 0, height: -12)
    card.setAccessibilityElement(true)
    card.setAccessibilityRole(.group)
    card.setAccessibilityLabel(request.isUpdate ? "Update this password?" : "Save this password?")
    card.setAccessibilityIdentifier("radius.password-save-prompt.card")
    addSubview(card)

    let iconCircle = NSView(frame: CGRect(x: 28, y: 28, width: 36, height: 36))
    iconCircle.wantsLayer = true
    iconCircle.layer?.cornerRadius = 9
    iconCircle.layer?.backgroundColor = (dark
      ? NSColor.white.withAlphaComponent(0.10)
      : NSColor(srgbRed: 238 / 255, green: 240 / 255, blue: 243 / 255, alpha: 1)).cgColor
    let icon = NSImageView(frame: CGRect(x: 9, y: 9, width: 18, height: 18))
    icon.image = NSImage(systemSymbolName: "key.fill", accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 16, weight: .semibold))
    icon.contentTintColor = dark ? .white : NSColor(srgbRed: 52 / 255, green: 54 / 255, blue: 58 / 255, alpha: 1)
    iconCircle.addSubview(icon)
    card.addSubview(iconCircle)

    let title = label(
      request.isUpdate ? "Update this password?" : "Save this password?",
      font: .systemFont(ofSize: 15.5, weight: .bold),
      color: dark ? NSColor(srgbRed: 248 / 255, green: 250 / 255, blue: 252 / 255, alpha: 1) : NSColor(srgbRed: 32 / 255, green: 33 / 255, blue: 36 / 255, alpha: 1)
    )
    title.frame = CGRect(x: 82, y: 28, width: 345, height: 22)
    title.setAccessibilityIdentifier("radius.password-save-prompt.title")
    card.addSubview(title)

    let subtitle = label(
      "That way, it'll be auto-filled next time",
      font: .systemFont(ofSize: 13.5, weight: .semibold),
      color: dark ? NSColor(srgbRed: 215 / 255, green: 218 / 255, blue: 224 / 255, alpha: 1) : NSColor(srgbRed: 60 / 255, green: 64 / 255, blue: 67 / 255, alpha: 1)
    )
    subtitle.frame = CGRect(x: 82, y: 56, width: 345, height: 18)
    subtitle.setAccessibilityIdentifier("radius.password-save-prompt.description")
    card.addSubview(subtitle)

    let host = label(
      request.host,
      font: .systemFont(ofSize: 13, weight: .medium),
      color: dark ? NSColor(srgbRed: 168 / 255, green: 173 / 255, blue: 182 / 255, alpha: 1) : NSColor(srgbRed: 107 / 255, green: 112 / 255, blue: 120 / 255, alpha: 1)
    )
    host.frame = CGRect(x: 82, y: 80, width: 345, height: 18)
    host.setAccessibilityIdentifier("radius.password-save-prompt.host")
    card.addSubview(host)

    let secondaryFill = dark
      ? NSColor.white.withAlphaComponent(0.10)
      : NSColor(srgbRed: 244 / 255, green: 244 / 255, blue: 245 / 255, alpha: 1)
    let secondaryHover = dark
      ? NSColor.white.withAlphaComponent(0.16)
      : NSColor(srgbRed: 233 / 255, green: 233 / 255, blue: 236 / 255, alpha: 1)
    let secondaryText = dark
      ? NSColor(srgbRed: 243 / 255, green: 244 / 255, blue: 246 / 255, alpha: 1)
      : NSColor(srgbRed: 78 / 255, green: 82 / 255, blue: 88 / 255, alpha: 1)
    let primaryFill = dark
      ? NSColor(srgbRed: 248 / 255, green: 250 / 255, blue: 252 / 255, alpha: 1)
      : NSColor(srgbRed: 32 / 255, green: 33 / 255, blue: 36 / 255, alpha: 1)
    let primaryHover = dark ? NSColor.white : NSColor.black
    let primaryText = dark
      ? NSColor(srgbRed: 17 / 255, green: 24 / 255, blue: 39 / 255, alpha: 1)
      : NSColor.white
    let never = button(
      title: "Never on this site",
      identifier: "radius.password-save-prompt.never",
      fill: secondaryFill,
      hoverFill: secondaryHover,
      textColor: secondaryText,
      font: .systemFont(ofSize: 13.5, weight: .medium),
      action: #selector(neverPressed)
    )
    never.frame = CGRect(x: 65, y: 148, width: 166, height: 34)
    card.addSubview(never)
    let no = button(
      title: "No",
      identifier: "radius.password-save-prompt.decline",
      fill: secondaryFill,
      hoverFill: secondaryHover,
      textColor: secondaryText,
      font: .systemFont(ofSize: 13.5, weight: .medium),
      action: #selector(declinePressed)
    )
    no.frame = CGRect(x: 241, y: 148, width: 64, height: 34)
    card.addSubview(no)
    let save = button(
      title: request.isUpdate ? "Update" : "Save",
      identifier: "radius.password-save-prompt.save",
      fill: primaryFill,
      hoverFill: primaryHover,
      textColor: primaryText,
      font: .systemFont(ofSize: 15, weight: .semibold),
      action: #selector(savePressed)
    )
    save.frame = CGRect(x: 315, y: 148, width: 112, height: 34)
    save.image = NSImage(systemSymbolName: "return", accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 12, weight: .semibold))
    save.imagePosition = .imageTrailing
    save.contentTintColor = primaryText
    card.addSubview(save)
    setAccessibilityChildren([card])
  }

  private func label(_ text: String, font: NSFont, color: NSColor) -> NSTextField {
    let field = RadiusNativeTextField(labelWithString: text)
    field.font = font
    field.textColor = color
    field.lineBreakMode = .byTruncatingTail
    field.cell?.usesSingleLineMode = true
    return field
  }

  private func button(
    title: String,
    identifier: String,
    fill: NSColor,
    hoverFill: NSColor,
    textColor: NSColor,
    font: NSFont,
    action: Selector
  ) -> RadiusNativePasswordSavePromptButton {
    let button = RadiusNativePasswordSavePromptButton(
      title: title,
      identifier: identifier,
      fill: fill,
      hoverFill: hoverFill,
      textColor: textColor,
      font: font
    )
    button.target = self
    button.action = action
    return button
  }

  @objc private func savePressed() { onDecision?(.save) }
  @objc private func declinePressed() { onDecision?(.decline) }
  @objc private func neverPressed() { onDecision?(.never) }
}

@MainActor
final class RadiusNativePasswordSavePromptSession {
  let promptId: String
  private weak var rootView: NSView?
  private weak var previousFirstResponder: NSResponder?
  private let onResolve: (RadiusNativePasswordSavePromptDecision) -> Void
  private var overlay: RadiusNativePasswordSavePromptOverlayView?
  private var resolved = false

  init(
    promptId: String,
    request: RadiusNativePasswordSavePromptRequest,
    rootView: NSView,
    overlayFrame: CGRect,
    onResolve: @escaping (RadiusNativePasswordSavePromptDecision) -> Void
  ) {
    self.promptId = promptId
    self.rootView = rootView
    self.onResolve = onResolve
    let overlay = RadiusNativePasswordSavePromptOverlayView(
      request: request,
      frame: overlayFrame
    )
    overlay.onDecision = { [weak self] decision in self?.resolve(decision) }
    self.overlay = overlay
  }

  var isVisible: Bool { overlay?.superview != nil }
  var debugOverlayFrame: CGRect? { overlay?.frame }
  var debugCardFrame: CGRect? {
    overlay.flatMap { RadiusNativePasswordSavePromptLayout.cardFrame(in: $0.bounds) }
  }

  func present(beforePresent: () -> Void = {}) -> Bool {
    guard let rootView, let overlay,
      overlay.frame.width > 0,
      overlay.frame.height > 0,
      RadiusNativePasswordSavePromptLayout.cardFrame(in: overlay.bounds) != nil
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

  func updateOverlayFrame(_ frame: CGRect) {
    guard let overlay else { return }
    overlay.frame = frame
    overlay.needsLayout = true
  }

  @discardableResult
  func dismiss(notify decision: RadiusNativePasswordSavePromptDecision? = nil) -> Bool {
    guard let overlay else { return false }
    self.overlay = nil
    overlay.removeFromSuperview()
    if let previousFirstResponder, previousFirstResponder !== overlay {
      rootView?.window?.makeFirstResponder(previousFirstResponder)
    }
    if let decision, !resolved {
      resolved = true
      onResolve(decision)
    }
    return true
  }

  private func resolve(_ decision: RadiusNativePasswordSavePromptDecision) {
    guard !resolved else { return }
    resolved = true
    _ = dismiss()
    onResolve(decision)
  }

  func debugResolve(_ decision: RadiusNativePasswordSavePromptDecision) {
    resolve(decision)
  }
}
