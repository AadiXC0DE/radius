import AppKit

struct RadiusNativeBlankPagePlan: Equatable {
  let id: String
  let frame: CGRect
  let emptyWindow: Bool

  static func make(state: RadiusNativeBrowserShellState, geometry: RadiusNativeBrowserGeometryLayout,
    splitViewports: [RadiusNativeBrowserSplitViewportGeometry]) -> [Self] {
    guard !state.contentFullscreen, !state.browserContentHidden,
      state.chatPanel.mode != .fullscreen else { return [] }
    if RadiusNativeWindowBackdropGeometry.hasEmptyCanvas(state), let frame = geometry.browserCardFrame {
      return [.init(id: "empty-window", frame: frame, emptyWindow: true)]
    }
    // Never mistake a loading, hidden, or unattached real page for a blank.
    let blankIDs = Set(state.tabs.filter { $0.url == "about:blank" && !$0.loading }.map(\.tabId))
    if !splitViewports.isEmpty {
      return splitViewports.compactMap { pane in
        guard pane.tabId == pane.targetWebContentsId, blankIDs.contains(pane.tabId) else { return nil }
        return .init(id: pane.cellId, frame: pane.viewportRect.cgRect, emptyWindow: false)
      }
    }
    guard let active = state.activeTabId, blankIDs.contains(active), state.singlePaneLayout.enabled,
      state.singlePaneLayout.targetWebContentsId == active, let frame = geometry.viewportRect else { return [] }
    return [.init(id: "tab-\(active)", frame: frame, emptyWindow: false)]
  }
}

/// Content, not chrome: a quiet opaque canvas surrounded by the glass shell.
/// Passive by design; native page/palette focus and split hit testing stay intact.
@MainActor
final class RadiusNativeBlankPageView: NSView {
  private let symbol = NSImageView(frame: .zero)
  private let title = RadiusNativeTextField(labelWithString: "Room for something new")
  private let hint = RadiusNativeTextField(wrappingLabelWithString: "")
  override var isFlipped: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    wantsLayer = true
    layer?.cornerRadius = 10
    layer?.masksToBounds = true
    symbol.image = NSImage(systemSymbolName: "sparkle.magnifyingglass", accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 28, weight: .light))
    symbol.imageScaling = .scaleProportionallyDown
    symbol.setAccessibilityHidden(true)
    title.font = .systemFont(ofSize: 22, weight: .semibold)
    title.alignment = .center
    title.lineBreakMode = .byTruncatingTail
    hint.font = .systemFont(ofSize: 13)
    hint.alignment = .center
    for view in [symbol, title, hint] { addSubview(view) }
    setAccessibilityIdentifier("radius.native-shell.blank-page")
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  func update(dark: Bool, emptyWindow: Bool) {
    appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    layer?.backgroundColor = NSColor(calibratedWhite: dark ? 0.105 : 0.98, alpha: 1).cgColor
    symbol.contentTintColor = NSColor(calibratedWhite: dark ? 0.65 : 0.48, alpha: 1)
    title.textColor = NSColor(calibratedWhite: dark ? 0.88 : 0.22, alpha: 1)
    hint.textColor = NSColor(calibratedWhite: dark ? 0.65 : 0.43, alpha: 1)
    hint.stringValue = "Press \(emptyWindow ? "⌘T" : "⌘L") to search, start a chat, or open a terminal."
    needsLayout = true
  }

  override func layout() {
    super.layout()
    let width = max(0, min(380, bounds.width - 40))
    let x = (bounds.width - width) / 2
    let y = max(12, (bounds.height - 136) / 2)
    symbol.frame = .init(x: (bounds.width - 40) / 2, y: y, width: 40, height: 40)
    title.font = .systemFont(ofSize: bounds.width < 320 ? 18 : 22, weight: .semibold)
    title.frame = .init(x: x, y: y + 56, width: width, height: 30)
    hint.frame = .init(x: x, y: y + 94, width: width, height: 40)
    symbol.isHidden = bounds.height < 170
    title.isHidden = bounds.height < 120
    hint.isHidden = bounds.height < 120
  }
}
