import AppKit
import QuartzCore

/// One selection rectangle in sidebar coordinates. Pinned tiles and scrolling
/// rows have different clip spaces, so two complementary projections paint the
/// same native glass selection surface. The material travels with its geometry;
/// stationary hover fills exclude this surface instead of fading out early.
@MainActor
final class RadiusNativeTabSelectionGlide {
  private final class ClipView: NSView {
    override var isFlipped: Bool { true }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
    override func isAccessibilityElement() -> Bool { false }
  }

  private let clock: RadiusRowAnimationClock
  private weak var sidebar: NSView?
  private weak var document: NSView?
  private weak var scrollView: NSScrollView?
  private let pinnedClip = ClipView()
  let pinnedSurface = RadiusNativeTabSelectionSurface()
  let documentSurface = RadiusNativeTabSelectionSurface()
  private(set) var selectedID: String?
  private(set) var frame: CGRect = .zero
  private var fromFrame: CGRect = .zero
  private var targetFrame: CGRect = .zero
  private var elapsed: Double = 0
  private var sourceShowsPinned = false
  private var sourceShowsDocument = false
  private var targetPinned = false
  private var fromRadius: CGFloat = 0
  private var targetRadius: CGFloat = 0
  private var radius: CGFloat = 0
  private var dark = false
  private var appearance = RadiusNativeTabAppearance.radiusDefaults
  var isAnimating: Bool { clock.contains(self) }
  var cornerRadius: CGFloat { radius }
  var onPresentationChanged: (() -> Void)?

  init(clock: RadiusRowAnimationClock? = nil) {
    self.clock = clock ?? RadiusRowAnimationClock()
    pinnedClip.wantsLayer = true
    pinnedClip.clipsToBounds = true
    pinnedClip.layer?.masksToBounds = true
    pinnedClip.layer?.zPosition = 0.5
    documentSurface.layer?.zPosition = 0.5
    pinnedSurface.identifier = .init("radius.tab.selection-glide.pinned")
    documentSurface.identifier = .init("radius.tab.selection-glide.document")
    pinnedClip.addSubview(pinnedSurface)
    clear()
  }

  func attach(sidebar: NSView, document: NSView, scrollView: NSScrollView) {
    self.sidebar = sidebar; self.document = document; self.scrollView = scrollView
    sidebar.addSubview(pinnedClip)
    document.addSubview(documentSurface)
  }

  func select(id: String, frame nextFrame: CGRect, pinned: Bool, cornerRadius: CGFloat,
    dark: Bool, appearance: RadiusNativeTabAppearance, animated: Bool, reducedMotion: Bool) {
    let changed = selectedID != id
    let hadSelection = selectedID != nil
    self.dark = dark; self.appearance = appearance
    if !changed {
      targetPinned = pinned
      track(frame: nextFrame)
      targetRadius = cornerRadius
      if !isAnimating { radius = cornerRadius }
      if reducedMotion { finish() }
      else { paint() }
      return
    }
    sourceShowsPinned = !pinnedClip.isHidden
    sourceShowsDocument = !documentSurface.isHidden
    clock.stop(self)
    fromFrame = frame
    fromRadius = radius
    targetFrame = nextFrame; targetPinned = pinned; targetRadius = cornerRadius
    selectedID = id
    elapsed = 0
    guard animated, !reducedMotion, hadSelection, let sidebar, sidebar.window != nil,
      fromFrame != targetFrame else { finish(); return }
    // A finite ease, not a distance-dependent spring. Every switch consumes the
    // shared interaction duration; a longer trip therefore has a higher speed.
    guard clock.start(self, view: sidebar, tick: { [weak self] delta in
      self?.advance(by: delta)
    }) else { finish(); return }
    paint()
  }

  private func advance(by delta: Double) {
    elapsed += delta
    let duration = RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000
    let t = min(1, elapsed / duration)
    if t >= 1 - 0.000000001 { finish(); return }
    let p = CGFloat(1 - pow(1 - t, 3))
    frame = CGRect(x: fromFrame.minX + (targetFrame.minX - fromFrame.minX) * p,
      y: fromFrame.minY + (targetFrame.minY - fromFrame.minY) * p,
      width: fromFrame.width + (targetFrame.width - fromFrame.width) * p,
      height: fromFrame.height + (targetFrame.height - fromFrame.height) * p)
    radius = fromRadius + (targetRadius - fromRadius) * p
    paint()
  }

  /// Scrolling and structural row motion move the coordinate space, not the
  /// selection. Follow those changes without starting/restarting a glide.
  func track(frame nextFrame: CGRect) {
    guard selectedID != nil else { return }
    if isAnimating {
      let dx = nextFrame.minX - targetFrame.minX, dy = nextFrame.minY - targetFrame.minY
      fromFrame = fromFrame.offsetBy(dx: dx, dy: dy)
      frame = frame.offsetBy(dx: dx, dy: dy)
      targetFrame = nextFrame
    } else {
      frame = nextFrame; targetFrame = nextFrame
    }
    paint()
  }

  private func finish() {
    clock.stop(self)
    frame = targetFrame; radius = targetRadius
    paint()
  }

  private func paint() {
    guard let sidebar, let document, let scrollView, selectedID != nil else { return }
    CATransaction.begin(); CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    // The scroll view supplies the other half of this clip. An offscreen normal
    // selection must never leak into the pinned tiles or sidebar header.
    pinnedClip.frame = CGRect(x: 0, y: 0, width: sidebar.bounds.width,
      height: scrollView.convert(scrollView.bounds, to: sidebar).minY)
    pinnedSurface.frame = pinnedClip.convert(frame, from: sidebar)
    documentSurface.frame = document.convert(frame, from: sidebar)
    pinnedClip.isHidden = !targetPinned && (!isAnimating || !sourceShowsPinned)
    documentSurface.isHidden = targetPinned && (!isAnimating || !sourceShowsDocument)
    for surface in [pinnedSurface, documentSurface] {
      surface.configure(selected: true, dark: dark, cornerRadius: radius, appearance: appearance,
        style: .selectedTab)
      surface.layoutSubtreeIfNeeded()
    }
    onPresentationChanged?()
  }

  func clear() {
    clock.stop(self)
    selectedID = nil
    pinnedClip.isHidden = true; documentSurface.isHidden = true
    onPresentationChanged?()
  }

  func detach() {
    clear()
    pinnedClip.removeFromSuperview(); documentSurface.removeFromSuperview()
    sidebar = nil; document = nil; scrollView = nil
  }
}
