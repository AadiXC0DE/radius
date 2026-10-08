import AppKit

/// Two-finger trackpad scrolling is a phased scrollWheel stream, not AppKit's
/// discrete (typically three-finger) swipe event. Lock the axis once, commit
/// one adjacent Space, and consume the horizontal tail without using a timer.
struct RadiusNativeSpaceSwipe {
  struct Result {
    var consumed = false
    var spaceId: String?
  }

  // Distances are scroll points, not animation durations or input delays.
  static let axisSlop: CGFloat = 8
  static let activationDistance: CGFloat = 48
  private enum Axis { case undecided, horizontal, vertical }
  private var axis = Axis.undecided
  private var tracking = false
  private var committed = false
  private var x: CGFloat = 0
  private var verticalTravel: CGFloat = 0
  private var spaceIds: [String] = []
  private var sourceId: String?

  mutating func reset() { self = Self() }

  mutating func handle(_ event: NSEvent, canStart: Bool, spaces: [RadiusNativeSpace]) -> Result {
    guard event.type == .scrollWheel else { return Result() }
    guard event.hasPreciseScrollingDeltas,
      event.modifierFlags.intersection([.command, .control, .option, .shift]).isEmpty,
      event.scrollingDeltaX.isFinite, event.scrollingDeltaY.isFinite else {
      reset(); return Result()
    }
    if !event.momentumPhase.isEmpty {
      let consumed = axis == .horizontal
      if event.momentumPhase.contains(.ended) || event.momentumPhase.contains(.cancelled) { reset() }
      return Result(consumed: consumed)
    }
    guard !event.phase.isEmpty else { reset(); return Result() }
    if event.phase.contains(.began) {
      reset()
      guard canStart, spaces.count > 1, let active = spaces.first(where: \.active) else { return Result() }
      tracking = true
      spaceIds = spaces.map(\.id)
      sourceId = active.id
    }
    guard tracking else { return Result() }
    if event.phase.contains(.cancelled) {
      let consumed = axis == .horizontal
      reset(); return Result(consumed: consumed)
    }
    // A click/shortcut, deletion, or reorder during recognition must not send
    // the gesture to a different destination than the one it started on.
    if !committed && (spaces.first(where: \.active)?.id != sourceId || spaces.map(\.id) != spaceIds) {
      reset(); return Result()
    }
    x += event.scrollingDeltaX
    verticalTravel += abs(event.scrollingDeltaY)
    if axis == .undecided {
      if abs(x) >= Self.axisSlop && abs(x) > verticalTravel * 1.5 { axis = .horizontal }
      else if verticalTravel >= Self.axisSlop { axis = .vertical }
    }
    var result = Result(consumed: axis == .horizontal)
    if axis == .horizontal, !committed, abs(x) >= Self.activationDistance,
      let index = spaceIds.firstIndex(where: { $0 == sourceId }) {
      committed = true
      // scrollingDeltaX already includes the user's macOS scrolling setting.
      // Content moving left reveals the next dot; right reveals the previous.
      let target = index + (x < 0 ? 1 : -1)
      if spaceIds.indices.contains(target) { result.spaceId = spaceIds[target] }
    }
    if event.phase.contains(.ended) {
      tracking = false
      // Keep horizontal ownership for the following momentum sequence.
    }
    return result
  }
}
