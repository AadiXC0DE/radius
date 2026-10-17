import AppKit

public struct RadiusNativeUpdatePresentation: Codable, Equatable, Sendable {
  public let visible: Bool
  public let busy: Bool
  public let label: String
  public let tooltip: String

  public init(visible: Bool = false, busy: Bool = false, label: String = "Update", tooltip: String = "Update available") {
    self.visible = visible; self.busy = busy
    self.label = label == "Restart" ? "Restart" : "Update"
    self.tooltip = String(tooltip.prefix(240))
  }

  private enum CodingKeys: String, CodingKey { case visible, busy, label, tooltip }
  public init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    self.init(visible: try values.decodeIfPresent(Bool.self, forKey: .visible) ?? false,
      busy: try values.decodeIfPresent(Bool.self, forKey: .busy) ?? false,
      label: try values.decodeIfPresent(String.self, forKey: .label) ?? "Update",
      tooltip: try values.decodeIfPresent(String.self, forKey: .tooltip) ?? "Update available")
  }
}

/// Uses the existing native sidebar hover/focus treatment and one semantic
/// action. Updater policy and the dev-preview safety guard stay in the host.
@MainActor
final class RadiusNativeUpdateControlView: NSView {
  var onActivate: (() -> Void)?
  let button = RadiusNativeCenteredSidebarActionButton(frame: .zero)
  private let spinner = NSProgressIndicator(frame: .zero)
  private var presentation = RadiusNativeUpdatePresentation()

  override var isFlipped: Bool { true }

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    isHidden = true
    button.title = ""
    button.focusRingType = .none
    button.setButtonType(.momentaryPushIn)
    button.imageScaling = .scaleProportionallyDown
    // The accent surface already dims the entire button when disabled.
    (button.cell as? NSButtonCell)?.imageDimsWhenDisabled = false
    button.target = self; button.action = #selector(activate)
    button.setAccessibilityIdentifier("radius.native-shell.update")
    addSubview(button)
    spinner.style = .spinning
    spinner.controlSize = .small
    spinner.isIndeterminate = true
    spinner.isDisplayedWhenStopped = false
    spinner.setAccessibilityElement(false)
    addSubview(spinner)
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  override func layout() {
    super.layout()
    let diameter = max(0, min(24, min(bounds.width, bounds.height)))
    button.frame = CGRect(x: bounds.midX - diameter / 2, y: bounds.midY - diameter / 2,
      width: diameter, height: diameter)
    button.layer?.cornerRadius = diameter / 2
    spinner.frame = CGRect(x: bounds.midX - 7, y: bounds.midY - 7, width: 14, height: 14)
    updateContent()
  }

  func update(presentation: RadiusNativeUpdatePresentation, dark: Bool) {
    self.presentation = presentation
    isHidden = !presentation.visible
    button.isEnabled = presentation.visible && !presentation.busy
    button.toolTip = presentation.tooltip
    button.setAccessibilityLabel(presentation.tooltip)
    button.setAccessibilityValue(presentation.busy ? "In progress" : nil)
    button.update(dark: dark, surface: .accent)
    updateContent()
    needsLayout = true
  }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    updateContent()
  }

  private func updateContent() {
    let animateProgress = presentation.busy && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    // The download symbol's transparent padding leaves its artwork below
    // the canvas center. Lift only that glyph, not the progress indicator.
    (button.cell as? RadiusNativeCenteredSidebarImageCell)?.imageVerticalOffset = presentation.busy ? 0 : 1
    // Status text belongs in the tooltip and accessibility label, never on
    // the control itself, even when the sidebar has room for a wider button.
    button.image = animateProgress ? nil : NSImage(
      systemSymbolName: presentation.busy ? "hourglass" : "square.and.arrow.down",
      accessibilityDescription: nil
    )?.withSymbolConfiguration(.init(pointSize: 11, weight: .medium))
    button.imagePosition = .imageOnly
    button.contentTintColor = .white
    spinner.isHidden = !animateProgress || isHidden
    if animateProgress && !isHidden && window != nil { spinner.startAnimation(nil) }
    else { spinner.stopAnimation(nil) }
  }

  @objc private func activate() {
    guard !isHidden, presentation.visible, !presentation.busy, button.isEnabled else { return }
    onActivate?()
  }
}
