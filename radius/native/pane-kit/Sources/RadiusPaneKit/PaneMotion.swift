import Foundation

public enum PaneContentSizing: Sendable { case followsSurface, pinnedDuringMotion }

public struct PanePresentation: Equatable, Sendable {
  public var frame: CGRect
  public var contentSize: CGSize
  public var opacity: CGFloat
  public init(frame: CGRect, contentSize: CGSize? = nil, opacity: CGFloat = 1) {
    self.frame = frame; self.contentSize = contentSize ?? frame.size; self.opacity = opacity
  }
}

/// One clock, one frame plan for all panes. Inject time for deterministic tests.
/// Retargeting samples current presentation, never the previous destination.
public struct PaneMotion: Sendable {
  public private(set) var isAnimating = false
  public private(set) var generation: UInt64 = 0
  public private(set) var targetFrames: [String: CGRect] = [:]
  private var starts: [String: PanePresentation] = [:]
  private var startTime: TimeInterval = 0
  private var duration = PaneTiming.interactionDuration
  private var sizing: PaneContentSizing = .pinnedDuringMotion

  public init() {}

  public mutating func retarget(to frames: [String: CGRect], at time: TimeInterval,
                               duration: TimeInterval = PaneTiming.interactionDuration,
                               reducedMotion: Bool = false, sizing: PaneContentSizing = .pinnedDuringMotion) {
    guard time.isFinite, frames.values.allSatisfy({ $0.isFinitePaneRect && $0.width >= 0 && $0.height >= 0 }) else { return }
    let immediate = reducedMotion || !duration.isFinite || duration <= 0
    if frames == targetFrames && !immediate { return }
    starts = sample(at: time)
    let initial = starts.isEmpty
    targetFrames = frames; self.sizing = sizing; startTime = time
    self.duration = immediate ? 0 : duration
    generation &+= 1
    for (id, frame) in frames where starts[id] == nil {
      starts[id] = .init(frame: frame.insetBy(dx: frame.width * 0.015, dy: frame.height * 0.015),
                        contentSize: frame.size, opacity: initial ? 1 : 0)
    }
    isAnimating = !initial && !immediate
    if !isAnimating { starts = frames.mapValues { .init(frame: $0) } }
  }

  public mutating func sample(at time: TimeInterval) -> [String: PanePresentation] {
    guard isAnimating else { return targetFrames.mapValues { .init(frame: $0) } }
    let elapsed = time.isFinite ? max(0, time - startTime) : 0
    let t = min(1, elapsed / duration)
    if t >= 1 {
      isAnimating = false; starts = targetFrames.mapValues { .init(frame: $0) }
      return starts
    }
    let p = CGFloat(1 - pow(1 - t, 3))
    var result: [String: PanePresentation] = [:]
    for (id, from) in starts {
      let target = targetFrames[id] ?? from.frame
      let frame = CGRect(x: mix(from.frame.minX, target.minX, p), y: mix(from.frame.minY, target.minY, p),
                         width: mix(from.frame.width, target.width, p), height: mix(from.frame.height, target.height, p))
      result[id] = .init(frame: frame,
        contentSize: sizing == .pinnedDuringMotion ? from.contentSize : frame.size,
        opacity: mix(from.opacity, targetFrames[id] == nil ? 0 : 1, p))
    }
    return result
  }

  public mutating func settle() {
    isAnimating = false; starts = targetFrames.mapValues { .init(frame: $0) }
  }
  private func mix(_ a: CGFloat, _ b: CGFloat, _ t: CGFloat) -> CGFloat { a + (b - a) * t }
}
