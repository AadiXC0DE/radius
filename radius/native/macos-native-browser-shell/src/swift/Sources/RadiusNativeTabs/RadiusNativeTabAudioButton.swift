import AppKit

final class RadiusNativeTabAudioButton: NSButton {
  var onPress: (() -> Void)?

  init() {
    super.init(frame: .zero)
    isBordered = false
    setButtonType(.momentaryChange)
    imagePosition = .imageOnly
    imageScaling = .scaleProportionallyDown
    contentTintColor = .labelColor
    target = self
    action = #selector(pressed)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  func update(muted: Bool, tabId: Int) {
    let label = muted ? "Unmute Tab" : "Mute Tab"
    image = NSImage(systemSymbolName: muted ? "speaker.slash.fill" : "speaker.wave.3.fill",
      accessibilityDescription: label)
    toolTip = label
    setAccessibilityLabel(label)
    setAccessibilityIdentifier("radius.native-shell.tab-audio.\(tabId)")
  }

  @objc private func pressed() {
    guard !isHidden, isEnabled else { return }
    onPress?()
  }
}
