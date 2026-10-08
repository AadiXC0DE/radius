import AppKit
import QuartzCore

@MainActor
final class RadiusNativeDownloadsControlView: NSView {
  var onOpen: (() -> Void)?

  private let button = NSButton(frame: .zero)
  private let progressTrackLayer = CALayer()
  private let progressFillLayer = CALayer()
  private var presentation = RadiusNativeDownloadsPresentation()
  private var dark = false

  override var isFlipped: Bool { true }

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    wantsLayer = true

    button.isBordered = false
    button.imagePosition = .imageOnly
    button.imageScaling = .scaleProportionallyDown
    button.focusRingType = .none
    button.image = NSImage(
      systemSymbolName: "arrow.down.circle",
      accessibilityDescription: "Downloads"
    )?.withSymbolConfiguration(.init(pointSize: 15, weight: .regular))
    button.image?.isTemplate = true
    button.target = self
    button.action = #selector(openDownloads)
    button.toolTip = "Downloads"
    button.setAccessibilityLabel("Downloads")
    button.setAccessibilityIdentifier("radius.native-shell.downloads")
    addSubview(button)

    progressTrackLayer.cornerRadius = 2.5
    progressFillLayer.cornerRadius = 2.5
    layer?.addSublayer(progressTrackLayer)
    layer?.addSublayer(progressFillLayer)
    updateAppearance()
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layout() {
    super.layout()
    button.frame = bounds
    let trackWidth = min(24, max(0, bounds.width - 12))
    let trackFrame = CGRect(x: (bounds.width - trackWidth) / 2,
      y: max(0, bounds.height - 7), width: trackWidth, height: 5)
    progressTrackLayer.frame = trackFrame
    if presentation.progressCompletionMs <= 0 || progressFillLayer.animation(forKey: "completion") == nil {
      progressFillLayer.frame = CGRect(
        x: trackFrame.minX,
        y: trackFrame.minY,
        width: trackFrame.width * CGFloat(presentation.progress),
        height: trackFrame.height
      )
    }
  }

  func update(
    presentation: RadiusNativeDownloadsPresentation,
    dark: Bool
  ) {
    let previous = self.presentation
    self.presentation = presentation
    self.dark = dark
    isHidden = !presentation.visible
    progressTrackLayer.isHidden = !presentation.showProgress
    progressFillLayer.isHidden = !presentation.showProgress
    button.setAccessibilityValue(
      presentation.showProgress
        ? "\(Int((presentation.progress * 100).rounded())) percent"
        : nil
    )
    updateAppearance()
    needsLayout = true
    layoutSubtreeIfNeeded()

    if presentation.showProgress,
      presentation.progressCompletionMs > 0,
      (previous.progressCompletionMs != presentation.progressCompletionMs
        || previous.progress != presentation.progress)
    {
      animateProgressCompletion()
    } else if !presentation.showProgress {
      progressFillLayer.removeAllAnimations()
    }

    if presentation.shimmering && !previous.shimmering {
      animateShimmer()
    } else if !presentation.shimmering {
      button.layer?.removeAnimation(forKey: "shimmer")
    }
  }

  private func updateAppearance() {
    let foreground = dark ? NSColor.white : NSColor.black
    button.contentTintColor = foreground.withAlphaComponent(dark ? 0.72 : 0.58)
    progressTrackLayer.backgroundColor = foreground.withAlphaComponent(0.18).cgColor
    progressFillLayer.backgroundColor = NSColor(
      srgbRed: 11.0 / 255.0,
      green: 130.0 / 255.0,
      blue: 1,
      alpha: 1
    ).cgColor
  }

  private func animateProgressCompletion() {
    let trackWidth = progressTrackLayer.bounds.width
    guard trackWidth > 0 else { return }
    let startWidth = trackWidth * CGFloat(presentation.progress)
    progressFillLayer.frame = CGRect(
      x: progressTrackLayer.frame.minX,
      y: progressTrackLayer.frame.minY,
      width: trackWidth,
      height: progressTrackLayer.frame.height
    )
    let animation = CABasicAnimation(keyPath: "bounds.size.width")
    animation.fromValue = startWidth
    animation.toValue = trackWidth
    animation.duration = presentation.progressCompletionMs / 1_000
    animation.timingFunction = CAMediaTimingFunction(name: .easeOut)
    progressFillLayer.add(animation, forKey: "completion")
  }

  private func animateShimmer() {
    let animation = CAKeyframeAnimation(keyPath: "opacity")
    animation.values = [1, 0.42, 1]
    animation.keyTimes = [0, 0.5, 1]
    animation.duration = 0.52
    animation.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
    button.layer?.add(animation, forKey: "shimmer")
  }

  var debugAccessibilityIdentifier: String? {
    button.accessibilityIdentifier()
  }

  var debugAccessibilityValue: String? {
    button.accessibilityValue() as? String
  }

  func debugPerformOpen() {
    guard !isHidden else { return }
    openDownloads()
  }

  @objc private func openDownloads() {
    onOpen?()
  }
}
