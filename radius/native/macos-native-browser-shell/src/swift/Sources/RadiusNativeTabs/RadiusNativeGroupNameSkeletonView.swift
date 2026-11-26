import AppKit
import QuartzCore

/// Independent Core Animation approximation of a localized color/texture wave.
/// Retains bounded snapshots, never renders NSImages on a frame timer.
/// The overlay spans one header; underlying controls retain ownership.
final class RadiusNativeGroupNameSkeletonView: NSView {
  // Decorative cadences, not input latency or timing-parity claims. The observed
  // reference sweeps resolved text over several hundred ms. Radius chooses
  // 1.2s ongoing / 850ms reveal. Only entry uses the shared 80ms interaction token.
  static let shimmerDuration: CFTimeInterval = 1.2
  static let revealDuration: CFTimeInterval = 0.85
  enum Phase { case idle, pending, reveal }
  private(set) var phase: Phase = .idle
  private(set) var titleSliceCount = 0
  private let identityColor = CAGradientLayer()
  private let identityBand = CAGradientLayer()
  private let identityMask = CALayer()
  private let titleLayer = CALayer()
  private var identity: String?
  private var generation: Int?
  private var pendingGeneration: Int?
  private var contentIdentity = ""
  private var loading = false
  private var reducedMotion = false
  private var started: CFTimeInterval = 0
  private var epoch = 0
  private var completion: RadiusGroupNamingAnimationCompletion?
  var onVisualStateChanged: (() -> Void)?
  var replacesTitle: Bool { phase != .idle && !reducedMotion && titleSliceCount > 0 && !isHiddenOrHasHiddenAncestor && window != nil }

  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    layer?.masksToBounds = true
    identityColor.name = "identity-color"; titleLayer.name = "title-slices"
    for gradient in [identityColor] {
      gradient.startPoint = CGPoint(x: 0, y: 0.5); gradient.endPoint = CGPoint(x: 1, y: 0.5)
      // Radius-owned colors, not a copied proprietary gradient texture.
      gradient.colors = [NSColor.systemBlue.cgColor, NSColor.systemPurple.cgColor, NSColor.systemPink.cgColor]
      gradient.locations = [0, 0.5, 1]
      layer?.addSublayer(gradient)
    }
    for band in [identityBand] {
      band.startPoint = CGPoint(x: 0, y: 0.5); band.endPoint = CGPoint(x: 1, y: 0.5)
      band.colors = [NSColor.clear.cgColor, NSColor.white.cgColor, NSColor.clear.cgColor]
      band.locations = [0, 0.5, 1]
    }
    identityBand.mask = identityMask
    identityColor.mask = identityBand
    layer?.addSublayer(titleLayer)
    isHidden = true
    setAccessibilityElement(false)
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override var isFlipped: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  func apply(groupID: String, loading: Bool, generation: Int? = nil, title: String = "",
             dark: Bool, reducedMotion: Bool) {
    let sameIdentity = identity == groupID
    let wasLoading = self.loading
    let previousGeneration = self.generation
    let previousEpoch = epoch
    let previousReducedMotion = self.reducedMotion
    let changedTitle = contentIdentity != title
    if !sameIdentity || changedTitle { clearArtwork() }
    identity = groupID; self.loading = loading; self.generation = generation; contentIdentity = title
    self.reducedMotion = reducedMotion
    setAccessibilityIdentifier("radius.native-shell.group.\(groupID).naming")
    if loading {
      if !sameIdentity || !wasLoading || phase == .idle {
        pendingGeneration = previousGeneration
        if !sameIdentity { pendingGeneration = generation }
        begin(.pending)
      }
    } else if sameIdentity && wasLoading && (generation ?? 0) > (pendingGeneration ?? 0) && !reducedMotion {
      begin(.reveal)
    } else if !sameIdentity || wasLoading || previousGeneration != generation || changedTitle || reducedMotion {
      cancel()
    }
    CATransaction.begin(); CATransaction.setDisableActions(true)
    // Every colored pixel is masked by transparent glyph/favicon artwork.
    // Reduced Motion keeps static ink color, never a rectangular background.
    identityColor.opacity = reducedMotion ? 0.35 : 0.85
    identityBand.colors = reducedMotion ? [NSColor.white.cgColor, NSColor.white.cgColor, NSColor.white.cgColor]
      : [NSColor.clear.cgColor, NSColor.white.cgColor, NSColor.clear.cgColor]
    titleLayer.isHidden = false
    CATransaction.commit()
    isHidden = phase == .idle
    if previousEpoch != epoch || previousReducedMotion != reducedMotion { updatePlayback() }
    onVisualStateChanged?()
  }

  private func begin(_ next: Phase) {
    stopMotion(); epoch += 1; phase = next; started = CACurrentMediaTime()
  }

  /// Called after current title/icon/geometry are installed. Resizing or changing
  /// appearance replaces artwork but retains the phase's original start time.
  func setArtwork(title: CGImage?, titleFrame: CGRect, identity: CGImage?, scale: CGFloat) {
    clearArtwork()
    CATransaction.begin(); CATransaction.setDisableActions(true)
    identityMask.contents = identity
    identityMask.contentsScale = scale
    if let title, titleFrame.width > 0, titleFrame.height > 0 {
      // At most 96 strips. AppKit shapes the complete string once, including
      // emoji, combining marks and truncation. No Unicode slicing occurs.
      let count = min(96, max(1, Int(ceil(titleFrame.width / 4))))
      titleSliceCount = count
      for index in 0..<count {
        let unit = CGFloat(index) / CGFloat(count)
        let slice = CALayer()
        slice.frame = CGRect(x: titleFrame.minX + unit * titleFrame.width, y: titleFrame.minY,
          width: titleFrame.width / CGFloat(count), height: titleFrame.height)
        slice.contents = reducedMotion ? nil : title; slice.contentsScale = scale
        slice.contentsRect = CGRect(x: unit, y: 0, width: 1 / CGFloat(count), height: 1)
        let tint = CALayer()
        tint.frame = slice.bounds
        let position = min(1, max(0, slice.frame.midX / max(1, bounds.width)))
        tint.backgroundColor = Self.color(at: position).cgColor
        let mask = CALayer()
        mask.frame = tint.bounds; mask.contents = title; mask.contentsScale = scale
        mask.contentsRect = slice.contentsRect
        tint.mask = mask; tint.opacity = reducedMotion ? 0.35 : 0
        slice.addSublayer(tint); titleLayer.addSublayer(slice)
      }
    }
    CATransaction.commit()
    updatePlayback()
    onVisualStateChanged?()
  }

  static func color(at progress: CGFloat) -> NSColor {
    progress < 0.5
      ? NSColor.systemBlue.blended(withFraction: progress * 2, of: .systemPurple)!
      : NSColor.systemPurple.blended(withFraction: (progress - 0.5) * 2, of: .systemPink)!
  }

  /// Smooth localized envelope sampled into keyframes. Unaffected strips keep
  /// their frame/baseline instead of moving the entire label.
  static func strength(x: CGFloat, progress: CGFloat, radius: CGFloat) -> CGFloat {
    let distance = abs(x - (-0.2 + 1.4 * progress))
    let value = max(0, 1 - distance / radius)
    return value * value * (3 - 2 * value)
  }

  override func layout() {
    super.layout()
    CATransaction.begin(); CATransaction.setDisableActions(true)
    identityColor.frame = bounds; identityBand.frame = bounds
    identityMask.frame = bounds; titleLayer.frame = bounds
    CATransaction.commit()
  }

  private func configure(_ animation: CAAnimation, on target: CALayer) {
    animation.duration = phase == .reveal ? Self.revealDuration : Self.shimmerDuration
    animation.repeatCount = phase == .pending ? .infinity : 0
    animation.beginTime = target.convertTime(started, from: nil)
  }

  private func updatePlayback() {
    stopMotion()
    guard phase != .idle, !reducedMotion, window != nil, !isHiddenOrHasHiddenAncestor else {
      if phase == .reveal { cancel() }
      return
    }
    let band = CABasicAnimation(keyPath: "locations")
    band.fromValue = [-0.7, -0.2, 0.3]; band.toValue = [0.7, 1.2, 1.7]
    for target in [identityBand] {
      configure(band, on: target); target.add(band, forKey: "chromatic-sweep")
    }
    let entry = CABasicAnimation(keyPath: "opacity")
    entry.fromValue = 0; entry.toValue = identityColor.opacity
    entry.duration = RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000
    entry.beginTime = identityColor.convertTime(started, from: nil)
    identityColor.add(entry, forKey: "entry")
    for slice in titleLayer.sublayers ?? [] {
      let x = slice.frame.midX / max(1, bounds.width)
      let lift = CAKeyframeAnimation(keyPath: "transform")
      let tint = CAKeyframeAnimation(keyPath: "opacity")
      lift.values = (0...40).map { step in
        let strength = Self.strength(x: x, progress: CGFloat(step) / 40, radius: 0.2)
        // Height-relative vertical texture deformation. Horizontal glyph
        // advance and the adjacent-disclosure gap remain unchanged.
        let transform = CATransform3DScale(CATransform3DMakeTranslation(0, -slice.bounds.height * 0.04 * strength, 0),
          1, 1 + 0.045 * strength, 1)
        return NSValue(caTransform3D: transform)
      }
      tint.values = (0...40).map { step in
        NSNumber(value: Double(Self.strength(x: x, progress: CGFloat(step) / 40, radius: 0.36) * 0.95))
      }
      configure(lift, on: slice); slice.add(lift, forKey: "localized-wave")
      if let color = slice.sublayers?.first { configure(tint, on: color); color.add(tint, forKey: "chromatic-sweep") }
    }
    if phase == .reveal {
      let token = epoch
      let delegate = RadiusGroupNamingAnimationCompletion { [weak self] in
        guard let self, self.epoch == token, self.phase == .reveal else { return }
        self.cancel()
      }
      completion = delegate
      let lifetime = CABasicAnimation(keyPath: "opacity")
      lifetime.fromValue = 1; lifetime.toValue = 1
      configure(lifetime, on: titleLayer); lifetime.delegate = delegate
      titleLayer.add(lifetime, forKey: "completion")
    }
  }

  private func clearArtwork() {
    titleLayer.sublayers = nil; identityMask.contents = nil; titleSliceCount = 0
  }
  func stopMotion() {
    func remove(_ layer: CALayer) {
      layer.removeAllAnimations()
      for child in layer.sublayers ?? [] { remove(child) }
      if let mask = layer.mask { remove(mask) }
    }
    if let layer { remove(layer) }
    completion = nil
  }
  func cancel() {
    epoch += 1; phase = .idle; stopMotion(); clearArtwork(); isHidden = true
    onVisualStateChanged?()
  }
  override func viewDidHide() { super.viewDidHide(); stopMotion(); if phase == .reveal { cancel() }; onVisualStateChanged?() }
  override func viewDidUnhide() { super.viewDidUnhide(); updatePlayback(); onVisualStateChanged?() }
  override func viewWillMove(toWindow newWindow: NSWindow?) {
    if newWindow == nil { cancel() }
    super.viewWillMove(toWindow: newWindow)
  }
  override func viewDidMoveToWindow() { super.viewDidMoveToWindow(); updatePlayback() }
}

private final class RadiusGroupNamingAnimationCompletion: NSObject, CAAnimationDelegate {
  let completed: () -> Void
  init(_ completed: @escaping () -> Void) { self.completed = completed }
  func animationDidStop(_ anim: CAAnimation, finished flag: Bool) { if flag { completed() } }
}
