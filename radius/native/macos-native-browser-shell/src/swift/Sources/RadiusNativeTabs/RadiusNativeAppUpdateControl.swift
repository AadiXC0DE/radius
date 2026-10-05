import AppKit

public enum RadiusNativeAppUpdateAction: String, Codable, Sendable {
  case downloadUpdate = "download-update"
  case installUpdate = "install-update"
}

struct RadiusNativeAppUpdatePresentation: Codable, Equatable, Sendable {
  var visible = false
  var enabled = false
  var label = "Update"
  var tooltip = "Update Radius"
  var action: RadiusNativeAppUpdateAction = .downloadUpdate
}

/// Fixed sidebar footer control; update policy and installation stay in main.
@MainActor
final class RadiusNativeAppUpdateControl: NSView {
  var onUpdate: ((RadiusNativeAppUpdateAction) -> Void)?
  let button = RadiusNativeSidebarActionButton(frame: .zero)
  private var presentation = RadiusNativeAppUpdatePresentation()

  override var isFlipped: Bool { true }

  override init(frame: NSRect) {
    super.init(frame: frame)
    button.font = .systemFont(ofSize: 12, weight: .medium)
    button.imageScaling = .scaleProportionallyDown
    button.setAccessibilityIdentifier("radius.native-shell.app-update")
    button.target = self
    button.action = #selector(performUpdate)
    addSubview(button)
    isHidden = true
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  func update(_ presentation: RadiusNativeAppUpdatePresentation, dark: Bool, pending: Bool = false) {
    self.presentation = presentation
    isHidden = !presentation.visible
    button.isEnabled = presentation.visible && presentation.enabled && !pending
    button.toolTip = presentation.tooltip
    button.setAccessibilityLabel(presentation.action == .installUpdate ? "Restart Radius to update" : "Update Radius")
    button.setAccessibilityHelp(presentation.tooltip)
    button.image = NSImage(systemSymbolName: presentation.action == .installUpdate ? "arrow.clockwise" : "arrow.up.circle",
      accessibilityDescription: nil)?.withSymbolConfiguration(.init(pointSize: 13, weight: .medium))
    button.image?.isTemplate = true
    button.update(dark: dark, surface: .raised)
    needsLayout = true
    layoutSubtreeIfNeeded()
  }

  override func layout() {
    super.layout()
    button.frame = bounds.insetBy(dx: 0, dy: 3)
    let compact = bounds.width < RadiusNativeSpacesLayout.updateTitleWidth
    button.title = compact ? "" : presentation.label
    button.imagePosition = compact ? .imageOnly : .imageLeading
  }

  @objc private func performUpdate() {
    guard presentation.visible, presentation.enabled, button.isEnabled else { return }
    button.isEnabled = false
    onUpdate?(presentation.action)
  }
}
