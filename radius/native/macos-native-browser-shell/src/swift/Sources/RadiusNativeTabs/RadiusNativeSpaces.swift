import AppKit
import QuartzCore

public struct RadiusNativeSpace: Codable, Equatable, Sendable {
  public let id: String
  public let name: String
  public let color: String
  public let active: Bool

  public init(id: String, name: String, color: String, active: Bool) {
    self.id = id; self.name = name; self.color = color; self.active = active
  }

  static func normalized(_ values: [Self]) -> [Self] {
    var seen = Set<String>()
    return values.prefix(100).filter { !$0.id.isEmpty && $0.id.count <= 256 && seen.insert($0.id).inserted }
      .map { .init(id: $0.id, name: String($0.name.prefix(160)), color: String($0.color.prefix(32)), active: $0.active) }
  }
}

enum RadiusNativeSpacesLayout {
  static let targetWidth: CGFloat = 24
  static let minimumTargetWidth: CGFloat = 12
  static let height: CGFloat = 32
  static let dotDiameter: CGFloat = 6
  static let minimumDotDiameter: CGFloat = 4
  static let selectedDotDiameter: CGFloat = 8
  // Square utility slots and one shared outer inset mirror their centers.
  // Updates stay on the left; New Space owns the former Search slot on the
  // right. Both keep the same 32pt target and footer baseline.
  static let edgeInset: CGFloat = 8
  static let utilityWidth: CGFloat = height
  static let bottomInset: CGFloat = edgeInset
  static let utilityGap: CGFloat = 4

  struct Footer {
    let addSpace: CGRect
    let update: CGRect
    let downloads: CGRect
    let spaces: CGRect
  }

  static func footer(width: CGFloat, height footerHeight: CGFloat,
    addSpaceVisible: Bool = false, updateVisible: Bool = false, downloadsVisible: Bool = false) -> Footer {
    let y = max(88, footerHeight - height - bottomInset)
    let addSpaceWidth: CGFloat = addSpaceVisible ? utilityWidth : 0
    let updateX = edgeInset
    let updateWidth: CGFloat = updateVisible ? utilityWidth : 0
    // Downloads uses the inner trailing slot so all three utilities still
    // leave a full Space-dot target at the minimum 180pt sidebar width.
    let addSpaceX = width - edgeInset - utilityWidth
    let downloadWidth: CGFloat = downloadsVisible ? utilityWidth : 0
    let downloadX = addSpaceX - (downloadsVisible ? utilityGap + utilityWidth : 0)
    let reserved = max(edgeInset + utilityWidth, updateX + updateWidth, width - downloadX)
    return Footer(
      addSpace: CGRect(x: addSpaceX, y: y, width: addSpaceWidth, height: height),
      update: CGRect(x: updateX, y: y, width: updateWidth, height: height),
      downloads: CGRect(x: downloadX, y: y, width: downloadWidth, height: height),
      spaces: CGRect(x: reserved, y: y, width: max(0, width - 2 * reserved), height: height))
  }

  struct Density {
    let targetWidth: CGFloat
    let dotDiameter: CGFloat
  }

  /// Compress the row before scrolling, with the same density for every Space.
  /// Keep a readable minimum and a full-height hit target; the selected dot
  /// remains a larger landmark. Selection never changes spacing or scrolls.
  static func density(count: Int, availableWidth: CGFloat) -> Density {
    guard count > 0 else { return Density(targetWidth: targetWidth, dotDiameter: dotDiameter) }
    let width = min(targetWidth, max(minimumTargetWidth, availableWidth / CGFloat(count)))
    let fraction = (width - minimumTargetWidth) / (targetWidth - minimumTargetWidth)
    return Density(targetWidth: width,
      dotDiameter: minimumDotDiameter + fraction * (dotDiameter - minimumDotDiameter))
  }

  /// Creation belongs to the separate trailing plus, never an extra dot.
  static func dotCount(_ count: Int) -> Int { max(0, count) }
}

@MainActor
final class RadiusNativeAddSpaceButton: RadiusNativeSidebarActionButton {
  // The system button cell nudges the symbol by half a point and reapplies
  // baseline offsets when pressed. Share the section controls' centered paint.
  override class var cellClass: AnyClass? {
    get { RadiusNativeCenteredSidebarImageCell.self }
    set { }
  }
  override var alignmentRectInsets: NSEdgeInsets { NSEdgeInsets() }

  override init(frame: NSRect) {
    super.init(frame: frame)
    title = ""
    image = NSImage(systemSymbolName: "plus", accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 13, weight: .medium))
    imagePosition = .imageOnly
    imageScaling = .scaleProportionallyDown
    setButtonType(.momentaryPushIn)
    setAccessibilityIdentifier("radius.native-shell.add-space")
    setAccessibilityLabel("Create a Space")
    setAccessibilityHelp("Open a temporary Space. Nothing is saved until you choose Create Space.")
    toolTip = "Create a Space"
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  func update(dark: Bool, creatingSpace: Bool, accent: NSColor, enabled: Bool) {
    isEnabled = enabled
    super.update(dark: dark, surface: creatingSpace ? .placeholder : .plain)
    contentTintColor = !enabled ? .disabledControlTextColor
      : creatingSpace ? accent : (dark ? NSColor.white : NSColor.black).withAlphaComponent(0.55)
    setAccessibilityValue(creatingSpace ? "Creating a Space" : nil)
  }
}

@MainActor
final class RadiusNativeSpaceButton: NSButton, RadiusNativeSidebarPointerTarget {
  var onStep: ((Int) -> Void)?
  var onManage: (() -> Void)?
  let dot = CALayer()
  private var tracking: NSTrackingArea?
  private var hovered = false { didSet { RadiusNativeSidebarPointer.record(self, hovered: hovered) } }
  private var pressed = false
  private var keyboardFocused = false
  private var dark = false
  private var pending = false
  private var highContrast = false
  private var selectionWeight: CGFloat?
  private var restingDotDiameter = RadiusNativeSpacesLayout.dotDiameter
  private(set) var space: RadiusNativeSpace?

  override init(frame: NSRect) {
    super.init(frame: frame)
    title = ""
    wantsLayer = true
    isBordered = false
    focusRingType = .none
    setButtonType(.momentaryChange)
    (cell as? NSButtonCell)?.highlightsBy = []
    (cell as? NSButtonCell)?.showsStateBy = []
    setAccessibilityRole(.radioButton)
    layer?.addSublayer(dot)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override var isFlipped: Bool { true }
  override var acceptsFirstResponder: Bool { isEnabled }
  override var isEnabled: Bool { didSet { refreshDot() } }
  override var mouseDownCanMoveWindow: Bool { false }
  // No NSButton cell chrome: only the dot is ever painted.
  override func draw(_ dirtyRect: NSRect) {}

  func configure(_ space: RadiusNativeSpace, dark: Bool, pending: Bool = false) {
    let contrast = NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
    guard self.space != space || self.dark != dark || self.pending != pending || highContrast != contrast else { return }
    self.space = space; self.dark = dark; self.pending = pending; highContrast = contrast
    toolTip = pending ? "Opening \(space.name)…" : space.active ? "\(space.name) — current Space" : "Switch to \(space.name)"
    setAccessibilityLabel(space.name)
    setAccessibilityHelp(pending ? "Opening this Space. Your current Space stays available until it is ready."
      : "Use Left and Right to switch Spaces. Use the plus button to create a Space.")
    setAccessibilityValue(space.active ? 1 : 0)
    setAccessibilityIdentifier("radius.native-shell.space.\(space.id)")
    refreshDot()
    needsLayout = true
  }

  /// Presentation only: the pager owns this value until it settles. Keep
  /// selection, accessibility and button hit targets tied to committed state.
  func setSelectionWeight(_ weight: CGFloat?) {
    guard selectionWeight != weight else { return }
    selectionWeight = weight
    refreshDot(animated: false)
    layoutDot()
  }

  private var presentedSelectionWeight: CGFloat { selectionWeight ?? (space?.active == true ? 1 : 0) }

  func setRestingDotDiameter(_ diameter: CGFloat) {
    guard restingDotDiameter != diameter else { return }
    restingDotDiameter = diameter
    needsLayout = true
  }

  private func refreshDot(animated: Bool = true) {
    guard let space else { return }
    let previous = dot.presentation()?.backgroundColor ?? dot.backgroundColor
    let highContrast = NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
    let active = isEnabled && (hovered || pressed || keyboardFocused)
    let neutral = NSColor(calibratedWhite: dark ? (highContrast ? 0.88 : 0.68) : (highContrast ? 0.25 : 0.48), alpha: 1)
    let accent = NSColor.radiusHex(space.color, fallback: .controlAccentColor)
    let weight = presentedSelectionWeight
    let base = weight == 0 ? neutral : weight == 1 ? accent
      : neutral.blended(withFraction: weight, of: accent) ?? accent
    let color = active ? base.blended(withFraction: pressed ? 0.28 : 0.18, of: .black) ?? base : base
    let next = color.withAlphaComponent(isEnabled ? 1 : 0.4).cgColor
    let changed = dot.backgroundColor != next
    // Pending feedback must not replace the finger-driven fill at release.
    let showPending = pending && selectionWeight == nil
    CATransaction.begin(); CATransaction.setDisableActions(true)
    dot.backgroundColor = showPending ? NSColor.clear.cgColor : next
    dot.borderWidth = showPending ? 1.5 : 0
    dot.borderColor = accent.cgColor
    CATransaction.commit()
    let reducedMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    if !animated || reducedMotion || showPending || selectionWeight != nil { dot.removeAnimation(forKey: "fill") }
    else if changed {
      dot.removeAnimation(forKey: "fill")
      guard let previous, window != nil else { return }
      let animation = CABasicAnimation(keyPath: "backgroundColor")
      animation.fromValue = previous; animation.toValue = next
      animation.duration = RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000
      animation.timingFunction = CAMediaTimingFunction(name: .easeOut)
      dot.add(animation, forKey: "fill")
    }
  }
  override func layout() {
    super.layout()
    layoutDot()
  }

  private func layoutDot() {
    let diameter = restingDotDiameter + presentedSelectionWeight
      * (RadiusNativeSpacesLayout.selectedDotDiameter - restingDotDiameter)
    let scale = window?.backingScaleFactor ?? 2
    let centerX = (bounds.midX * scale).rounded() / scale
    let centerY = (bounds.midY * scale).rounded() / scale
    CATransaction.begin(); CATransaction.setDisableActions(true)
    dot.frame = CGRect(x: centerX - diameter / 2, y: centerY - diameter / 2, width: diameter, height: diameter)
    dot.cornerRadius = diameter / 2
    CATransaction.commit()
  }

  func reconcileSidebarPointerHover(at point: NSPoint?) {
    let next = RadiusNativeSidebarPointer.contains(point, in: self)
    guard next != hovered else { return }
    hovered = next
    refreshDot()
  }
  override func updateTrackingAreas() {
    if let tracking { removeTrackingArea(tracking) }
    let next = NSTrackingArea(rect: RadiusNativeSidebarPointer.hoverRect(for: self), options: [.mouseEnteredAndExited, .activeAlways], owner: self, userInfo: nil)
    addTrackingArea(next); tracking = next
    super.updateTrackingAreas()
    hovered = RadiusNativeSidebarPointer.contains(window?.mouseLocationOutsideOfEventStream, in: self)
    refreshDot()
  }
  override func mouseEntered(with event: NSEvent) { hovered = !RadiusNativeSidebarPointer.hoverRect(for: self).isEmpty; refreshDot() }
  override func mouseExited(with event: NSEvent) { hovered = false; refreshDot() }
  override func highlight(_ flag: Bool) { super.highlight(flag); pressed = flag; refreshDot() }
  override func viewWillMove(toWindow newWindow: NSWindow?) {
    hovered = false; pressed = false; keyboardFocused = false
    refreshDot(animated: false)
    super.viewWillMove(toWindow: newWindow)
  }
  override func becomeFirstResponder() -> Bool {
    let accepted = super.becomeFirstResponder()
    if accepted { keyboardFocused = true; refreshDot() }
    return accepted
  }
  override func resignFirstResponder() -> Bool {
    let accepted = super.resignFirstResponder()
    if accepted { keyboardFocused = false; refreshDot() }
    return accepted
  }
  override func rightMouseDown(with event: NSEvent) { _ = accessibilityPerformShowMenu() }
  override func isAccessibilitySelected() -> Bool { space?.active == true }
  override func accessibilityPerformShowMenu() -> Bool {
    guard isEnabled, let onManage else { return false }
    onManage(); return true
  }
  override func keyDown(with event: NSEvent) {
    if event.keyCode == 123 { onStep?(-1) }
    else if event.keyCode == 124 { onStep?(1) }
    else if event.keyCode == 125 { _ = accessibilityPerformShowMenu() }
    else if RadiusNativeTabKeyboardInteraction.activates(keyCode: event.keyCode, charactersIgnoringModifiers: event.charactersIgnoringModifiers) { performClick(nil) }
    else { super.keyDown(with: event) }
  }
}

@MainActor
final class RadiusNativeSpacesView: NSView {
  private final class Strip: NSView { override var isFlipped: Bool { true } }
  private final class Scroller: NSScrollView {
    override func scrollWheel(with event: NSEvent) {
      guard let documentView, documentView.bounds.width > contentSize.width else { super.scrollWheel(with: event); return }
      let delta = abs(event.scrollingDeltaX) > abs(event.scrollingDeltaY) ? event.scrollingDeltaX : event.scrollingDeltaY
      let maximum = max(0, documentView.bounds.width - contentSize.width)
      contentView.scroll(to: CGPoint(x: min(maximum, max(0, contentView.bounds.minX - delta)), y: 0))
      reflectScrolledClipView(contentView)
    }
  }
  var onSelect: ((String) -> Void)?
  var onManage: (() -> Void)?
  private var spaces: [RadiusNativeSpace] = []
  private var buttons: [String: RadiusNativeSpaceButton] = [:]
  private var selectionPresentation: [String: CGFloat]?
  private var dark = false
  private var configured = false
  private var lastContrast = false
  var pendingSpaceID: String? { didSet { if oldValue != pendingSpaceID { needsLayout = true } } }
  private let scroll = Scroller()
  private let strip = Strip()
  override var isFlipped: Bool { true }
  override var mouseDownCanMoveWindow: Bool { false }
  var menuAnchorView: NSView {
    guard let active = spaces.first(where: \.active).flatMap({ buttons[$0.id] }), !active.visibleRect.isEmpty else { return self }
    return active
  }

  override init(frame: NSRect) {
    super.init(frame: frame)
    scroll.drawsBackground = false
    scroll.borderType = .noBorder
    scroll.hasHorizontalScroller = false
    scroll.hasVerticalScroller = false
    scroll.horizontalScrollElasticity = .none
    scroll.verticalScrollElasticity = .none
    scroll.documentView = strip
    addSubview(scroll)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  func setSelectionPresentation(_ weights: [String: CGFloat]?) {
    guard selectionPresentation != weights else { return }
    selectionPresentation = weights
    // Only the changing dot layers repaint; the strip never relayouts or
    // scrolls on a gesture sample, including in retained hidden footers.
    for (id, button) in buttons { button.setSelectionWeight(weights.map { $0[id] ?? 0 }) }
  }

  func update(spaces: [RadiusNativeSpace], dark: Bool) {
    let normalized = RadiusNativeSpace.normalized(spaces)
    let contrast = NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
    guard !configured || self.spaces != normalized || self.dark != dark || lastContrast != contrast else { return }
    lastContrast = contrast
    configured = true
    self.spaces = normalized; self.dark = dark
    isHidden = self.spaces.isEmpty
    setAccessibilityElement(true)
    setAccessibilityRole(.radioGroup)
    setAccessibilityLabel("Spaces")
    setAccessibilityIdentifier("radius.native-shell.spaces")
    needsLayout = true
  }
  override func layout() {
    super.layout()
    let visible = spaces
    let ids = Set(visible.map(\.id))
    for (id, button) in buttons where !ids.contains(id) { button.removeFromSuperview(); buttons.removeValue(forKey: id) }
    let density = RadiusNativeSpacesLayout.density(count: visible.count, availableWidth: bounds.width)
    let width = CGFloat(visible.count) * density.targetWidth
    if scroll.frame != bounds { scroll.frame = bounds }
    let stripFrame = CGRect(x: 0, y: 0, width: max(bounds.width, width), height: bounds.height)
    if strip.frame != stripFrame { strip.frame = stripFrame }
    let startX = max(0, (bounds.width - width) / 2)
    // Preserve a manual scroll position across state acknowledgements; only a
    // genuine resize/deletion can clamp it. Selection does not re-center it.
    let origin = CGPoint(x: min(scroll.contentView.bounds.minX, max(0, width - bounds.width)), y: 0)
    if scroll.contentView.bounds.origin != origin { scroll.contentView.scroll(to: origin) }
    for (offset, space) in visible.enumerated() {
      let button = buttons[space.id] ?? RadiusNativeSpaceButton(frame: .zero)
      if button.superview == nil { buttons[space.id] = button; strip.addSubview(button) }
      // Shared boundaries avoid overlapping fractional-width hit targets.
      let minX = startX + CGFloat(offset) * density.targetWidth
      let maxX = startX + CGFloat(offset + 1) * density.targetWidth
      let frame = CGRect(x: minX, y: 0, width: maxX - minX, height: bounds.height)
      if button.frame != frame { button.frame = frame }
      button.setRestingDotDiameter(density.dotDiameter)
      button.setSelectionWeight(selectionPresentation.map { $0[space.id] ?? 0 })
      button.configure(space, dark: dark, pending: pendingSpaceID == space.id)
      button.target = self; button.action = #selector(selectSpace(_:))
      button.onManage = { [weak self] in self?.onManage?() }
      button.onStep = { [weak self] delta in
        guard let self, !self.spaces.isEmpty else { return }
        let index = self.spaces.firstIndex(where: { $0.id == space.id }) ?? 0
        self.onSelect?(self.spaces[(index + delta + self.spaces.count) % self.spaces.count].id)
      }
    }
    setAccessibilityChildren(visible.compactMap { buttons[$0.id] })
  }
  @objc private func selectSpace(_ button: RadiusNativeSpaceButton) {
    guard let space = button.space else { return }
    onSelect?(space.id)
  }
  override func mouseDown(with event: NSEvent) {}
  override func rightMouseDown(with event: NSEvent) { onManage?() }
}
