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
    weak var spacesView: RadiusNativeSpacesView?
    let autoresizingMask: NSView.AutoresizingMask
    var slot: CGFloat = 0
    var eligible = true
    var spaceId: String?
    init(page: RadiusNativeSpacePageView, home: NSView, spacesView: RadiusNativeSpacesView?) {
      self.page = page; self.home = home; autoresizingMask = page.autoresizingMask
      self.spacesView = spacesView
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
  private(set) var isInteracting = false
  private var swipeStartPosition: CGFloat = 0
  private var swipeSlots: [String: CGFloat] = [:]
  private var swipeSpaces: [RadiusNativeSpace] = []
  private var loadingPages: [String: RadiusNativeSpaceLayerContainer] = [:]
  let creationEdge = RadiusNativeSpaceCreationEdgeView(frame: .zero)
  private var creationEdgeEnabled = false
  private var creationEdgeDark = false
  private var creationEdgeAccent = NSColor.controlAccentColor
  private var creationEdgeTrailingGutter: CGFloat = 0
  var isAnimating: Bool { clock.contains(self) }

  init(clock: RadiusRowAnimationClock? = nil) { self.clock = clock ?? RadiusRowAnimationClock() }

  func register(_ page: RadiusNativeSpacePageView, in home: NSView, presented: Bool,
    spacesView: RadiusNativeSpacesView? = nil) {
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
    let entry = Entry(page: page, home: home, spacesView: spacesView)
    entries[id] = entry
    spacesView?.setSelectionPresentation(spaceIndicatorWeights)
    page.autoresizingMask = []
    surface.track.addSubview(entry.container)
    entry.container.frame = surface.bounds
    entry.container.addSubview(page)
    page.frame = CGRect(origin: .init(x: 0, y: -RadiusNativeSpaceTransition.region(in: home.bounds).minY), size: home.bounds.size)
    if presented { selected = id; visible = [id] }
    applyVisibility()
    update(page, eligible: true)
  }

  func update(_ page: RadiusNativeSpacePageView, eligible: Bool, spaceId: String? = nil) {
    CATransaction.begin(); CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    let id = ObjectIdentifier(page)
    guard let entry = entries[id], let home = entry.home else { return }
    entry.eligible = eligible
    if let spaceId { entry.spaceId = spaceId }
    if page.appearance?.name != home.effectiveAppearance.name { page.appearance = home.effectiveAppearance }
    if page.frame.size != home.bounds.size { page.setFrameSize(home.bounds.size) }
    if isInteracting, selected != id, eligible, let spaceId = entry.spaceId,
      let slot = swipeSlots[spaceId], !visible.contains(id) {
      entry.slot = slot
      prepareMovingPage(entry)
      visible.insert(id)
      loadingPages.removeValue(forKey: spaceId)?.removeFromSuperview()
      applyVisibility()
    }
    guard selected == id, let container = surface.superview else { return }
    if (!eligible || home.alphaValue == 0) && (isAnimating || isInteracting) { settle() }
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
  func select(_ page: RadiusNativeSpacePageView, direction: Int, animated: Bool, targetSlot: CGFloat? = nil,
    onProgress: ((CGFloat) -> Void)? = nil, onFinish: (() -> Void)? = nil) -> Bool {
    CATransaction.begin(); CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    let id = ObjectIdentifier(page)
    guard let incoming = entries[id], selected != id else { return false }
    let outgoing = selected
    if !isAnimating && !isInteracting {
      position = 0
      visible = outgoing.map { [$0] } ?? []
      if let outgoing { entries[outgoing]?.slot = 0 }
    }
    clock.stop(self)
    isInteracting = false
    creationEdgeEnabled = false
    updateCreationEdge(excess: 0)
    finish?(); finish = nil; progress = nil
    if !visible.contains(id) {
      incoming.slot = targetSlot ?? (direction < 0 ? floor(position) - 1 : ceil(position) + 1)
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

  /// Keep the selected page and its neighbours on one compositor-owned strip.
  /// No selection, view reparenting, or AppKit row layout occurs per sample.
  @discardableResult
  func trackSwipe(from page: RadiusNativeSpacePageView, spaces: [RadiusNativeSpace], translation: CGFloat,
    allowsSpaceCreation: Bool = false, reducedMotion: Bool = false) -> CGFloat {
    let spaceIds = spaces.map(\.id)
    let id = ObjectIdentifier(page)
    guard selected == id, let source = entries[id], let spaceId = source.spaceId,
      let index = spaceIds.firstIndex(of: spaceId), surface.bounds.width > 0 else { return 0 }
    CATransaction.begin(); CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    if !isInteracting {
      swipeStartPosition = isAnimating ? position - source.slot : 0
      if creationEdgeEnabled, swipeStartPosition > 0 {
        swipeStartPosition = RadiusNativeSpaceCreationOverdrag.rawExcess(
          forElasticExcess: swipeStartPosition * surface.bounds.width) / surface.bounds.width
      }
      clock.stop(self)
      finish?(); finish = nil; progress = nil
      loadingPages.values.forEach { $0.removeFromSuperview() }; loadingPages = [:]
      isInteracting = true
      position = swipeStartPosition; target = 0; source.slot = 0
      visible = [id]
      swipeSlots = [spaceId: 0]
      swipeSpaces = spaces
      for neighbour in [index - 1, index + 1] where spaceIds.indices.contains(neighbour) {
        swipeSlots[spaceIds[neighbour]] = CGFloat(neighbour - index)
        if let entry = entries.values.first(where: { $0.spaceId == spaceIds[neighbour] && $0.eligible }) {
          entry.slot = CGFloat(neighbour - index)
          visible.insert(ObjectIdentifier(entry.page))
        } else { prepareLoadingPage(spaces[neighbour], slot: CGFloat(neighbour - index)) }
      }
      surface.track.frame = surface.bounds
      for key in visible {
        guard let entry = entries[key] else { continue }
        prepareMovingPage(entry)
      }
      applyVisibility()
    }
    creationEdgeEnabled = allowsSpaceCreation && index == spaces.count - 1
    creationEdge.reducedMotion = reducedMotion
    // The geometry belongs to the ordered Spaces, not runtime readiness. A
    // neighbour arriving during a held peek fills its slot without moving it.
    let slots = swipeSlots.values
    let requested = swipeStartPosition - translation / surface.bounds.width
    let excess = creationEdgeEnabled
      ? RadiusNativeSpaceCreationOverdrag.elasticExcess(forRawExcess: max(0, requested * surface.bounds.width)) : 0
    let next = excess > 0 ? excess / surface.bounds.width
      : min(slots.max() ?? 0, max(slots.min() ?? 0, requested))
    setPosition(reducedMotion ? 0 : next)
    if reducedMotion { updateCreationEdge(excess: excess) }
    return excess
  }

  func configureCreationEdge(dark: Bool, accent: NSColor, trailingGutter: CGFloat = 0) {
    creationEdgeDark = dark; creationEdgeAccent = accent
    creationEdgeTrailingGutter = trailingGutter
  }

  private func updateCreationEdge(excess: CGFloat) {
    guard let container = surface.superview, let selected,
      let home = entries[selected]?.home else { creationEdge.isHidden = true; return }
    if creationEdge.superview == nil {
      container.addSubview(creationEdge, positioned: .above, relativeTo: surface)
      creationEdge.layer?.zPosition = 2_001
    }
    let sidebar = home.convert(home.bounds, to: container)
    creationEdge.frame = CGRect(x: sidebar.maxX + creationEdgeTrailingGutter - min(85, sidebar.width), y: sidebar.minY,
      width: min(85, sidebar.width), height: sidebar.height)
    creationEdge.update(excess: creationEdgeEnabled ? excess : 0,
      dark: creationEdgeDark, accent: creationEdgeAccent)
  }

  private func prepareMovingPage(_ entry: Entry) {
    entry.container.frame = surface.bounds
    entry.page.setFrameOrigin(.init(x: 0,
      y: -RadiusNativeSpaceTransition.region(in: entry.page.bounds).minY))
    entry.container.translateChildren(x: entry.slot * surface.bounds.width)
  }

  private func prepareLoadingPage(_ space: RadiusNativeSpace, slot: CGFloat) {
    guard loadingPages[space.id] == nil else { return }
    let container = RadiusNativeSpaceLayerContainer(frame: surface.bounds)
    container.setAccessibilityHidden(true)
    let title = NSTextField(labelWithString: space.name)
    title.font = .systemFont(ofSize: 16, weight: .semibold)
    title.frame = CGRect(x: 16, y: 24, width: max(0, surface.bounds.width - 32), height: 24)
    let status = NSTextField(labelWithString: "Loading tabs…")
    status.textColor = .secondaryLabelColor
    status.frame = CGRect(x: 16, y: 54, width: max(0, surface.bounds.width - 32), height: 20)
    container.addSubview(title); container.addSubview(status)
    surface.track.addSubview(container)
    container.translateChildren(x: slot * surface.bounds.width)
    loadingPages[space.id] = container
  }

  func cancelSwipe(from page: RadiusNativeSpacePageView, animated: Bool) {
    guard isInteracting, selected == ObjectIdentifier(page) else { return }
    isInteracting = false
    from = position; target = entries[ObjectIdentifier(page)]?.slot ?? 0; elapsed = 0
    if animated, position != target,
      clock.start(self, view: surface, tick: { [weak self] in self?.advance(by: $0) }) {
      applyVisibility()
    } else { settle() }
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
    isInteracting = false
    creationEdgeEnabled = false
    updateCreationEdge(excess: 0)
    swipeSlots = [:]; swipeSpaces = []
    updateSpaceIndicators()
    loadingPages.values.forEach { $0.removeFromSuperview() }; loadingPages = [:]
    position = target
    commitPosition()
    visible = selected.map { [$0] } ?? []
    surface.identifier = .init("radius.space.page-host")
    applyVisibility()
    let completion = finish; finish = nil; progress = nil
    completion?()
  }

  private func applyVisibility() {
    surface.acceptsPageInput = !isAnimating && !isInteracting
    for (id, entry) in entries {
      let hidden = !visible.contains(id)
      if entry.page.isHidden != hidden { entry.page.isHidden = hidden }
      if entry.container.isHidden != hidden { entry.container.isHidden = hidden }
      let accessibilityHidden = id != selected || isAnimating || isInteracting
      if entry.page.isAccessibilityHidden() != accessibilityHidden { entry.page.setAccessibilityHidden(accessibilityHidden) }
    }
    // Restore hover only after all page visibility and model geometry agree.
    // AppKit need not emit a new mouseEntered when a page lands under a still
    // pointer; the input owner must reconcile that pointer at this boundary.
    for (id, entry) in entries {
      entry.page.acceptsSpaceInput = id == selected && surface.acceptsPageInput && entry.eligible
    }
  }

  private func setPosition(_ value: CGFloat) {
    position = value
    updateSpaceIndicators()
    updateCreationEdge(excess: max(0, value * surface.bounds.width))
    // Moving NSView geometry walks every descendant's AppKit tracking areas
    // on each display tick. Keep that tree stationary during the flight; only
    // the compositor translation changes. Input/AX remain gated until settle.
    surface.track.layer?.sublayerTransform = CATransform3DMakeTranslation(
      -value * surface.bounds.width - surface.track.frame.minX, 0, 0)
  }

  private var spaceIndicatorWeights: [String: CGFloat]? {
    guard !swipeSlots.isEmpty else { return nil }
    let dotPosition = creationEdgeEnabled ? min(0, position) : position
    return swipeSlots.mapValues { max(0, 1 - abs(dotPosition - $0)) }
  }

  private func updateSpaceIndicators() {
    let weights = spaceIndicatorWeights
    // Each retained shell has a fixed footer. Give the incoming footer the
    // same live sample so presentation handoff cannot jump ahead of the page.
    for entry in entries.values { entry.spacesView?.setSelectionPresentation(weights) }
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
    entry.spacesView?.setSelectionPresentation(nil)
    if selected == id || (isAnimating && visible.contains(id)) { settle() }
    else if isInteracting, let spaceId = entry.spaceId, let slot = swipeSlots[spaceId],
      let space = swipeSpaces.first(where: { $0.id == spaceId }) {
      prepareLoadingPage(space, slot: slot)
    }
    visible.remove(id)
    if selected == id { selected = nil; visible = [] }
    page.isHidden = false; page.setAccessibilityHidden(false)
    page.acceptsSpaceInput = true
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
      creationEdge.removeFromSuperview()
    }
  }
}
