import AppKit
import Foundation
import QuartzCore

typealias RadiusNativeIntentHandler = ([String: Any]) -> Void

private func radiusImage(fromDataURI value: String) -> NSImage? {
  guard value.hasPrefix("data:"), let comma = value.firstIndex(of: ",") else { return nil }
  let metadata = value[value.startIndex..<comma]
  let payload = String(value[value.index(after: comma)...])
  let data: Data?
  if metadata.contains(";base64") {
    data = Data(base64Encoded: payload)
  } else {
    data = payload.removingPercentEncoding?.data(using: .utf8)
  }
  return data.flatMap(NSImage.init(data:))
}

private final class RadiusNativeShellRootView: NSView {
  var onLayout: (() -> Void)?

  override var isFlipped: Bool { true }

  override func isAccessibilityElement() -> Bool { true }
  override func accessibilityRole() -> NSAccessibility.Role? { .group }
  override func accessibilityLabel() -> String? { "Radius browser chrome" }
  override func accessibilityChildren() -> [Any]? { subviews.filter { !$0.isHidden } }

  override func hitTest(_ point: NSPoint) -> NSView? {
    let hit = super.hitTest(point)
    return hit === self ? nil : hit
  }

  override func layout() {
    super.layout()
    onLayout?()
  }
}

private final class RadiusNativeShellMaterialView: NSVisualEffectView {
  override var isFlipped: Bool { true }
  override var mouseDownCanMoveWindow: Bool { true }
}

private final class RadiusNativeShellDocumentView: NSView {
  override var isFlipped: Bool { true }
  override func isAccessibilityElement() -> Bool { true }
  override func accessibilityRole() -> NSAccessibility.Role? { .list }
  override func accessibilityLabel() -> String? { "Open tabs" }
  override func accessibilityChildren() -> [Any]? { subviews.filter { !$0.isHidden } }
}

private final class RadiusNativeDecorativeView: NSView {
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

private final class RadiusNativeSidebarResizeHandle: NSView {
  var sidebarWidth: CGFloat = 220
  var minimumWidth: CGFloat = 180
  var maximumWidth: CGFloat = 360
  var onResize: ((CGFloat) -> Void)?
  private var dragStartX: CGFloat = 0
  private var dragStartWidth: CGFloat = 220

  override func resetCursorRects() {
    addCursorRect(bounds, cursor: .resizeLeftRight)
  }

  override func mouseDown(with event: NSEvent) {
    dragStartX = event.locationInWindow.x
    dragStartWidth = sidebarWidth
  }

  override func mouseDragged(with event: NSEvent) {
    let width = min(maximumWidth, max(minimumWidth, dragStartWidth + event.locationInWindow.x - dragStartX))
    onResize?(width)
  }
}

private final class RadiusNativeTabRowView: NSView {
  var item: RadiusTabPresentationItem {
    didSet { updatePresentation() }
  }
  var tab: RadiusNativeTab? {
    didSet { updatePresentation() }
  }
  var group: RadiusNativeTabGroup? {
    didSet { updatePresentation() }
  }
  var accentColor = NSColor.controlAccentColor {
    didSet { updatePresentation() }
  }
  var dark = false {
    didSet { updatePresentation() }
  }
  var metrics = RadiusNativeTabMetrics.radiusDefaults {
    didSet { needsLayout = true }
  }
  var motionConfiguration = RadiusNativeMotionConfiguration.radiusDefaults

  var onActivate: ((RadiusTabPresentationItem) -> Void)?
  var onClose: ((RadiusTabPresentationItem) -> Void)?
  var onCommand: ((RadiusTabPresentationItem, String) -> Void)?
  var onBeginDrag: ((RadiusTabPresentationItem, NSPoint) -> Void)?
  var onDrag: ((RadiusTabPresentationItem, NSPoint) -> Void)?
  var onEndDrag: ((RadiusTabPresentationItem, NSPoint) -> Void)?

  private let backgroundView = RadiusNativeDecorativeView()
  private let iconView = NSImageView()
  private let titleLabel = NSTextField(labelWithString: "")
  private let closeButton = NSButton()
  private let statusView = NSImageView()
  private let spinner = NSProgressIndicator()
  private var trackingAreaRef: NSTrackingArea?
  private var hovered = false
  private var mouseDownPoint: NSPoint?
  private var dragging = false
  private var backgroundOpacitySpring: RadiusScalarSpring?
  private var scaleSpring: RadiusScalarSpring?

  init(item: RadiusTabPresentationItem) {
    self.item = item
    super.init(frame: item.frame)
    wantsLayer = true
    layer?.masksToBounds = false

    backgroundView.wantsLayer = true
    addSubview(backgroundView)

    iconView.imageScaling = .scaleProportionallyDown
    iconView.contentTintColor = .secondaryLabelColor
    addSubview(iconView)

    titleLabel.lineBreakMode = .byTruncatingTail
    titleLabel.maximumNumberOfLines = 1
    titleLabel.isSelectable = false
    titleLabel.backgroundColor = .clear
    addSubview(titleLabel)

    closeButton.isBordered = false
    closeButton.imagePosition = .imageOnly
    closeButton.image = NSImage(
      systemSymbolName: "xmark",
      accessibilityDescription: "Close Tab"
    )
    closeButton.toolTip = "Close Tab"
    closeButton.target = self
    closeButton.action = #selector(closePressed)
    addSubview(closeButton)

    statusView.imageScaling = .scaleProportionallyDown
    statusView.contentTintColor = .secondaryLabelColor
    addSubview(statusView)

    spinner.style = .spinning
    spinner.controlSize = .small
    spinner.isDisplayedWhenStopped = false
    addSubview(spinner)

    setAccessibilityElement(true)
    updatePresentation()
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override var isFlipped: Bool { true }
  override var acceptsFirstResponder: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? {
    guard bounds.contains(point), !isHidden, alphaValue > 0.01 else { return nil }
    if !closeButton.isHidden {
      let closePoint = closeButton.convert(point, from: self)
      if closeButton.bounds.contains(closePoint) { return closeButton }
    }
    return self
  }
  override func isAccessibilityElement() -> Bool { true }
  override func accessibilityRole() -> NSAccessibility.Role? {
    item.kind == .groupHeader ? .disclosureTriangle : .button
  }
  override func accessibilityLabel() -> String? { item.title }
  override func accessibilityValue() -> Any? { item.active ? "Selected" : nil }
  override func accessibilityPerformPress() -> Bool {
    onActivate?(item)
    return true
  }

  override func updateTrackingAreas() {
    if let trackingAreaRef { removeTrackingArea(trackingAreaRef) }
    let area = NSTrackingArea(
      rect: bounds,
      options: [.mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect],
      owner: self,
      userInfo: nil
    )
    addTrackingArea(area)
    trackingAreaRef = area
    super.updateTrackingAreas()
  }

  override func layout() {
    super.layout()
    backgroundView.frame = bounds
    let isHeader = item.kind == .groupHeader
    let isPinnedTile = item.kind == .pinnedTab
    let leadingInset: CGFloat = isHeader ? 8 : 8
    let iconSize: CGFloat = isPinnedTile ? 20 : isHeader ? 14 : 16
    let trailingSize: CGFloat = 26
    iconView.frame = CGRect(
      x: isPinnedTile ? (bounds.width - iconSize) / 2 : leadingInset,
      y: (bounds.height - iconSize) / 2,
      width: iconSize,
      height: iconSize
    )
    closeButton.frame = CGRect(
      x: bounds.width - trailingSize - 1,
      y: (bounds.height - trailingSize) / 2,
      width: trailingSize,
      height: trailingSize
    )
    statusView.frame = CGRect(
      x: bounds.width - 22,
      y: (bounds.height - 14) / 2,
      width: 14,
      height: 14
    )
    spinner.frame = statusView.frame
    titleLabel.frame = CGRect(
      x: iconView.frame.maxX + 7,
      y: 0,
      width: max(0, bounds.width - iconView.frame.maxX - 7 - trailingSize - 3),
      height: bounds.height
    )
    titleLabel.isHidden = isPinnedTile
  }

  override func mouseEntered(with event: NSEvent) {
    hovered = true
    updatePresentation()
  }

  func setDraggingPresentation(_ isDragging: Bool) {
    layer?.zPosition = isDragging ? 100 : 0
    layer?.shadowColor = NSColor.black.cgColor
    layer?.shadowOpacity = isDragging ? Float(motionConfiguration.dragLiftShadowOpacity) : 0
    layer?.shadowRadius = isDragging ? 12 : 0
    layer?.shadowOffset = CGSize(width: 0, height: -2)
    let targetScale = isDragging ? CGFloat(motionConfiguration.dragLiftScale) : 1
    let spring = scaleSpring ?? RadiusScalarSpring(
      initialValue: 1,
      environment: self,
      configuration: motionConfiguration
    ) { [weak self] scale in
      self?.layer?.transform = CATransform3DMakeScale(scale, scale, 1)
    }
    scaleSpring = spring
    let currentScale = layer?.presentation()?.value(forKeyPath: "transform.scale.x") as? CGFloat ?? 1
    spring.retarget(
      currentValue: currentScale,
      to: targetScale,
      configuration: motionConfiguration
    )
  }

  override func mouseExited(with event: NSEvent) {
    hovered = false
    updatePresentation()
  }

  override func mouseDown(with event: NSEvent) {
    window?.makeFirstResponder(self)
    mouseDownPoint = convert(event.locationInWindow, from: nil)
    dragging = false
  }

  override func mouseDragged(with event: NSEvent) {
    guard let mouseDownPoint else { return }
    let point = convert(event.locationInWindow, from: nil)
    if !dragging, hypot(point.x - mouseDownPoint.x, point.y - mouseDownPoint.y) >= 4 {
      dragging = true
      onBeginDrag?(item, convert(point, to: nil))
    }
    if dragging { onDrag?(item, convert(point, to: nil)) }
  }

  override func mouseUp(with event: NSEvent) {
    let point = convert(event.locationInWindow, from: nil)
    if dragging {
      onEndDrag?(item, convert(point, to: nil))
    } else {
      onActivate?(item)
    }
    mouseDownPoint = nil
    dragging = false
  }

  override func keyDown(with event: NSEvent) {
    if event.keyCode == 36 || event.charactersIgnoringModifiers == " " {
      onActivate?(item)
      return
    }
    super.keyDown(with: event)
  }

  override func menu(for event: NSEvent) -> NSMenu? {
    let menu = NSMenu()
    if item.kind == .groupHeader {
      let groupEditable = group?.managed != true
      addMenuItem(
        to: menu,
        title: item.collapsed ? "Expand Group" : "Collapse Group",
        command: "toggle-collapsed"
      )
      addMenuItem(to: menu, title: "New Tab in Group", command: "new-tab-in-group")
      if groupEditable {
        addMenuItem(to: menu, title: "Rename Group…", command: "rename-group")
        menu.addItem(.separator())
        addMenuItem(
          to: menu,
          title: item.pinned ? "Unpin Group" : "Pin Group",
          command: item.pinned ? "unpin-group" : "pin-group"
        )
        addMenuItem(to: menu, title: "Ungroup Tabs", command: "ungroup")
      }
      menu.addItem(.separator())
      addMenuItem(to: menu, title: "Close Group", command: "close-group")
      return menu
    }

    addMenuItem(to: menu, title: "New Tab to the Right", command: "new-tab-right")
    addMenuItem(to: menu, title: "Duplicate Tab", command: "duplicate")
    addMenuItem(
      to: menu,
      title: item.pinned ? "Unpin Tab" : "Pin Tab",
      command: item.pinned ? "unpin" : "pin"
    )
    if tab?.audible == true || tab?.muted == true {
      addMenuItem(
        to: menu,
        title: tab?.muted == true ? "Unmute Tab" : "Mute Tab",
        command: tab?.muted == true ? "unmute" : "mute"
      )
    }
    addMenuItem(to: menu, title: "Add to New Group", command: "new-group")
    addMenuItem(to: menu, title: "Split Tab", command: "split")
    if item.tabIds.count > 1 {
      addMenuItem(to: menu, title: "Separate from Split", command: "separate-split")
    }
    menu.addItem(.separator())
    addMenuItem(to: menu, title: "Move Up", command: "move-left")
    addMenuItem(to: menu, title: "Move Down", command: "move-right")
    menu.addItem(.separator())
    addMenuItem(to: menu, title: "Close Other Tabs", command: "close-others")
    addMenuItem(to: menu, title: "Close Tabs Below", command: "close-to-right")
    addMenuItem(to: menu, title: "Close Tab", command: "close")
    return menu
  }

  @objc private func closePressed() {
    onClose?(item)
  }

  @objc private func menuCommand(_ sender: NSMenuItem) {
    guard let command = sender.representedObject as? String else { return }
    onCommand?(item, command)
  }

  private func addMenuItem(to menu: NSMenu, title: String, command: String) {
    let menuItem = NSMenuItem(title: title, action: #selector(menuCommand(_:)), keyEquivalent: "")
    menuItem.target = self
    menuItem.representedObject = command
    menu.addItem(menuItem)
  }

  private func updatePresentation() {
    let isHeader = item.kind == .groupHeader
    let isPinnedTile = item.kind == .pinnedTab
    titleLabel.stringValue = item.title
    titleLabel.font = NSFont.systemFont(
      ofSize: isHeader ? 12 : 13,
      weight: item.active ? .medium : .regular
    )
    titleLabel.textColor = item.active ? .labelColor : .secondaryLabelColor
    setAccessibilityRole(isHeader ? .disclosureTriangle : .button)
    setAccessibilityLabel(item.title)
    setAccessibilityValue(item.active ? "Selected" : nil)

    if isHeader {
      iconView.image = NSImage(
        systemSymbolName: item.collapsed ? "chevron.right" : "chevron.down",
        accessibilityDescription: item.collapsed ? "Expand Group" : "Collapse Group"
      )
    } else if let favicon = tab?.favicons.first.flatMap(radiusImage(fromDataURI:)) {
      iconView.image = favicon
      iconView.contentTintColor = nil
    } else if item.tabIds.count > 1 {
      iconView.image = NSImage(systemSymbolName: "rectangle.split.2x1", accessibilityDescription: "Split Tab")
      iconView.contentTintColor = .secondaryLabelColor
    } else if item.pinned {
      iconView.image = NSImage(systemSymbolName: "pin.fill", accessibilityDescription: "Pinned Tab")
      iconView.contentTintColor = .secondaryLabelColor
    } else {
      iconView.image = NSImage(systemSymbolName: "globe", accessibilityDescription: nil)
      iconView.contentTintColor = .secondaryLabelColor
    }

    let isLoading = tab?.loading == true
    if isLoading { spinner.startAnimation(nil) } else { spinner.stopAnimation(nil) }
    statusView.isHidden = isLoading || !(tab?.audible == true || tab?.muted == true)
    statusView.image = NSImage(
      systemSymbolName: tab?.muted == true ? "speaker.slash.fill" : "speaker.wave.2.fill",
      accessibilityDescription: tab?.muted == true ? "Muted" : "Playing Audio"
    )
    closeButton.isHidden = isHeader || isPinnedTile || (!hovered && !item.active) || isLoading
    spinner.isHidden = !isLoading
    statusView.isHidden = isPinnedTile || statusView.isHidden

    backgroundView.layer?.cornerRadius = CGFloat(
      isPinnedTile ? metrics.pinnedTileCornerRadius : metrics.rowCornerRadius
    )
    layer?.borderWidth = 0
    var backgroundColor = NSColor.clear
    var backgroundOpacity: CGFloat = 0
    if isHeader {
      backgroundColor = NSColor.labelColor.withAlphaComponent(dark ? 0.12 : 0.07)
      backgroundOpacity = hovered ? 1 : 0
      layer?.shadowOpacity = 0
    } else if isPinnedTile {
      let tileBackground = dark
        ? NSColor(calibratedWhite: 0.14, alpha: 0.9).blended(withFraction: 0.10, of: accentColor)
        : NSColor.white.withAlphaComponent(0.65).blended(withFraction: 0.12, of: accentColor)
      backgroundColor = item.active
        ? dark ? NSColor(calibratedWhite: 0.20, alpha: 0.96) : NSColor.white
        : hovered ? tileBackground?.highlight(withLevel: 0.08) ?? tileBackground ?? .clear : tileBackground ?? .clear
      backgroundOpacity = 1
      layer?.borderWidth = 1
      layer?.borderColor = accentColor.withAlphaComponent(item.active ? 0.22 : 0.14).cgColor
      layer?.shadowColor = NSColor.black.cgColor
      layer?.shadowOpacity = item.active ? (dark ? 0.20 : 0.08) : 0
      layer?.shadowRadius = item.active ? 5 : 0
      layer?.shadowOffset = CGSize(width: 0, height: -1)
    } else if item.active {
      backgroundColor = dark
        ? NSColor(calibratedWhite: 0.20, alpha: 0.96)
        : NSColor.white
      backgroundOpacity = 1
      layer?.shadowColor = NSColor.black.cgColor
      layer?.shadowOpacity = dark ? 0.18 : 0.07
      layer?.shadowRadius = 4
      layer?.shadowOffset = CGSize(width: 0, height: -1)
    } else if hovered {
      backgroundColor = NSColor.labelColor.withAlphaComponent(dark ? 0.10 : 0.06)
      backgroundOpacity = 1
      layer?.shadowOpacity = 0
    } else {
      layer?.shadowOpacity = 0
    }
    backgroundView.layer?.backgroundColor = backgroundColor.cgColor
    let spring = backgroundOpacitySpring ?? RadiusScalarSpring(
      initialValue: backgroundView.alphaValue,
      environment: self,
      configuration: motionConfiguration
    ) { [weak backgroundView] value in
      backgroundView?.alphaValue = value
    }
    backgroundOpacitySpring = spring
    spring.retarget(
      currentValue: backgroundView.alphaValue,
      to: backgroundOpacity,
      configuration: motionConfiguration
    )
    needsLayout = true
  }
}

@MainActor
final class RadiusNativeBrowserShellController: NSObject, NSSearchFieldDelegate {
  private(set) var state: RadiusNativeBrowserShellState
  private weak var sourceView: NSView?
  private weak var parentWindow: NSWindow?
  private let intentHandler: RadiusNativeIntentHandler

  private let rootView = RadiusNativeShellRootView(frame: .zero)
  private let sidebarView = RadiusNativeShellMaterialView(frame: .zero)
  private let toolbarView = RadiusNativeShellMaterialView(frame: .zero)
  private let profileLabel = NSTextField(labelWithString: "")
  private let tabScrollView = NSScrollView(frame: .zero)
  private let tabDocumentView = RadiusNativeShellDocumentView(frame: .zero)
  private let addressField = NSSearchField(frame: .zero)
  private let sidebarButton = NSButton()
  private let backButton = NSButton()
  private let forwardButton = NSButton()
  private let reloadButton = NSButton()
  private let addTabButton = NSButton()
  private let sidebarResizeHandle = RadiusNativeSidebarResizeHandle(frame: .zero)
  private let motionCoordinator = RadiusTabMotionCoordinator()

  private var rowViews: [String: RadiusNativeTabRowView] = [:]
  private var groupBackgroundViews: [String: NSView] = [:]
  private var presentationItems: [RadiusTabPresentationItem] = []
  private var isAttached = false
  private var draggedItemID: String?
  private var dragStartPoint: NSPoint = .zero
  private var dragStartFrame: CGRect = .zero
  private var dragTargetIndex: Int?
  private var dragVelocityY: CGFloat = 0
  private var lastDragPoint: NSPoint = .zero
  private var lastDragTimestamp: CFTimeInterval = 0
  private var sidebarWidthOverride: CGFloat?

  init(
    sourceView: NSView,
    state: RadiusNativeBrowserShellState,
    intentHandler: @escaping RadiusNativeIntentHandler
  ) {
    self.sourceView = sourceView
    self.state = state
    self.intentHandler = intentHandler
    super.init()
  }

  func attach() -> Bool {
    guard !isAttached,
          let sourceView,
          let window = sourceView.window,
          let container = window.contentView,
          !container.bounds.isEmpty else {
      return false
    }
    parentWindow = window

    rootView.frame = container.bounds
    rootView.autoresizingMask = [.width, .height]
    rootView.wantsLayer = true
    rootView.layer?.backgroundColor = NSColor.clear.cgColor
    rootView.layer?.zPosition = 2_000
    rootView.setAccessibilityElement(true)
    rootView.setAccessibilityRole(.group)
    rootView.setAccessibilityLabel("Radius browser chrome")
    rootView.onLayout = { [weak self] in self?.layoutChrome(animated: false) }
    container.addSubview(rootView, positioned: .above, relativeTo: nil)
    let windowAccessibilityChildren = window.accessibilityChildren() ?? []
    if !windowAccessibilityChildren.contains(where: { ($0 as AnyObject) === rootView }) {
      window.setAccessibilityChildren(windowAccessibilityChildren + [rootView])
    }

    sidebarView.material = .sidebar
    sidebarView.blendingMode = .behindWindow
    sidebarView.state = .followsWindowActiveState
    sidebarView.setAccessibilityElement(true)
    sidebarView.setAccessibilityRole(.group)
    sidebarView.setAccessibilityLabel("Tabs sidebar")
    rootView.addSubview(sidebarView)

    toolbarView.material = .headerView
    toolbarView.blendingMode = .behindWindow
    toolbarView.state = .followsWindowActiveState
    toolbarView.setAccessibilityElement(true)
    toolbarView.setAccessibilityRole(.toolbar)
    toolbarView.setAccessibilityLabel("Browser toolbar")
    rootView.addSubview(toolbarView)

    profileLabel.font = .systemFont(ofSize: 13, weight: .semibold)
    profileLabel.lineBreakMode = .byTruncatingTail
    sidebarView.addSubview(profileLabel)

    configureSymbolButton(addTabButton, symbol: "plus", label: "New Tab", action: #selector(newTab))
    sidebarView.addSubview(addTabButton)

    tabScrollView.drawsBackground = false
    tabScrollView.borderType = .noBorder
    tabScrollView.hasVerticalScroller = true
    tabScrollView.autohidesScrollers = true
    tabScrollView.scrollerStyle = .overlay
    tabScrollView.documentView = tabDocumentView
    sidebarView.addSubview(tabScrollView)

    sidebarResizeHandle.onResize = { [weak self] width in
      guard let self else { return }
      self.sidebarWidthOverride = width
      self.layoutChrome(animated: false)
      self.emit(action: "resize-sidebar", width: Double(width))
    }
    rootView.addSubview(sidebarResizeHandle)

    configureSymbolButton(backButton, symbol: "chevron.left", label: "Back", action: #selector(goBack))
    configureSymbolButton(forwardButton, symbol: "chevron.right", label: "Forward", action: #selector(goForward))
    configureSymbolButton(reloadButton, symbol: "arrow.clockwise", label: "Reload", action: #selector(reload))
    configureSymbolButton(
      sidebarButton,
      symbol: "sidebar.left",
      label: "Toggle Sidebar",
      action: #selector(toggleSidebar)
    )
    toolbarView.addSubview(sidebarButton)
    toolbarView.addSubview(backButton)
    toolbarView.addSubview(forwardButton)
    toolbarView.addSubview(reloadButton)

    addressField.placeholderString = "Search or enter address"
    addressField.font = .systemFont(ofSize: 13)
    addressField.focusRingType = .default
    addressField.target = self
    addressField.action = #selector(navigate)
    addressField.delegate = self
    addressField.setAccessibilityLabel("Address and search")
    toolbarView.addSubview(addressField)

    NotificationCenter.default.addObserver(
      self,
      selector: #selector(parentWindowWillClose),
      name: NSWindow.willCloseNotification,
      object: window
    )
    isAttached = true
    update(state: state, animated: false)
    return true
  }

  func update(state: RadiusNativeBrowserShellState, animated: Bool = true) {
    guard isAttached else { return }
    self.state = state
    sidebarWidthOverride = nil
    rootView.appearance = NSAppearance(named: state.dark ? .darkAqua : .aqua)
    profileLabel.stringValue = state.profileName
    backButton.isEnabled = state.canGoBack
    forwardButton.isEnabled = state.canGoForward
    configureSymbolButton(
      reloadButton,
      symbol: state.loading ? "xmark" : "arrow.clockwise",
      label: state.loading ? "Stop" : "Reload",
      action: #selector(reload)
    )
    if parentWindow?.firstResponder !== addressField.currentEditor() {
      addressField.stringValue = state.activeAddressDisplayValue
    }
    layoutChrome(animated: animated)
  }

  func detach() {
    guard isAttached else { return }
    NotificationCenter.default.removeObserver(self)
    motionCoordinator.removeAll()
    rowViews.removeAll()
    groupBackgroundViews.removeAll()
    presentationItems.removeAll()
    if let parentWindow {
      let remainingChildren = parentWindow.accessibilityChildren()?.filter {
        ($0 as AnyObject) !== rootView
      }
      parentWindow.setAccessibilityChildren(remainingChildren)
    }
    rootView.removeFromSuperview()
    rootView.onLayout = nil
    isAttached = false
  }

  func focusAddress() -> Bool {
    guard let parentWindow else { return false }
    addressField.stringValue = state.activeAddressEditValue
    parentWindow.makeFirstResponder(addressField)
    addressField.selectText(nil)
    return true
  }

  func control(
    _ control: NSControl,
    textView: NSTextView,
    doCommandBy commandSelector: Selector
  ) -> Bool {
    if control === addressField, commandSelector == #selector(NSResponder.cancelOperation(_:)) {
      addressField.stringValue = state.activeAddressDisplayValue
      parentWindow?.makeFirstResponder(nil)
      return true
    }
    return false
  }

  private func layoutChrome(animated: Bool) {
    guard isAttached else { return }
    let metrics = state.metrics
    let sidebarWidth = sidebarWidthOverride ?? CGFloat(metrics.sidebarWidth)
    let toolbarHeight = CGFloat(metrics.toolbarHeight)
    let effectiveSidebarWidth: CGFloat = state.sidebarCollapsed ? 0 : sidebarWidth
    motionCoordinator.setFrame(
      CGRect(
        x: state.sidebarCollapsed ? -sidebarWidth : 0,
        y: 0,
        width: sidebarWidth,
        height: rootView.bounds.height
      ),
      for: sidebarView,
      key: "chrome:sidebar",
      animated: animated,
      configuration: state.motion
    )
    sidebarView.isHidden = false
    sidebarView.setAccessibilityHidden(state.sidebarCollapsed)
    motionCoordinator.setOpacity(
      state.sidebarCollapsed ? 0 : 1,
      for: sidebarView,
      key: "chrome:sidebar-opacity",
      animated: animated,
      configuration: state.motion
    )
    sidebarResizeHandle.sidebarWidth = sidebarWidth
    sidebarResizeHandle.minimumWidth = CGFloat(metrics.sidebarMinimumWidth)
    sidebarResizeHandle.maximumWidth = CGFloat(metrics.sidebarMaximumWidth)
    sidebarResizeHandle.isHidden = state.sidebarCollapsed
    sidebarResizeHandle.frame = CGRect(
      x: sidebarWidth - 3,
      y: CGFloat(metrics.sidebarHeaderHeight),
      width: 6,
      height: max(0, rootView.bounds.height - CGFloat(metrics.sidebarHeaderHeight))
    )
    let toolbarFrame = CGRect(
      x: effectiveSidebarWidth,
      y: 0,
      width: max(0, rootView.bounds.width - effectiveSidebarWidth),
      height: toolbarHeight
    )
    motionCoordinator.setFrame(
      toolbarFrame,
      for: toolbarView,
      key: "chrome:toolbar",
      animated: animated,
      configuration: state.motion
    )

    profileLabel.frame = CGRect(
      x: 72,
      y: 13,
      width: max(20, sidebarWidth - 126),
      height: 22
    )
    addTabButton.frame = CGRect(x: sidebarWidth - 40, y: 10, width: 30, height: 30)
    tabScrollView.frame = CGRect(
      x: 0,
      y: CGFloat(metrics.sidebarHeaderHeight),
      width: sidebarWidth,
      height: max(0, sidebarView.bounds.height - CGFloat(metrics.sidebarHeaderHeight))
    )

    let buttonY = (toolbarHeight - 30) / 2
    let leadingOffset: CGFloat = state.sidebarCollapsed ? 78 : 0
    sidebarButton.frame = CGRect(x: leadingOffset + 6, y: buttonY, width: 30, height: 30)
    backButton.frame = CGRect(x: leadingOffset + 38, y: buttonY, width: 30, height: 30)
    forwardButton.frame = CGRect(x: leadingOffset + 70, y: buttonY, width: 30, height: 30)
    reloadButton.frame = CGRect(x: leadingOffset + 102, y: buttonY, width: 30, height: 30)
    addressField.frame = CGRect(
      x: leadingOffset + 142,
      y: buttonY,
      width: max(80, toolbarFrame.width - leadingOffset - 156),
      height: 30
    )

    reconcileRows(animated: animated)
  }

  private func reconcileRows(animated: Bool) {
    let nextItems = RadiusTabLayoutEngine.presentationItems(
      state: state,
      contentWidth: CGFloat(state.metrics.sidebarWidth)
    )
    let motionPlan = RadiusTabLayoutEngine.motionPlan(
      previous: presentationItems,
      next: nextItems
    )
    let nextIDs = Set(nextItems.map(\.id))
    let tabsById = Dictionary(uniqueKeysWithValues: state.tabs.map { ($0.tabId, $0) })
    let groupsById = Dictionary(uniqueKeysWithValues: state.tabGroups.map { ($0.id, $0) })
    let accent = NSColor.radiusHex(state.accentColor, fallback: .controlAccentColor)

    let visibleGroupIDs = Set(nextItems.compactMap(\.groupId))
    for groupId in visibleGroupIDs {
      let groupItems = nextItems.filter { $0.groupId == groupId }
      guard let first = groupItems.first, let last = groupItems.last else { continue }
      let background = groupBackgroundViews[groupId] ?? RadiusNativeDecorativeView(frame: .zero)
      if groupBackgroundViews[groupId] == nil {
        background.wantsLayer = true
        groupBackgroundViews[groupId] = background
        tabDocumentView.addSubview(background, positioned: .below, relativeTo: nil)
      }
      background.layer?.cornerRadius = CGFloat(state.metrics.rowCornerRadius)
      background.layer?.backgroundColor = NSColor.labelColor
        .withAlphaComponent(state.dark ? 0.11 : 0.055).cgColor
      background.layer?.borderWidth = 1
      background.layer?.borderColor = NSColor.labelColor
        .withAlphaComponent(state.dark ? 0.12 : 0.05).cgColor
      let groupFrame = CGRect(
        x: CGFloat(state.metrics.normalLeftInset),
        y: first.frame.minY,
        width: max(
          0,
          CGFloat(state.metrics.sidebarWidth)
            - CGFloat(state.metrics.normalLeftInset)
            - CGFloat(state.metrics.groupHeaderRightInset)
        ),
        height: last.frame.maxY - first.frame.minY
      )
      motionCoordinator.setFrame(
        groupFrame,
        for: background,
        key: "group-background:\(groupId)",
        animated: animated,
        configuration: state.motion
      )
      let active = groupsById[groupId]?.tabIds.contains(state.activeTabId ?? -1) == true
      motionCoordinator.setOpacity(
        active ? 1 : 0,
        for: background,
        key: "group-background-opacity:\(groupId)",
        animated: animated,
        configuration: state.motion
      )
    }

    let staleGroupIDs = groupBackgroundViews.keys.filter { !visibleGroupIDs.contains($0) }
    for groupId in staleGroupIDs {
      guard let background = groupBackgroundViews[groupId] else { continue }
      background.removeFromSuperview()
      groupBackgroundViews.removeValue(forKey: groupId)
      motionCoordinator.remove(key: "group-background:\(groupId)")
      motionCoordinator.remove(key: "group-background-opacity:\(groupId)")
    }

    for item in nextItems {
      let row = rowViews[item.id] ?? RadiusNativeTabRowView(item: item)
      if rowViews[item.id] == nil {
        rowViews[item.id] = row
        tabDocumentView.addSubview(row)
        row.onActivate = { [weak self] in self?.activate($0) }
        row.onClose = { [weak self] in self?.close($0) }
        row.onCommand = { [weak self] item, command in self?.runCommand(item, command: command) }
        row.onBeginDrag = { [weak self] item, point in self?.beginDrag(item, point: point) }
        row.onDrag = { [weak self] item, point in self?.continueDrag(item, point: point) }
        row.onEndDrag = { [weak self] item, point in self?.endDrag(item, point: point) }
      }
      row.item = item
      row.motionConfiguration = state.motion
      row.tab = item.tabIds.compactMap { tabsById[$0] }.first
      row.group = item.groupId.flatMap { groupsById[$0] }
      row.metrics = state.metrics
      row.accentColor = accent
      row.dark = state.dark
    }

    for (id, row) in rowViews where !nextIDs.contains(id) {
      motionCoordinator.setOpacity(
        0,
        for: row,
        key: "opacity:\(id)",
        animated: animated,
        configuration: state.motion
      )
      let removalDelay = state.motion.reducedMotion ? 0 : max(0.05, state.motion.rowDurationMilliseconds / 1_000)
      DispatchQueue.main.asyncAfter(deadline: .now() + removalDelay) { [weak self, weak row] in
        guard let self, let row, !nextIDs.contains(id) else { return }
        row.removeFromSuperview()
        self.rowViews.removeValue(forKey: id)
        self.motionCoordinator.remove(key: id)
        self.motionCoordinator.remove(key: "opacity:\(id)")
      }
    }

    for instruction in motionPlan {
      switch instruction {
      case .insert(let id, let from, let to):
        guard let row = rowViews[id] else { continue }
        row.alphaValue = 0
        motionCoordinator.setFrame(
          to,
          for: row,
          key: id,
          animated: animated,
          configuration: state.motion,
          initialFrame: from
        )
        motionCoordinator.setOpacity(
          1,
          for: row,
          key: "opacity:\(id)",
          animated: animated,
          configuration: state.motion
        )
      case .move(let id, let from, let to):
        guard let row = rowViews[id], draggedItemID != id else { continue }
        motionCoordinator.setFrame(
          to,
          for: row,
          key: id,
          animated: animated,
          configuration: state.motion,
          initialFrame: from
        )
      case .hold(let id, let frame):
        guard let row = rowViews[id], draggedItemID != id else { continue }
        motionCoordinator.setFrame(
          frame,
          for: row,
          key: id,
          animated: false,
          configuration: state.motion
        )
      case .remove(let id, let from, let to):
        guard let row = rowViews[id] else { continue }
        motionCoordinator.setFrame(
          to,
          for: row,
          key: id,
          animated: animated,
          configuration: state.motion,
          initialFrame: from
        )
      }
    }

    presentationItems = nextItems
    tabDocumentView.frame = CGRect(
      x: 0,
      y: 0,
      width: CGFloat(state.metrics.sidebarWidth),
      height: RadiusTabLayoutEngine.contentHeight(for: nextItems, metrics: state.metrics)
    )
    tabDocumentView.setAccessibilityElement(true)
    tabDocumentView.setAccessibilityRole(.list)
    tabDocumentView.setAccessibilityLabel("Open tabs")
    tabDocumentView.setAccessibilityChildren(nextItems.compactMap { rowViews[$0.id] })
    NSAccessibility.post(element: rootView, notification: .layoutChanged)
  }

  private func activate(_ item: RadiusTabPresentationItem) {
    if item.kind == .groupHeader, let groupId = item.groupId {
      emit(action: "group-command", groupId: groupId, command: "toggle-collapsed")
      return
    }
    guard let tabId = preferredTabId(for: item) else { return }
    emit(action: "activate-tab", tabId: tabId)
  }

  private func close(_ item: RadiusTabPresentationItem) {
    guard let tabId = preferredTabId(for: item) else { return }
    emit(action: "close-tab", tabId: tabId)
  }

  private func runCommand(_ item: RadiusTabPresentationItem, command: String) {
    if item.kind == .groupHeader, let groupId = item.groupId {
      if command == "rename-group" {
        presentRenameGroup(groupId: groupId)
      } else {
        emit(action: "group-command", groupId: groupId, command: command)
      }
    } else if let tabId = preferredTabId(for: item) {
      emit(action: "tab-command", tabId: tabId, command: command)
    }
  }

  private func preferredTabId(for item: RadiusTabPresentationItem) -> Int? {
    if let activeTabId = state.activeTabId, item.tabIds.contains(activeTabId) {
      return activeTabId
    }
    return item.tabIds.first
  }

  private func presentRenameGroup(groupId: String) {
    guard let parentWindow,
          let group = state.tabGroups.first(where: { $0.id == groupId }) else { return }
    let alert = NSAlert()
    alert.messageText = "Rename Tab Group"
    alert.informativeText = "Enter a name for this tab group."
    alert.addButton(withTitle: "Rename")
    alert.addButton(withTitle: "Cancel")
    let field = NSTextField(string: group.name)
    field.frame = CGRect(x: 0, y: 0, width: 280, height: 24)
    field.selectText(nil)
    alert.accessoryView = field
    alert.beginSheetModal(for: parentWindow) { [weak self] response in
      guard response == .alertFirstButtonReturn else { return }
      let name = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !name.isEmpty else { return }
      self?.emit(
        action: "group-command",
        groupId: groupId,
        command: "rename-group",
        value: name
      )
    }
  }

  private func beginDrag(_ item: RadiusTabPresentationItem, point: NSPoint) {
    guard let row = rowViews[item.id] else { return }
    draggedItemID = item.id
    dragStartPoint = point
    dragStartFrame = row.frame
    dragTargetIndex = presentationItems.firstIndex(where: { $0.id == item.id })
    dragVelocityY = 0
    lastDragPoint = point
    lastDragTimestamp = CACurrentMediaTime()
    motionCoordinator.stopFrame(key: item.id, at: row.frame)
    row.setDraggingPresentation(true)
  }

  private func continueDrag(_ item: RadiusTabPresentationItem, point: NSPoint) {
    guard draggedItemID == item.id, let row = rowViews[item.id] else { return }
    let timestamp = CACurrentMediaTime()
    let elapsed = timestamp - lastDragTimestamp
    if elapsed > 0 {
      dragVelocityY = (point.y - lastDragPoint.y) / CGFloat(elapsed)
    }
    lastDragPoint = point
    lastDragTimestamp = timestamp
    let deltaY = point.y - dragStartPoint.y
    row.frame.origin.y = dragStartFrame.origin.y + deltaY
    let centerY = row.frame.midY
    let candidates = presentationItems.enumerated().filter { $0.element.kind == item.kind }
    dragTargetIndex = candidates.min(by: {
      abs($0.element.frame.midY - centerY) < abs($1.element.frame.midY - centerY)
    })?.offset
  }

  private func endDrag(_ item: RadiusTabPresentationItem, point: NSPoint) {
    guard draggedItemID == item.id, let row = rowViews[item.id] else { return }
    row.setDraggingPresentation(false)
    let sourceIndex = presentationItems.firstIndex(where: { $0.id == item.id })
    let targetIndex = dragTargetIndex
    draggedItemID = nil
    dragTargetIndex = nil
    if let targetIndex, targetIndex != sourceIndex,
       let targetItem = presentationItems[safe: targetIndex] {
      if item.kind == .groupHeader, let groupId = item.groupId {
        let groupIndex = presentationItems
          .filter { $0.kind == .groupHeader }
          .firstIndex(where: { $0.id == targetItem.id }) ?? targetIndex
        emit(action: "reorder-group", groupId: groupId, index: groupIndex)
      } else if let tabId = preferredTabId(for: item),
                let targetTabId = preferredTabId(for: targetItem) {
        let targetGroupTabIndex = targetItem.groupId.flatMap { groupId in
          state.tabGroups.first(where: { $0.id == groupId })?.tabIds.firstIndex(of: targetTabId)
        }
        emit(
          action: "reorder-tab",
          tabId: tabId,
          index: targetIndex,
          targetTabId: targetTabId,
          targetGroupId: targetItem.groupId,
          targetGroupTabIndex: targetGroupTabIndex
        )
      }
    }
    let targetFrame = presentationItems.first(where: { $0.id == item.id })?.frame ?? dragStartFrame
    motionCoordinator.setFrame(
      targetFrame,
      for: row,
      key: item.id,
      animated: true,
      configuration: state.motion,
      velocity: CGRect(x: 0, y: dragVelocityY, width: 0, height: 0)
    )
  }

  @objc private func newTab() {
    emit(action: "new-tab")
    _ = focusAddress()
  }

  @objc private func toggleSidebar() {
    emit(action: "toggle-sidebar")
  }

  @objc private func goBack() {
    emit(action: "go-back")
  }

  @objc private func goForward() {
    emit(action: "go-forward")
  }

  @objc private func reload() {
    emit(action: state.loading ? "stop" : "reload")
  }

  @objc private func navigate() {
    emit(action: "navigate", value: addressField.stringValue)
  }

  @objc private func parentWindowWillClose() {
    detach()
  }

  private func configureSymbolButton(
    _ button: NSButton,
    symbol: String,
    label: String,
    action: Selector
  ) {
    button.isBordered = false
    button.imagePosition = .imageOnly
    button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: label)
    button.toolTip = label
    button.target = self
    button.action = action
    button.setAccessibilityLabel(label)
  }

  private func emit(
    action: String,
    tabId: Int? = nil,
    groupId: String? = nil,
    command: String? = nil,
    index: Int? = nil,
    targetTabId: Int? = nil,
    targetGroupId: String? = nil,
    targetGroupTabIndex: Int? = nil,
    width: Double? = nil,
    value: String? = nil
  ) {
    var payload: [String: Any] = [
      "shellId": state.shellId,
      "action": action,
    ]
    if let tabId { payload["tabId"] = tabId }
    if let groupId { payload["groupId"] = groupId }
    if let command { payload["command"] = command }
    if let index { payload["index"] = index }
    if let targetTabId { payload["targetTabId"] = targetTabId }
    if let targetGroupId { payload["targetGroupId"] = targetGroupId }
    if let targetGroupTabIndex { payload["targetGroupTabIndex"] = targetGroupTabIndex }
    if targetGroupId == nil, action == "reorder-tab" { payload["targetGroupId"] = NSNull() }
    if targetGroupTabIndex == nil, action == "reorder-tab" { payload["targetGroupTabIndex"] = NSNull() }
    if let width { payload["width"] = width }
    if let value { payload["value"] = value }
    intentHandler(payload)
  }
}

private extension Array {
  subscript(safe index: Index) -> Element? {
    indices.contains(index) ? self[index] : nil
  }
}
