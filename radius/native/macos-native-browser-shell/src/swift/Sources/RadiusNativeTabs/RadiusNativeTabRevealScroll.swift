import AppKit

/// Animates the native clip origin, so row hit testing and the selected-tab
/// indicator track the actual viewport on every frame.
@MainActor
final class RadiusNativeTabRevealScroll {
  private let clock: RadiusRowAnimationClock
  private weak var scrollView: NSScrollView?
  private weak var row: NSView?
  private var fromOrigin = CGPoint.zero
  private var lastOrigin = CGPoint.zero
  private var elapsed: Double = 0
  private var applyingScroll = false

  init(clock: RadiusRowAnimationClock? = nil) {
    self.clock = clock ?? RadiusRowAnimationClock()
  }

  func reveal(_ row: NSView, in scrollView: NSScrollView, reducedMotion: Bool) {
    if self.row === row, clock.contains(self), !reducedMotion { return }
    cancel()
    self.scrollView = scrollView
    self.row = row
    fromOrigin = scrollView.contentView.bounds.origin
    lastOrigin = fromOrigin
    elapsed = 0
    guard let target = targetOrigin(), target != fromOrigin else { cancel(); return }
    guard !reducedMotion, clock.start(self, view: scrollView, tick: { [weak self] delta in
      self?.advance(by: delta)
    }) else { finish(); return }
  }

  private func targetOrigin() -> CGPoint? {
    guard let scrollView, let row, row.superview === scrollView.documentView,
      !row.isHiddenOrHasHiddenAncestor, !scrollView.isHiddenOrHasHiddenAncestor else { return nil }
    let clip = scrollView.contentView
    guard clip.bounds.height > 0 else { return nil }
    let padding = min(8, max(0, (clip.bounds.height - row.frame.height) / 2))
    let rect = row.frame.insetBy(dx: 0, dy: -padding)
    var proposed = CGRect(origin: fromOrigin, size: clip.bounds.size)
    if rect.minY < proposed.minY { proposed.origin.y = rect.minY }
    else if rect.maxY > proposed.maxY { proposed.origin.y = rect.maxY - proposed.height }
    return clip.constrainBoundsRect(proposed).origin
  }

  private func advance(by delta: Double) {
    guard scrollView?.window != nil, let target = targetOrigin() else { cancel(); return }
    elapsed += delta
    let t = min(1, elapsed / (RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000))
    let p = CGFloat(t * t * (3 - 2 * t))
    apply(CGPoint(x: fromOrigin.x, y: fromOrigin.y + (target.y - fromOrigin.y) * p))
    if t >= 1 - 0.000000001 { cancel() }
  }

  private func apply(_ origin: CGPoint) {
    guard let scrollView else { return }
    applyingScroll = true
    defer { applyingScroll = false }
    let clip = scrollView.contentView
    clip.scroll(to: clip.constrainBoundsRect(CGRect(origin: origin, size: clip.bounds.size)).origin)
    scrollView.reflectScrolledClipView(clip)
    lastOrigin = clip.bounds.origin
  }

  /// Accessibility/keyboard scrolling and other native reveal requests also
  /// interrupt the animation, even when they do not arrive as wheel events.
  func boundsDidChange() {
    guard clock.contains(self), !applyingScroll else { return }
    if scrollView?.contentView.bounds.origin != lastOrigin { cancel() }
  }

  func finish() {
    if let target = targetOrigin() { apply(target) }
    cancel()
  }

  func cancel() {
    clock.stop(self)
    scrollView = nil
    row = nil
  }
}
