import AppKit
import QuartzCore

/// Paint-only overlay: the button owns input and accessibility above the frost.
private final class RadiusNativeDownloadFrostView: NSView {
  override var isFlipped: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

@MainActor
final class RadiusNativeDownloadsControlView: NSView {
  var onOpen: (() -> Void)?

  private let button = RadiusNativeCenteredSidebarActionButton(frame: .zero)
  private let glass = RadiusNativeGlassEffectView(placement: .overlay)
  private let frostView = RadiusNativeDownloadFrostView(frame: .zero)
  private let progressFillLayer = CAGradientLayer()
  private var presentation = RadiusNativeDownloadsPresentation()
  private var dark = false
  private var reducedMotion = false

  // Matches DOWNLOADS_COMPLETION_SHIMMER_MS: the existing completion phase
  // now drains the native frost. The requested settle lasts longer than a tap.
  private static let completionDrainDuration: CFTimeInterval = 0.48
  // Progress arrives in discrete download events. The requested fluid motion
  // bridges those events longer than tap feedback, retargeting from presentation.
  static let progressResponseDuration: CFTimeInterval = 0.24
  private var isDraining: Bool { presentation.shimmering && !presentation.showProgress }

  override var isFlipped: Bool { true }

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    wantsLayer = true
    glass.identifier = .init("radius.native-shell.downloads-glass")
    addSubview(glass)
    frostView.wantsLayer = true
    frostView.layer?.masksToBounds = true
    frostView.setAccessibilityHidden(true)
    addSubview(frostView)

    button.isBordered = false
    button.imagePosition = .imageOnly
    button.imageScaling = .scaleProportionallyDown
    button.focusRingType = .exterior
    button.image = NSImage(
      systemSymbolName: "arrow.down.circle",
      accessibilityDescription: "Downloads"
    )?.withSymbolConfiguration(.init(pointSize: 16, weight: .regular))
    button.image?.isTemplate = true
    button.target = self
    button.action = #selector(openDownloads)
    button.toolTip = "Downloads"
    button.setAccessibilityLabel("Downloads")
    button.setAccessibilityIdentifier("radius.native-shell.downloads")
    addSubview(button)

    // A translucent blue body and soft luminous edge rise inside the glass.
    // Keep the frost below the icon and clip its glow to the rounded square.
    progressFillLayer.startPoint = CGPoint(x: 0.5, y: 0)
    progressFillLayer.endPoint = CGPoint(x: 0.5, y: 1)
    progressFillLayer.locations = [0, 0.18, 0.48, 1]
    progressFillLayer.anchorPoint = CGPoint(x: 0.5, y: 1)
    progressFillLayer.shadowRadius = 4
    progressFillLayer.shadowOffset = .zero
    frostView.layer?.addSublayer(progressFillLayer)
    updateAppearance()
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layout() {
    super.layout()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    button.frame = bounds
    let cornerRadius = RadiusNativeNavigationChromeGeometry.controlCornerRadius
    button.layer?.cornerRadius = cornerRadius
    glass.setControlFrame(button.frame)
    glass.setCornerRadius(cornerRadius)
    frostView.frame = bounds
    frostView.layer?.cornerRadius = cornerRadius
    // Bottom anchoring keeps the surface level stable while height animates.
    let fraction = isDraining ? 0 : presentation.progressCompletionMs > 0 ? 1 : presentation.progress
    progressFillLayer.bounds = CGRect(x: 0, y: 0,
      width: bounds.width, height: bounds.height * CGFloat(fraction))
    progressFillLayer.position = CGPoint(x: bounds.midX, y: bounds.maxY)
  }

  func update(
    presentation: RadiusNativeDownloadsPresentation,
    dark: Bool,
    reducedMotion: Bool? = nil
  ) {
    let previous = self.presentation
    let previousHeight = progressFillLayer.presentation()?.bounds.height ?? progressFillLayer.bounds.height
    self.presentation = presentation
    self.dark = dark
    self.reducedMotion = reducedMotion ?? NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    if self.reducedMotion || !presentation.visible || (!presentation.showProgress && !isDraining) {
      progressFillLayer.removeAllAnimations()
    } else if presentation.progressCompletionMs <= 0 {
      progressFillLayer.removeAnimation(forKey: "completion")
    }
    if !isDraining { progressFillLayer.removeAnimation(forKey: "drain") }
    isHidden = !presentation.visible
    frostView.isHidden = !presentation.showProgress && !(isDraining && !self.reducedMotion)
    progressFillLayer.isHidden = frostView.isHidden
    button.setAccessibilityValue(
      presentation.showProgress
        ? "\(Int((presentation.progress * 100).rounded())) percent"
        : nil
    )
    updateAppearance()
    needsLayout = true
    layoutSubtreeIfNeeded()

    if !self.reducedMotion, presentation.visible, presentation.showProgress,
      presentation.progressCompletionMs > 0,
      (previous.progressCompletionMs != presentation.progressCompletionMs
        || previous.progress != presentation.progress)
    {
      animateProgressCompletion()
    } else if !self.reducedMotion, presentation.visible, presentation.showProgress,
      presentation.progressCompletionMs <= 0, previous.progressCompletionMs <= 0,
      previous.visible, previous.showProgress,
      presentation.progress > previous.progress
    {
      animateProgress(from: previousHeight, to: progressFillLayer.bounds.height,
        duration: Self.progressResponseDuration,
        key: "progress")
    } else if presentation.progress < previous.progress {
      progressFillLayer.removeAnimation(forKey: "progress")
    }

    if !self.reducedMotion, presentation.visible, isDraining, !previous.shimmering {
      progressFillLayer.removeAnimation(forKey: "progress")
      progressFillLayer.removeAnimation(forKey: "completion")
      animateProgress(from: previousHeight > 0 ? previousHeight : bounds.height, to: 0,
        duration: Self.completionDrainDuration, key: "drain")
    }
  }

  private func updateAppearance() {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    let foreground = dark ? NSColor.white : NSColor.black
    button.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    button.contentTintColor = foreground.withAlphaComponent(0.72)
    button.update(dark: dark, surface: .toolbar)
    glass.updateControlAppearance(dark: dark)
    progressFillLayer.colors = [
      NSColor(srgbRed: 0.68, green: 0.91, blue: 1, alpha: dark ? 0.18 : 0.12).cgColor,
      NSColor(srgbRed: 0.40, green: 0.78, blue: 1, alpha: dark ? 0.48 : 0.38).cgColor,
      NSColor(srgbRed: 0.12, green: 0.57, blue: 1, alpha: dark ? 0.40 : 0.30).cgColor,
      NSColor(srgbRed: 0.06, green: 0.40, blue: 0.94, alpha: dark ? 0.30 : 0.22).cgColor,
    ]
    progressFillLayer.shadowColor = NSColor(srgbRed: 0.12, green: 0.65, blue: 1, alpha: 1).cgColor
    progressFillLayer.shadowOpacity = dark ? 0.45 : 0.32
  }

  private func animateProgressCompletion() {
    let fullHeight = bounds.height
    guard fullHeight > 0 else { return }
    let startHeight = fullHeight * CGFloat(presentation.progress)
    progressFillLayer.removeAnimation(forKey: "progress")
    animateProgress(from: startHeight, to: fullHeight,
      duration: presentation.progressCompletionMs / 1_000, key: "completion")
  }

  private func animateProgress(from startHeight: CGFloat, to endHeight: CGFloat,
    duration: CFTimeInterval, key: String) {
    let animation = CABasicAnimation(keyPath: "bounds.size.height")
    animation.fromValue = startHeight
    animation.toValue = endHeight
    animation.duration = duration
    animation.timingFunction = key == "drain"
      ? CAMediaTimingFunction(controlPoints: 0.4, 0, 0.2, 1)
      : CAMediaTimingFunction(name: .easeInEaseOut)
    progressFillLayer.add(animation, forKey: key)
  }

  var debugProgressFrame: CGRect { progressFillLayer.frame }
  var debugProgressTrackFrame: CGRect { frostView.frame }
  var debugProgressAnchorPoint: CGPoint { progressFillLayer.anchorPoint }
  var debugIconFrame: CGRect {
    button.convert(button.cell?.imageRect(forBounds: button.bounds) ?? .zero, to: self)
  }
  var debugProgressGradientColors: [CGColor] { progressFillLayer.colors as? [CGColor] ?? [] }
  var debugProgressCornerRadius: CGFloat { frostView.layer?.cornerRadius ?? 0 }
  var debugProgressShadowOpacity: Float { progressFillLayer.shadowOpacity }
  var debugCompletionAnimation: CABasicAnimation? {
    progressFillLayer.animation(forKey: "completion") as? CABasicAnimation
  }
  var debugProgressAnimation: CABasicAnimation? {
    progressFillLayer.animation(forKey: "progress") as? CABasicAnimation
  }
  var debugDrainAnimation: CABasicAnimation? {
    progressFillLayer.animation(forKey: "drain") as? CABasicAnimation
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
