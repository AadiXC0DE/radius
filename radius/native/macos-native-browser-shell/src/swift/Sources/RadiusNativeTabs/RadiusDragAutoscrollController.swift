import AppKit
import CoreVideo
import QuartzCore

/// Only owns transient scroll presentation. It never changes browser state,
/// reads the global pointer, or runs a display driver outside an active drag.
@MainActor
final class RadiusDragAutoscrollController: NSObject {
  private weak var scrollView: NSScrollView?
  private var pointerInWindow: CGPoint?
  private(set) var state = RadiusDragAutoscrollState()
  private var pendingDelay: Task<Void, Never>?
  private var displayDriver: RadiusNativeDisplayDriver?
  private(set) var deliveredTicks = 0
  private(set) var scrollSteps = 0
  var onDriverFailure: (() -> Void)?

  init(scrollView: NSScrollView) {
    self.scrollView = scrollView
    super.init()
    NotificationCenter.default.addObserver(self, selector: #selector(liveScrollBegan),
      name: NSScrollView.willStartLiveScrollNotification, object: scrollView)
    NotificationCenter.default.addObserver(self, selector: #selector(liveScrollEnded),
      name: NSScrollView.didEndLiveScrollNotification, object: scrollView)
  }

  deinit { pendingDelay?.cancel(); NotificationCenter.default.removeObserver(self) }

  func update(pointInWindow: CGPoint) {
    pointerInWindow = pointInWindow
    refreshViewport()
  }

  func refreshViewport() {
    let oldToken = state.pendingToken
    guard let scrollView, let pointerInWindow, scrollView.window != nil,
      !scrollView.isHiddenOrHasHiddenAncestor else { stop(); return }
    let local = scrollView.convert(pointerInWindow, from: nil)
    let bounds = scrollView.bounds
    state.update(point: CGPoint(x: local.x - bounds.minX,
      y: scrollView.isFlipped ? local.y - bounds.minY : bounds.maxY - local.y),
      viewportSize: bounds.size)
    synchronizeDriver(previousToken: oldToken)
  }

  func stop() {
    pointerInWindow = nil
    state.cancel()
    pendingDelay?.cancel(); pendingDelay = nil
    displayDriver?.stop(); displayDriver = nil
  }

  private func synchronizeDriver(previousToken: UUID?) {
    if previousToken != state.pendingToken {
      pendingDelay?.cancel(); pendingDelay = nil
      if let token = state.pendingToken {
        pendingDelay = Task { @MainActor [weak self] in
          do { try await Task.sleep(for: RadiusDragAutoscrollState.delay) }
          catch { return }
          guard !Task.isCancelled, let self, self.state.delayElapsed(token: token) else { return }
          self.pendingDelay = nil
          // Revalidate current bounds/visibility after the asynchronous wait.
          self.refreshViewport()
          guard self.state.pointsPerDeliveredTick != nil, let view = self.scrollView else { return }
          guard let driver = RadiusNativeDisplayDriver(view: view, callback: { [weak self] in self?.tick() }) else {
            self.stop()
            self.onDriverFailure?()
            return
          }
          self.displayDriver = driver
        }
      }
    }
    if state.pointsPerDeliveredTick == nil {
      displayDriver?.stop(); displayDriver = nil
    }
  }

  private func tick() {
    deliveredTicks += 1
    guard let scrollView, scrollView.window != nil, !scrollView.isHiddenOrHasHiddenAncestor,
      let speed = state.pointsPerDeliveredTick else { stop(); return }
    let clip = scrollView.contentView
    guard let document = scrollView.documentView else { stop(); return }
    let before = clip.bounds
    let direction: CGFloat = document.isFlipped ? 1 : -1
    let proposed = before.offsetBy(dx: 0, dy: speed * direction)
    let constrained = clip.constrainBoundsRect(proposed)
    // No dt scaling or catch-up bursts: one step per delivered callback. Let
    // AppKit preserve document/inset constraints and never introduce x motion.
    let target = CGPoint(x: before.minX, y: constrained.minY)
    guard target != before.origin else { return }
    clip.scroll(to: target)
    scrollView.reflectScrolledClipView(clip)
    scrollSteps += 1
  }

  @objc private func liveScrollBegan() {
    state.liveScrollBegan()
    pendingDelay?.cancel(); pendingDelay = nil
    displayDriver?.stop(); displayDriver = nil
  }

  @objc private func liveScrollEnded() { state.liveScrollEnded() }
}

/// View-synchronized CADisplayLink on macOS 14+. The existing product also
/// supports macOS 13, where CoreVideo delivers coalesced main-queue callbacks.
/// That compatibility path needs its own cadence measurements, not a Dia claim.
@MainActor
final class RadiusNativeDisplayDriver: NSObject {
  private var modern: AnyObject?
  private var legacy: CVDisplayLink?
  private var delivery: DispatchSourceUserDataAdd?
  private let callback: () -> Void

  init?(view: NSView, callback: @escaping () -> Void) {
    self.callback = callback
    super.init()
    if #available(macOS 14.0, *) {
      let target = RadiusDragDisplayTarget()
      target.callback = { [weak self] in self?.fire() }
      let link = view.displayLink(target: target, selector: #selector(RadiusDragDisplayTarget.fire))
      modern = link
      link.add(to: .main, forMode: .common)
    } else {
      let source = DispatchSource.makeUserDataAddSource(queue: .main)
      source.setEventHandler { [weak self] in self?.fire() }
      source.activate()
      delivery = source
      var link: CVDisplayLink?
      let number = view.window?.screen?.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber
      guard let number,
        CVDisplayLinkCreateWithCGDisplay(number.uint32Value, &link) == kCVReturnSuccess,
        let link else { source.cancel(); delivery = nil; return nil }
      legacy = link
      guard CVDisplayLinkSetOutputHandler(link, { _, _, _, _, _ in
        source.add(data: 1)
        return kCVReturnSuccess
      }) == kCVReturnSuccess, CVDisplayLinkStart(link) == kCVReturnSuccess else {
        stop(); return nil
      }
    }
  }

  @objc private func fire() { callback() }

  deinit {
    if #available(macOS 14.0, *) { (modern as? CADisplayLink)?.invalidate() }
    if let legacy { CVDisplayLinkStop(legacy) }
    delivery?.cancel()
  }

  func stop() {
    if #available(macOS 14.0, *) { (modern as? CADisplayLink)?.invalidate() }
    modern = nil
    if let legacy { CVDisplayLinkStop(legacy) }
    legacy = nil
    delivery?.cancel(); delivery = nil
  }
}

/// CADisplayLink retains its target. This proxy does not retain the driver, so
/// losing the window/controller still tears down the link without an idle leak.
@MainActor
private final class RadiusDragDisplayTarget: NSObject {
  var callback: (() -> Void)?
  @objc func fire() { callback?() }
}
