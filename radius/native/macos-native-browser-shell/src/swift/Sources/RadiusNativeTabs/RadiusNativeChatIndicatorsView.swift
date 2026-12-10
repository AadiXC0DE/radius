import AppKit

/// Presentation-only task annotations. Never changes native tab ordering or focus.
final class RadiusNativeChatIndicatorsView: NSButton {
  var onOpen: (() -> Void)?
  private var annotation: RadiusNativeChatIndicators?
  private var compact = false
  override var isFlipped: Bool { true }
  init() {
    super.init(frame: .zero)
    isBordered = false; title = ""; target = self; action = #selector(openInspector)
    setAccessibilityLabel("Open chat details")
    isHidden = true
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  @objc private func openInspector() { onOpen?() }
  func apply(_ state: RadiusNativeChatIndicators?) {
    guard self.annotation != state else { return }
    self.annotation = state
    isHidden = state == nil || (state?.worktree != true && state?.pullRequest == nil)
    toolTip = state?.tooltip
    setAccessibilityLabel("Open chat details. \(state?.tooltip ?? "")")
    needsDisplay = true
  }
  /// Reserves space before close/audio controls, including when they are hidden.
  func layoutBadge(title: CGRect, pinnedIcon: CGRect? = nil, trailingLimit: CGFloat? = nil) -> CGRect {
    guard !isHidden, let state = annotation else { return title }
    compact = pinnedIcon != nil
    if let icon = pinnedIcon {
      frame = CGRect(x: icon.maxX - 5, y: icon.minY - 5, width: 12, height: 12)
      return title
    }
    let width: CGFloat = CGFloat((state.worktree ? 1 : 0) + (state.pullRequest != nil ? 1 : 0)) * 18
    let trailing = min(title.maxX, trailingLimit ?? title.maxX)
    frame = CGRect(x: max(title.minX, trailing - width), y: title.midY - 10, width: width, height: 20)
    return CGRect(x: title.minX, y: title.minY, width: max(0, frame.minX - title.minX - 4), height: title.height)
  }
  override func draw(_ dirtyRect: NSRect) {
    guard let state = annotation else { return }
    if isHighlighted { NSColor.controlAccentColor.withAlphaComponent(0.12).setFill(); NSBezierPath(roundedRect: bounds, xRadius: 4, yRadius: 4).fill() }
    if compact {
      glyph(in: bounds.insetBy(dx: 1, dy: 1), status: state.pullRequest, worktree: state.pullRequest == nil)
      return
    }
    var x: CGFloat = 1
    if state.worktree { glyph(in: CGRect(x: x, y: 3, width: 14, height: 14), status: nil, worktree: true); x += 18 }
    if let status = state.pullRequest { glyph(in: CGRect(x: x, y: 3, width: 14, height: 14), status: status, worktree: false) }
  }
  private func glyph(in rect: CGRect, status: String?, worktree: Bool) {
    let color: NSColor = status == "merged" ? .systemPurple : status == "closed" ? .systemRed : .secondaryLabelColor
    let symbol: String
    if worktree {
      symbol = "arrow.triangle.branch"
    } else {
      switch status {
      case "merged": symbol = "arrow.triangle.merge"
      case "closed": symbol = "xmark.circle"
      case "draft": symbol = "circle.dotted"
      default: symbol = "arrow.triangle.pull"
      }
    }
    if let source = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(paletteColors: [color])) {
      source.draw(in: rect, from: .zero, operation: .sourceOver,
                  fraction: status == "unknown" ? 0.55 : 1, respectFlipped: true, hints: nil)
    }
    let dot: NSColor? = status == "ready" ? .systemGreen : status == "failed" ? .systemRed : ["pending", "queued"].contains(status ?? "") ? .systemOrange : nil
    if let dot {
      dot.setFill()
      let diameter = rect.width * 0.35
      NSBezierPath(ovalIn: CGRect(x: rect.maxX - diameter, y: rect.maxY - diameter,
                                 width: diameter, height: diameter)).fill()
    }
  }
}
