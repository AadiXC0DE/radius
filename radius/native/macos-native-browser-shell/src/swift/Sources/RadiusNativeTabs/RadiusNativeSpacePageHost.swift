import AppKit
import QuartzCore

/// Opt-in, window-scoped home for retained profile sidebar pages. The legacy
/// cross-window pager still uses leases; a stable host must never reparent a
/// dense NSTextField tree in the input, display-tick, or completion path.
@MainActor
final class RadiusNativeSpacePageHost {
  final class Surface: NSView {
    private final class Track: NSView {
      override var isFlipped: Bool { true }
      override func hitTest(_ point: NSPoint) -> NSView? {
        // Pages occupy signed slots outside this translating view's original
        // bounds. Disabling visual clipping does not extend NSView hit testing.
        // The stationary viewport owns the input clip; pages own their controls.
        guard !isHidden, alphaValue > 0, let viewport = superview,
          viewport.bounds.contains(point) else { return nil }
        let local = convert(point, from: viewport)
        for page in subviews.reversed() where !page.isHidden {
          if let hit = page.hitTest(local) { return hit }
        }
        return nil
      }
    }
    let track: NSView = Track()
    var acceptsPageInput = true
    override var isFlipped: Bool { true }
    override func isAccessibilityElement() -> Bool { true }
    override func accessibilityRole() -> NSAccessibility.Role? { .group }
    override func accessibilityLabel() -> String? { "Space tabs" }
    override func accessibilityChildren() -> [Any]? {
      track.subviews.flatMap(\.subviews).filter { !$0.isHidden && !$0.isAccessibilityHidden() }
    }
    override func hitTest(_ point: NSPoint) -> NSView? {
      guard acceptsPageInput else { return nil }
      let hit = super.hitTest(point)
      return hit === self || hit === track ? nil : hit
    }
    override init(frame: NSRect) {
      super.init(frame: frame)
      wantsLayer = true; clipsToBounds = true; layer?.masksToBounds = true
      layer?.zPosition = 2_001
      identifier = .init("radius.space.page-host")
      // The track is only a translating container; individual pages own clips.
      track.wantsLayer = true
      track.clipsToBounds = false; track.layer?.masksToBounds = false
      addSubview(track)
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  }

  @MainActor private final class Entry {
    let page: RadiusNativeSpacePageView
    let container = RadiusNativeSpaceLayerContainer(frame: .zero)
    weak var home: NSView?
    let autoresizingMask: NSView.AutoresizingMask
    var slot: CGFloat = 0
    var eligible = true
    init(page: RadiusNativeSpacePageView, home: NSView) {
      self.page = page; self.home = home; autoresizingMask = page.autoresizingMask
    }
  }

  private static let hosts = NSMapTable<NSWindow, RadiusNativeSpacePageHost>(
    keyOptions: .weakMemory, valueOptions: .strongMemory)

  static func forWindow(_ window: NSWindow) -> RadiusNativeSpacePageHost {
    if let host = hosts.object(forKey: window) { return host }
    let host = RadiusNativeSpacePageHost()
    hosts.setObject(host, forKey: window)
    return host
  }

  let surface = Surface(frame: .zero)
  private let clock: RadiusRowAnimationClock
  private var entries: [ObjectIdentifier: Entry] = [:]
  private var visible: Set<ObjectIdentifier> = []
  private var selected: ObjectIdentifier?
  private var from: CGFloat = 0
  private var target: CGFloat = 0
  private var elapsed: Double = 0
  private var progress: ((CGFloat) -> Void)?
  private var finish: (() -> Void)?
  private(set) var position: CGFloat = 0
  var isAnimating: Bool { clock.contains(self) }

  init(clock: RadiusRowAnimationClock? = nil) { self.clock = clock ?? RadiusRowAnimationClock() }

  func register(_ page: RadiusNativeSpacePageView, in home: NSView, presented: Bool) {
    CATransaction.begin(); CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    let id = ObjectIdentifier(page)
    guard entries[id] == nil, let container = home.window?.contentView else { return }
    if surface.superview == nil {
      container.addSubview(surface, positioned: .above, relativeTo: nil)
      if let window = container.window {
        window.setAccessibilityChildren((window.accessibilityChildren() ?? []) + [surface])
      }
    }
    let entry = Entry(page: page, home: home)
    entries[id] = entry
    page.autoresizingMask = []
    surface.track.addSubview(entry.container)
    entry.container.frame = surface.bounds
    entry.container.addSubview(page)
    page.frame = CGRect(origin: .init(x: 0, y: -RadiusNativeSpaceTransition.region(in: home.bounds).minY), size: home.bounds.size)
    if presented { selected = id; visible = [id] }
    applyVisibility()
    update(page, eligible: true)
  }

  func update(_ page: RadiusNativeSpacePageView, eligible: Bool) {
    CATransaction.begin(); CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    let id = ObjectIdentifier(page)
    guard let entry = entries[id], let home = entry.home else { return }
    entry.eligible = eligible
    if page.appearance?.name != home.effectiveAppearance.name { page.appearance = home.effectiveAppearance }
    if page.frame.size != home.bounds.size { page.setFrameSize(home.bounds.size) }
    guard selected == id, let container = surface.superview else { return }
    if (!eligible || home.alphaValue == 0) && isAnimating { settle() }
    let region = RadiusNativeSpaceTransition.region(in: home.bounds)
    let frame = home.convert(region, to: container)
    if surface.frame != frame {
      settle()
      surface.frame = frame
      surface.track.frame = surface.bounds
      for item in entries.values {
        item.container.frame = CGRect(x: item.slot * frame.width, y: 0, width: frame.width, height: frame.height)
        item.page.setFrameOrigin(.init(x: 0, y: -region.minY))
      }
      commitPosition()
    }
    if surface.alphaValue != home.alphaValue { surface.alphaValue = home.alphaValue }
    surface.isHidden = !eligible || region.isEmpty || home.alphaValue == 0
    surface.setAccessibilityHidden(surface.isHidden)
  }

  @discardableResult
  func select(_ page: RadiusNativeSpacePageView, direction: Int, animated: Bool,
    onProgress: ((CGFloat) -> Void)? = nil, onFinish: (() -> Void)? = nil) -> Bool {
    CATransaction.begin(); CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    let id = ObjectIdentifier(page)
    guard let incoming = entries[id], selected != id else { return false }
    let outgoing = selected
    if !isAnimating {
      position = 0
      visible = outgoing.map { [$0] } ?? []
      if let outgoing { entries[outgoing]?.slot = 0 }
    }
    clock.stop(self)
    finish?(); finish = nil; progress = nil
    if !visible.contains(id) {
      incoming.slot = direction < 0 ? floor(position) - 1 : ceil(position) + 1
    }
    selected = id; from = position; target = incoming.slot; elapsed = 0
    visible = Set(visible.filter { abs((entries[$0]?.slot ?? 0) - position) < 1 })
    visible.insert(id)
    update(page, eligible: incoming.eligible)
    // Paint both page backing stores at a visible model origin. Positioning an
    // incoming NSTextField tree offscreen and transforming only its ancestor
    // leaves AppKit's visibleRect empty and can drop text during the slide.
    surface.track.frame = surface.bounds
    for item in entries.values where visible.contains(ObjectIdentifier(item.page)) {
      item.container.frame = surface.bounds
      item.page.setFrameOrigin(.init(x: 0,
        y: -RadiusNativeSpaceTransition.region(in: item.page.bounds).minY))
      item.container.translateChildren(x: item.slot * surface.bounds.width)
    }
    setPosition(position)
    progress = onProgress; finish = onFinish
    if animated, outgoing != nil, incoming.eligible, !surface.bounds.isEmpty,
      clock.start(self, view: surface, tick: { [weak self] in self?.advance(by: $0) }) {
      surface.identifier = .init("radius.space.transition")
      applyVisibility(); progress?(0)
    } else { settle() }
    return true
  }

  func setPresented(_ page: RadiusNativeSpacePageView, _ presented: Bool) {
    let id = ObjectIdentifier(page)
    if presented {
      if selected != id { _ = select(page, direction: 1, animated: false) }
    } else if selected == id {
      settle(); selected = nil; visible = []; applyVisibility()
      surface.isHidden = true; surface.setAccessibilityHidden(true)
    }
  }

  func settle() {
    CATransaction.begin(); CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    clock.stop(self)
    position = target
    commitPosition()
    visible = selected.map { [$0] } ?? []
    surface.identifier = .init("radius.space.page-host")
    applyVisibility()
    let completion = finish; finish = nil; progress = nil
    completion?()
  }

  private func applyVisibility() {
    surface.acceptsPageInput = !isAnimating
    for (id, entry) in entries {
      let hidden = !visible.contains(id)
      if entry.page.isHidden != hidden { entry.page.isHidden = hidden }
      if entry.container.isHidden != hidden { entry.container.isHidden = hidden }
      let accessibilityHidden = id != selected || isAnimating
      if entry.page.isAccessibilityHidden() != accessibilityHidden { entry.page.setAccessibilityHidden(accessibilityHidden) }
    }
  }

  private func setPosition(_ value: CGFloat) {
    position = value
    // Moving NSView geometry walks every descendant's AppKit tracking areas
    // on each display tick. Keep that tree stationary during the flight; only
    // the compositor translation changes. Input/AX remain gated until settle.
    surface.track.layer?.sublayerTransform = CATransform3DMakeTranslation(
      -value * surface.bounds.width - surface.track.frame.minX, 0, 0)
  }

  private func commitPosition() {
    // One atomic model-geometry commit restores normal AppKit hit testing and
    // accessibility coordinates, including resize, reversal and Reduced Motion.
    surface.track.layer?.sublayerTransform = CATransform3DIdentity
    for item in entries.values {
      item.container.translateChildren(x: 0)
      let frame = CGRect(x: item.slot * surface.bounds.width, y: 0,
        width: surface.bounds.width, height: surface.bounds.height)
      if item.container.frame != frame { item.container.frame = frame }
    }
    let origin = CGPoint(x: -position * surface.bounds.width, y: 0)
    if surface.track.frame.origin != origin { surface.track.setFrameOrigin(origin) }
  }

  private func advance(by delta: Double) {
    guard !surface.isHidden, surface.window != nil else { settle(); return }
    elapsed += delta
    let fraction = min(1, elapsed / RadiusNativeSpaceTransition.duration)
    let eased = CGFloat(1 - pow(1 - fraction, 3))
    setPosition(from + (target - from) * eased)
    progress?(eased)
    if fraction >= 1 { settle() }
  }

  func unregister(_ page: RadiusNativeSpacePageView) {
    let id = ObjectIdentifier(page)
    guard let entry = entries.removeValue(forKey: id) else { return }
    settle()
    if selected == id { selected = nil; visible = [] }
    page.isHidden = false; page.setAccessibilityHidden(false)
    page.autoresizingMask = entry.autoresizingMask
    if let home = entry.home { home.addSubview(page); page.frame = home.bounds }
    else { page.removeFromSuperview() }
    entry.container.removeFromSuperview()
    if entries.isEmpty {
      if let window = surface.window {
        window.setAccessibilityChildren(window.accessibilityChildren()?.filter { ($0 as AnyObject) !== surface })
        Self.hosts.removeObject(forKey: window)
      }
      surface.removeFromSuperview()
    }
  }
}
