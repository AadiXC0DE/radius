import AppKit
import CoreGraphics
import Foundation

public enum RadiusNativeChatPanelMode: String, Codable, Sendable {
  case closed
  case docked
  case fullscreen
}

/// Semantic renderer-owned Chat binding. AppKit consumes this identity but
/// owns the panel's dimensions, hit testing, and transient resize state.
public struct RadiusNativeChatPanelPresentation: Codable, Equatable, Sendable {
  public let mode: RadiusNativeChatPanelMode
  public let surfaceId: String?
  public let browserViewId: String?
  public let conversationId: String?

  private enum CodingKeys: String, CodingKey {
    case mode
    case surfaceId
    case browserViewId
    case conversationId
  }

  public init(
    mode: RadiusNativeChatPanelMode = .closed,
    surfaceId: String? = nil,
    browserViewId: String? = nil,
    conversationId: String? = nil
  ) {
    self.mode = mode
    self.surfaceId = surfaceId
    self.browserViewId = browserViewId
    self.conversationId = conversationId
  }

  public init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    let requestedMode = try values.decodeIfPresent(
      RadiusNativeChatPanelMode.self,
      forKey: .mode
    ) ?? .closed
    let browserViewId = try values.decodeIfPresent(String.self, forKey: .browserViewId)
    let conversationId = try values.decodeIfPresent(String.self, forKey: .conversationId)
    let surfaceId = try values.decodeIfPresent(String.self, forKey: .surfaceId)
    let validSurfaceId = browserViewId.map { "sidechat:\($0)" }
    if requestedMode != .closed,
      let browserViewId,
      !browserViewId.isEmpty,
      let conversationId,
      !conversationId.isEmpty,
      surfaceId == validSurfaceId
    {
      mode = requestedMode
      self.surfaceId = surfaceId
      self.browserViewId = browserViewId
      self.conversationId = conversationId
    } else {
      mode = .closed
      self.surfaceId = nil
      self.browserViewId = nil
      self.conversationId = nil
    }
  }

  public func encode(to encoder: Encoder) throws {
    var values = encoder.container(keyedBy: CodingKeys.self)
    try values.encode(mode, forKey: .mode)
    try values.encode(surfaceId, forKey: .surfaceId)
    try values.encode(browserViewId, forKey: .browserViewId)
    try values.encode(conversationId, forKey: .conversationId)
  }
}

public enum RadiusNativeChatPanelTransitionPhase: Equatable, Sendable {
  case idle
  case fadingOut(sourceConversationId: String)
  case waitingForReplacement(sourceConversationId: String, commandId: String)
  case fadingIn
}

/// Presentation-only state for replacing the docked Chat conversation.
/// Renderer chat state remains authoritative; AppKit only obscures the old
/// surface until the semantic command publishes a different conversation.
public struct RadiusNativeChatPanelTransitionState: Equatable, Sendable {
  public private(set) var phase: RadiusNativeChatPanelTransitionPhase = .idle

  public init() {}

  public var isActive: Bool { phase != .idle }

  public mutating func begin(sourceConversationId: String) -> Bool {
    guard phase == .idle, !sourceConversationId.isEmpty else { return false }
    phase = .fadingOut(sourceConversationId: sourceConversationId)
    return true
  }

  public mutating func markCommandEmitted(_ commandId: String) -> Bool {
    guard case .fadingOut(let sourceConversationId) = phase,
      !commandId.isEmpty
    else { return false }
    phase = .waitingForReplacement(
      sourceConversationId: sourceConversationId,
      commandId: commandId
    )
    return true
  }

  public func shouldReveal(for presentation: RadiusNativeChatPanelPresentation) -> Bool {
    let sourceConversationId: String
    switch phase {
    case .fadingOut(let value), .waitingForReplacement(let value, _):
      sourceConversationId = value
    case .idle, .fadingIn:
      return false
    }
    return presentation.mode != .docked
      || presentation.conversationId != sourceConversationId
  }

  public func matches(commandId: String) -> Bool {
    guard case .waitingForReplacement(_, let pendingCommandId) = phase else { return false }
    return pendingCommandId == commandId
  }

  public mutating func beginReveal() -> Bool {
    guard phase != .idle, phase != .fadingIn else { return false }
    phase = .fadingIn
    return true
  }

  public mutating func finishReveal() {
    phase = .idle
  }

  public mutating func reset() {
    phase = .idle
  }
}

public struct RadiusNativeChatPanelLayout: Equatable, Sendable {
  public let browserContentBounds: CGRect
  public let mainRendererFrame: CGRect
  public let panelFrame: CGRect?
  public let resizeHandleFrame: CGRect?
  public let effectiveWidth: CGFloat?
}

public enum RadiusNativeChatPanelLayoutEngine {
  public static let defaultWidth: CGFloat = 420
  public static let minimumWidth: CGFloat = 340
  public static let maximumWidth: CGFloat = 800
  public static let minimumBrowserWidth: CGFloat = 280
  public static let interPaneGap: CGFloat = 6
  public static let resizeHandleWidth: CGFloat = 14
  public static let headerHeight: CGFloat = 37
  public static let newConversationTransitionDuration: TimeInterval = 0.52

  public static func layout(
    windowContentBounds: CGRect,
    occupiedSidebarWidth: CGFloat,
    presentation: RadiusNativeChatPanelPresentation,
    preferredWidth: CGFloat
  ) -> RadiusNativeChatPanelLayout {
    let bounds = CGRect(
      x: 0,
      y: 0,
      width: max(0, windowContentBounds.width),
      height: max(0, windowContentBounds.height)
    )
    let browserRegion = CGRect(
      x: min(bounds.width, max(0, occupiedSidebarWidth)),
      y: 0,
      width: max(0, bounds.width - max(0, occupiedSidebarWidth)),
      height: bounds.height
    )

    switch presentation.mode {
    case .closed:
      return RadiusNativeChatPanelLayout(
        browserContentBounds: browserRegion,
        mainRendererFrame: browserRegion,
        panelFrame: nil,
        resizeHandleFrame: nil,
        effectiveWidth: nil
      )
    case .fullscreen:
      return RadiusNativeChatPanelLayout(
        browserContentBounds: browserRegion,
        mainRendererFrame: browserRegion,
        panelFrame: browserRegion,
        resizeHandleFrame: nil,
        effectiveWidth: browserRegion.width
      )
    case .docked:
      let maximumDockedWidth = min(
        browserRegion.width,
        min(
          maximumWidth,
          max(minimumWidth, browserRegion.width - minimumBrowserWidth - interPaneGap)
        )
      )
      let minimumDockedWidth = min(minimumWidth, maximumDockedWidth)
      let width = min(maximumDockedWidth, max(minimumDockedWidth, preferredWidth))
      let panelFrame = CGRect(
        x: browserRegion.maxX - width,
        y: browserRegion.minY,
        width: width,
        height: browserRegion.height
      )
      let browserContentWidth = max(
        0,
        panelFrame.minX - interPaneGap - browserRegion.minX
      )
      let resizeHandleFrame = width > 0
        ? CGRect(
            x: panelFrame.minX - (resizeHandleWidth / 2),
            y: panelFrame.minY,
            width: resizeHandleWidth,
            height: panelFrame.height
          )
        : nil
      return RadiusNativeChatPanelLayout(
        browserContentBounds: CGRect(
          x: browserRegion.minX,
          y: browserRegion.minY,
          width: browserContentWidth,
          height: browserRegion.height
        ),
        mainRendererFrame: CGRect(
          x: panelFrame.minX,
          y: panelFrame.minY + headerHeight,
          width: panelFrame.width,
          height: max(0, panelFrame.height - headerHeight)
        ),
        panelFrame: panelFrame,
        resizeHandleFrame: resizeHandleFrame,
        effectiveWidth: width
      )
    }
  }
}

private final class RadiusNativeChatPanelButton: NSButton {
  var dark = false { didSet { updatePresentation() } }
  private var hovered = false
  private var trackingAreaRef: NSTrackingArea?

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    isBordered = false
    imagePosition = .imageOnly
    imageScaling = .scaleProportionallyDown
    focusRingType = .none
    wantsLayer = true
    layer?.cornerRadius = 6
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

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

  override func mouseEntered(with event: NSEvent) { hovered = true; updatePresentation() }
  override func mouseExited(with event: NSEvent) { hovered = false; updatePresentation() }

  func updatePresentation() {
    alphaValue = isEnabled ? 1 : 0.38
    contentTintColor = NSColor.labelColor.withAlphaComponent(isEnabled ? 0.72 : 0.46)
    layer?.backgroundColor = hovered && isEnabled
      ? NSColor.labelColor.withAlphaComponent(dark ? 0.12 : 0.07).cgColor
      : NSColor.clear.cgColor
  }
}

@MainActor
final class RadiusNativeChatPanelTransitionView: RadiusNativeInteractiveView {
  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    wantsLayer = true
    alphaValue = 0
    isHidden = true
    setAccessibilityHidden(true)
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  func update(dark: Bool) {
    layer?.backgroundColor = (
      dark ? NSColor(calibratedWhite: 0.10, alpha: 1) : NSColor.windowBackgroundColor
    ).cgColor
  }

  func obscure(completion: @escaping () -> Void) {
    layer?.removeAllAnimations()
    alphaValue = 0
    isHidden = false
    NSAnimationContext.runAnimationGroup { context in
      context.duration = RadiusNativeChatPanelLayoutEngine.newConversationTransitionDuration
      context.timingFunction = CAMediaTimingFunction(
        controlPoints: 0.22,
        1,
        0.36,
        1
      )
      animator().alphaValue = 1
    } completionHandler: {
      completion()
    }
  }

  func reveal(completion: @escaping () -> Void) {
    layer?.removeAllAnimations()
    isHidden = false
    alphaValue = 1
    NSAnimationContext.runAnimationGroup { context in
      context.duration = RadiusNativeChatPanelLayoutEngine.newConversationTransitionDuration
      context.timingFunction = CAMediaTimingFunction(
        controlPoints: 0.22,
        1,
        0.36,
        1
      )
      animator().alphaValue = 0
    } completionHandler: { [weak self] in
      self?.isHidden = true
      completion()
    }
  }

  func reset() {
    layer?.removeAllAnimations()
    alphaValue = 0
    isHidden = true
  }
}

@MainActor
final class RadiusNativeChatPanelChromeView: RadiusNativeInteractiveView {
  var onCommand: ((RadiusNativeChatPanelCommand) -> Void)?

  private let newChatButton = RadiusNativeChatPanelButton()
  private let expandButton = RadiusNativeChatPanelButton()
  private let closeButton = RadiusNativeChatPanelButton()
  private let separator = NSView(frame: .zero)
  private var mode: RadiusNativeChatPanelMode = .closed

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    wantsLayer = true
    configure(newChatButton, symbol: "square.and.pencil", label: "New chat", id: "radius.chat-panel.new-chat", action: #selector(newChatPressed))
    configure(expandButton, symbol: "arrow.up.left.and.arrow.down.right", label: "Expand chat", id: "radius.chat-panel.expand", action: #selector(expandPressed))
    configure(closeButton, symbol: "xmark", label: "Close chat", id: "radius.chat-panel.close", action: #selector(closePressed))
    separator.wantsLayer = true
    addSubview(separator)
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override var isFlipped: Bool { true }

  private func configure(_ button: RadiusNativeChatPanelButton, symbol: String, label: String, id: String, action: Selector) {
    button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: label)
    button.image?.size = NSSize(width: 18, height: 18)
    button.toolTip = label
    button.setAccessibilityLabel(label)
    button.setAccessibilityIdentifier(id)
    button.target = self
    button.action = action
    addSubview(button)
  }

  override func layout() {
    super.layout()
    let size: CGFloat = 28
    if mode == .docked {
      newChatButton.frame = CGRect(x: 8, y: 4.5, width: size, height: size)
      closeButton.frame = CGRect(x: max(0, bounds.width - 32), y: 4.5, width: size, height: size)
      expandButton.frame = CGRect(x: max(0, bounds.width - 64), y: 4.5, width: size, height: size)
      separator.frame = CGRect(x: 0, y: max(0, bounds.height - 1), width: bounds.width, height: 1)
    } else {
      closeButton.frame = CGRect(x: 4, y: 4, width: size, height: size)
      separator.frame = .zero
    }
  }

  func update(mode: RadiusNativeChatPanelMode, dark: Bool, commandsEnabled: Bool) {
    self.mode = mode
    layer?.backgroundColor = mode == .docked
      ? NSColor.windowBackgroundColor.withAlphaComponent(0.96).cgColor
      : NSColor.clear.cgColor
    separator.layer?.backgroundColor = NSColor.separatorColor.withAlphaComponent(0.35).cgColor
    newChatButton.isHidden = mode != .docked
    expandButton.isHidden = mode != .docked
    closeButton.isHidden = mode == .closed
    for button in [newChatButton, expandButton, closeButton] {
      button.dark = dark
      button.isEnabled = commandsEnabled
      button.updatePresentation()
    }
    setAccessibilityHidden(mode == .closed)
    needsLayout = true
  }

  @objc private func newChatPressed() { onCommand?(.newChat) }
  @objc private func expandPressed() { onCommand?(.expand) }
  @objc private func closePressed() { onCommand?(.close) }
}

struct RadiusNativeChatPanelPreferenceStore {
  private static let widthKey = "radius.native-chat-panel.width"
  private let defaults: UserDefaults

  init(defaults: UserDefaults = .standard) {
    self.defaults = defaults
  }

  func load() -> CGFloat {
    let stored = defaults.double(forKey: Self.widthKey)
    return stored > 0 ? CGFloat(stored) : RadiusNativeChatPanelLayoutEngine.defaultWidth
  }

  func save(width: CGFloat) {
    defaults.set(Double(width), forKey: Self.widthKey)
  }
}

@MainActor
final class RadiusNativeChatPanelResizeHandle: RadiusNativeInteractiveView {
  var panelWidth = RadiusNativeChatPanelLayoutEngine.defaultWidth
  var minimumWidth = RadiusNativeChatPanelLayoutEngine.minimumWidth
  var maximumWidth = RadiusNativeChatPanelLayoutEngine.maximumWidth
  var onResize: ((CGFloat) -> Void)?
  var onResizeEnded: (() -> Void)?

  private let affordance = NSView(frame: .zero)
  private var dragStartX: CGFloat = 0
  private var dragStartWidth = RadiusNativeChatPanelLayoutEngine.defaultWidth
  private var trackingAreaRef: NSTrackingArea?
  private var hovered = false

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    wantsLayer = true
    layer?.backgroundColor = NSColor.clear.cgColor
    affordance.wantsLayer = true
    affordance.layer?.cornerRadius = 1.5
    addSubview(affordance)
    setAccessibilityRole(.splitter)
    setAccessibilityLabel("Resize Chat panel")
    setAccessibilityIdentifier("radius.chat-panel.resize")
    setAccessibilityOrientation(.vertical)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override var acceptsFirstResponder: Bool { true }
  override func isAccessibilityElement() -> Bool { true }

  override func accessibilityPerformIncrement() -> Bool {
    let width = min(maximumWidth, panelWidth + 10)
    guard width != panelWidth else { return false }
    onResize?(width)
    onResizeEnded?()
    return true
  }

  override func accessibilityPerformDecrement() -> Bool {
    let width = max(minimumWidth, panelWidth - 10)
    guard width != panelWidth else { return false }
    onResize?(width)
    onResizeEnded?()
    return true
  }

  override func layout() {
    super.layout()
    affordance.frame = CGRect(
      x: floor((bounds.width - 3) / 2),
      y: floor(bounds.height * 0.14),
      width: 3,
      height: floor(bounds.height * 0.72)
    )
  }

  override func updateTrackingAreas() {
    super.updateTrackingAreas()
    if let trackingAreaRef { removeTrackingArea(trackingAreaRef) }
    let tracking = NSTrackingArea(
      rect: bounds,
      options: [.activeInKeyWindow, .mouseEnteredAndExited, .inVisibleRect],
      owner: self,
      userInfo: nil
    )
    addTrackingArea(tracking)
    trackingAreaRef = tracking
  }

  override func resetCursorRects() {
    addCursorRect(bounds, cursor: .resizeLeftRight)
  }

  override func mouseEntered(with event: NSEvent) {
    hovered = true
    updatePresentation()
  }

  override func mouseExited(with event: NSEvent) {
    hovered = false
    updatePresentation()
  }

  override func mouseDown(with event: NSEvent) {
    window?.makeFirstResponder(self)
    dragStartX = event.locationInWindow.x
    dragStartWidth = panelWidth
  }

  override func mouseDragged(with event: NSEvent) {
    let width = min(
      maximumWidth,
      max(minimumWidth, dragStartWidth + dragStartX - event.locationInWindow.x)
    )
    if width != panelWidth { onResize?(width) }
  }

  override func mouseUp(with event: NSEvent) {
    if panelWidth != dragStartWidth { onResizeEnded?() }
  }

  func update(width: CGFloat, minimumWidth: CGFloat, maximumWidth: CGFloat, dark: Bool) {
    panelWidth = width
    self.minimumWidth = minimumWidth
    self.maximumWidth = maximumWidth
    setAccessibilityValue(Int(width.rounded()))
    affordance.layer?.backgroundColor = (
      dark ? NSColor.white.withAlphaComponent(0.42) : NSColor.black.withAlphaComponent(0.34)
    ).cgColor
    resetCursorRects()
    needsLayout = true
    updatePresentation()
  }

  private func updatePresentation() {
    affordance.alphaValue = hovered ? 0.85 : 0
  }
}
