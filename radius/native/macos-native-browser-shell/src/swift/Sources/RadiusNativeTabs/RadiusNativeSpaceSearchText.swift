import AppKit
import QuartzCore

/// Presentation-only text above the fixed address bar. Retained shells can
/// supply both labels while their owning root views remain hidden/inactive.
@MainActor
final class RadiusNativeSpaceSearchText: NSView {
  private let content = RadiusNativeSpaceLayerContainer(frame: .zero)
  private let label = RadiusNativeTextField(labelWithString: "")
  private weak var source: NSTextField?
  private var sourceWasHidden = false

  override var isFlipped: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
  override func isAccessibilityElement() -> Bool { false }

  init() {
    super.init(frame: .zero)
    wantsLayer = true; clipsToBounds = true; layer?.masksToBounds = true
    layer?.zPosition = 2_001
    identifier = .init("radius.space.search-text")
    setAccessibilityHidden(true)
    label.isSelectable = false; label.drawsBackground = false
    label.maximumNumberOfLines = 1; label.lineBreakMode = .byTruncatingTail
    label.wantsLayer = true
    addSubview(content); content.addSubview(label)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  func present(_ field: NSTextField, in host: NSView, translation: CGFloat, opacity: CGFloat = 1) {
    CATransaction.begin(); CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    if source !== field {
      restore()
      source = field; sourceWasHidden = field.isHidden
    }
    if superview !== host { host.addSubview(self, positioned: .above, relativeTo: nil) }
    let nextFrame = field.convert(field.bounds, to: host)
    if frame != nextFrame { frame = nextFrame }
    if content.frame != bounds { content.frame = bounds }
    if label.frame != bounds { label.frame = bounds }
    if !label.attributedStringValue.isEqual(to: field.attributedStringValue) {
      label.attributedStringValue = field.attributedStringValue
    }
    label.alignment = field.alignment
    label.cell?.usesSingleLineMode = field.cell?.usesSingleLineMode ?? true
    if appearance?.name != field.effectiveAppearance.name { appearance = field.effectiveAppearance }
    if !field.isHidden { field.isHidden = true }
    isHidden = frame.isEmpty || sourceWasHidden
    alphaValue = opacity
    // Keep NSTextField's model frame visible so AppKit rasterizes both labels.
    content.translateChildren(x: translation)
  }

  func restore() {
    guard source != nil || superview != nil else { return }
    source?.isHidden = sourceWasHidden
    source = nil
    removeFromSuperview()
  }
}
