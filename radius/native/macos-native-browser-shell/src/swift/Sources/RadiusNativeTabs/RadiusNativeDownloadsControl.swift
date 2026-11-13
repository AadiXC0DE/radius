import AppKit
import QuartzCore

@MainActor
final class RadiusNativeDownloadsControlView: NSView {
  var onOpen: (() -> Void)?

  private let button = RadiusNativeCenteredSidebarActionButton(frame: .zero)
  private let glass = RadiusNativeGlassEffectView(placement: .overlay)
  private let progressTrackLayer = CALayer()
  private let progressFillLayer = CAGradientLayer()
  private let shimmerContainer = CALayer()
  private let shimmerIconMask = CALayer()
  private let shimmerSweep = CAGradientLayer()
  private var presentation = RadiusNativeDownloadsPresentation()
  private var dark = false
  private var reducedMotion = false

  // Completion feedback follows DOWNLOADS_COMPLETION_SHIMMER_MS, not the
  // shorter interaction duration used for ordinary progress updates.
  private static let completionShimmerDuration: CFTimeInterval = 0.52
  private static let progressHeight: CGFloat = 3
  // Grow downward from the existing top edge, preserving the icon clearance.
  private static let progressBottomInset: CGFloat = 0

  override var isFlipped: Bool { true }

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    wantsLayer = true
    glass.identifier = .init("radius.native-shell.downloads-glass")
    addSubview(glass)

    button.isBordered = false
    button.imagePosition = .imageOnly
    button.imageScaling = .scaleProportionallyDown
    button.focusRingType = .exterior
    button.image = NSImage(
      systemSymbolName: "arrow.down.circle",
      accessibilityDescription: "Downloads"
    )?.withSymbolConfiguration(.init(pointSize: 16, weight: .regular))
    button.image?.isTemplate = true
    // Preserve two points of clearance above the progress track at 28pt.
    (button.cell as? RadiusNativeCenteredSidebarImageCell)?.imageVerticalOffset = 0.5
    button.target = self
    button.action = #selector(openDownloads)
    button.toolTip = "Downloads"
    button.setAccessibilityLabel("Downloads")
    button.setAccessibilityIdentifier("radius.native-shell.downloads")
    addSubview(button)

    progressTrackLayer.cornerRadius = Self.progressHeight / 2
    progressFillLayer.cornerRadius = Self.progressHeight / 2
    progressFillLayer.masksToBounds = true
    progressFillLayer.startPoint = CGPoint(x: 0.5, y: 0)
    progressFillLayer.endPoint = CGPoint(x: 0.5, y: 1)
    progressFillLayer.locations = [0, 0.26, 0.58, 1]
    progressFillLayer.borderWidth = 0.5
    progressFillLayer.anchorPoint = CGPoint(x: 0, y: 0.5)
    layer?.addSublayer(progressTrackLayer)
    layer?.addSublayer(progressFillLayer)
    shimmerContainer.mask = shimmerIconMask
    shimmerContainer.masksToBounds = true
    shimmerContainer.isHidden = true
    shimmerSweep.startPoint = CGPoint(x: 0, y: 0.5)
    shimmerSweep.endPoint = CGPoint(x: 1, y: 0.5)
    shimmerSweep.locations = [0, 0.5, 1]
    shimmerContainer.addSublayer(shimmerSweep)
    button.layer?.addSublayer(shimmerContainer)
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
    let trackWidth = min(24, max(0, bounds.width - 12))
    let trackFrame = CGRect(x: (bounds.width - trackWidth) / 2,
      y: max(0, bounds.height - Self.progressHeight - Self.progressBottomInset),
      width: trackWidth, height: Self.progressHeight)
    progressTrackLayer.frame = trackFrame
    // Both the model and presentation width grow around the same left edge.
    let fraction = presentation.progressCompletionMs > 0 ? 1 : presentation.progress
    progressFillLayer.bounds = CGRect(x: 0, y: 0,
      width: trackFrame.width * CGFloat(fraction), height: trackFrame.height)
    progressFillLayer.position = CGPoint(x: trackFrame.minX, y: trackFrame.midY)

    shimmerContainer.frame = button.cell?.imageRect(forBounds: button.bounds) ?? .zero
    shimmerIconMask.frame = shimmerContainer.bounds
    shimmerIconMask.contents = button.image?.cgImage(forProposedRect: nil, context: nil, hints: nil)
    let sweepWidth = shimmerContainer.bounds.width * 0.6
    shimmerSweep.bounds = CGRect(x: 0, y: 0, width: sweepWidth, height: shimmerContainer.bounds.height)
    // Park outside the icon after the animation; no persistent highlight.
    shimmerSweep.position = CGPoint(x: shimmerContainer.bounds.width + sweepWidth / 2,
      y: shimmerContainer.bounds.midY)
  }

  func update(
    presentation: RadiusNativeDownloadsPresentation,
    dark: Bool,
    reducedMotion: Bool? = nil
  ) {
    let previous = self.presentation
    let previousWidth = progressFillLayer.presentation()?.bounds.width ?? progressFillLayer.bounds.width
    self.presentation = presentation
    self.dark = dark
    self.reducedMotion = reducedMotion ?? NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    if self.reducedMotion || !presentation.visible || !presentation.showProgress {
      progressFillLayer.removeAllAnimations()
    } else if presentation.progressCompletionMs <= 0 {
      progressFillLayer.removeAnimation(forKey: "completion")
    }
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
      animateProgress(from: previousWidth, to: progressFillLayer.bounds.width,
        duration: RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000,
        key: "progress")
    } else if presentation.progress < previous.progress {
      progressFillLayer.removeAnimation(forKey: "progress")
    }

    shimmerContainer.isHidden = self.reducedMotion || !presentation.visible || !presentation.shimmering
    if !shimmerContainer.isHidden && !previous.shimmering {
      animateShimmer()
    } else if shimmerContainer.isHidden {
      shimmerSweep.removeAnimation(forKey: "shimmer")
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
    progressTrackLayer.backgroundColor = foreground.withAlphaComponent(dark ? 0.16 : 0.10).cgColor
    // A bright upper lip and deeper blue base give the thin pill glass-like
    // depth. Keep all shading inside it: no glow can bridge the icon gap.
    progressFillLayer.colors = [
      NSColor(srgbRed: dark ? 0.70 : 0.60, green: 0.88, blue: 1, alpha: 1).cgColor,
      NSColor(srgbRed: 0.22, green: 0.66, blue: 1, alpha: 1).cgColor,
      NSColor(srgbRed: 11.0 / 255.0, green: 130.0 / 255.0, blue: 1, alpha: 1).cgColor,
      NSColor(srgbRed: 0.02, green: dark ? 0.38 : 0.32, blue: 0.80, alpha: 1).cgColor,
    ]
    progressFillLayer.borderColor = NSColor.white.withAlphaComponent(dark ? 0.35 : 0.45).cgColor
    shimmerSweep.colors = [NSColor.clear.cgColor,
      NSColor.white.withAlphaComponent(dark ? 0.95 : 0.8).cgColor, NSColor.clear.cgColor]
  }

  private func animateProgressCompletion() {
    let trackWidth = progressTrackLayer.bounds.width
    guard trackWidth > 0 else { return }
    let startWidth = trackWidth * CGFloat(presentation.progress)
    progressFillLayer.removeAnimation(forKey: "progress")
    animateProgress(from: startWidth, to: trackWidth,
      duration: presentation.progressCompletionMs / 1_000, key: "completion")
  }

  private func animateProgress(from startWidth: CGFloat, to endWidth: CGFloat,
    duration: CFTimeInterval, key: String) {
    let animation = CABasicAnimation(keyPath: "bounds.size.width")
    animation.fromValue = startWidth
    animation.toValue = endWidth
    animation.duration = duration
    animation.timingFunction = CAMediaTimingFunction(name: .easeOut)
    progressFillLayer.add(animation, forKey: key)
  }

  private func animateShimmer() {
    guard shimmerContainer.bounds.width > 0 else { return }
    let animation = CABasicAnimation(keyPath: "position.x")
    animation.fromValue = -shimmerSweep.bounds.width / 2
    animation.toValue = shimmerContainer.bounds.width + shimmerSweep.bounds.width / 2
    animation.duration = Self.completionShimmerDuration
    animation.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
    shimmerSweep.add(animation, forKey: "shimmer")
  }

  var debugProgressFrame: CGRect { progressFillLayer.frame }
  var debugProgressTrackFrame: CGRect { progressTrackLayer.frame }
  var debugProgressAnchorPoint: CGPoint { progressFillLayer.anchorPoint }
  var debugIconFrame: CGRect {
    button.convert(button.cell?.imageRect(forBounds: button.bounds) ?? .zero, to: self)
  }
  var debugProgressGradientColors: [CGColor] { progressFillLayer.colors as? [CGColor] ?? [] }
  var debugProgressCornerRadius: CGFloat { progressFillLayer.cornerRadius }
  var debugProgressShadowOpacity: Float { progressFillLayer.shadowOpacity }
  var debugCompletionAnimation: CABasicAnimation? {
    progressFillLayer.animation(forKey: "completion") as? CABasicAnimation
  }
  var debugProgressAnimation: CABasicAnimation? {
    progressFillLayer.animation(forKey: "progress") as? CABasicAnimation
  }
  var debugShimmerAnimation: CABasicAnimation? {
    shimmerSweep.animation(forKey: "shimmer") as? CABasicAnimation
  }
  var debugShimmerMaskedToIcon: Bool { shimmerIconMask.contents != nil }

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
