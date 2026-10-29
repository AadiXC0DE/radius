import Foundation

/// Release-to-create state for the elastic area beyond the final saved Space.
/// Input is the visible elastic excess, independent of the rubberband curve.
struct RadiusNativeSpaceCreationOverdrag {
  static let revealDistance: CGFloat = 15
  static let activationDistance: CGFloat = 22.5
  // Arc deliberately requires the gesture to remain armed for more than
  // 100 ms. This is a hold requirement, not a UI animation or input delay.
  static let activationHoldDuration: TimeInterval = 0.1
  private static let elasticLimit: CGFloat = 255
  private static let resistance: CGFloat = 0.15

  /// Arc's right-edge resistance maps raw positive drag distance to the
  /// visible elastic excess used by the cue and activation threshold.
  static func elasticExcess(forRawExcess excess: CGFloat) -> CGFloat {
    guard excess.isFinite, excess > 0 else { return 0 }
    return elasticLimit * (1 - 1 / (1 + resistance * excess / elasticLimit))
  }

  /// Adopt a visible settling position without jumping on the first zero-
  /// delta sample of a new gesture. The asymptote has no finite inverse.
  static func rawExcess(forElasticExcess excess: CGFloat) -> CGFloat {
    guard excess.isFinite, excess > 0, excess < elasticLimit else { return 0 }
    let raw = excess / (1 - excess / elasticLimit) / resistance
    return raw.isFinite ? raw : 0
  }

  struct Presentation: Equatable {
    var progress: CGFloat = 0
    var opacity: CGFloat = 0
    var isArmed = false
    var armedChanged = false
  }

  private var armedAt: TimeInterval?
  private var lastTimestamp: TimeInterval?

  mutating func update(excess: CGFloat, timestamp: TimeInterval) -> Presentation {
    let wasArmed = armedAt != nil
    guard excess.isFinite, valid(timestamp: timestamp) else {
      reset()
      return Presentation(armedChanged: wasArmed)
    }
    lastTimestamp = timestamp
    let distance = max(0, excess)
    let isArmed = distance >= Self.activationDistance
    if isArmed {
      if armedAt == nil { armedAt = timestamp }
    } else {
      armedAt = nil
    }
    return Presentation(
      progress: min(distance / Self.activationDistance, 1),
      opacity: min(distance / Self.revealDistance, 1),
      isArmed: isArmed,
      armedChanged: isArmed != wasArmed)
  }

  /// The release event's timestamp accounts for a stationary hold even when
  /// AppKit sends no changed samples while the fingers remain on the trackpad.
  mutating func finish(timestamp: TimeInterval, cancelled: Bool = false) -> Bool {
    defer { reset() }
    guard !cancelled, valid(timestamp: timestamp), let armedAt else { return false }
    return timestamp - armedAt > Self.activationHoldDuration
  }

  mutating func reset() {
    armedAt = nil
    lastTimestamp = nil
  }

  private func valid(timestamp: TimeInterval) -> Bool {
    timestamp.isFinite && timestamp >= 0 && (lastTimestamp.map { timestamp >= $0 } ?? true)
  }
}
