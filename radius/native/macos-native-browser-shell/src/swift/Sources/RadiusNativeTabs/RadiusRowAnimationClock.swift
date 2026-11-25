import AppKit
import QuartzCore

/// One display driver per coordinator; elapsed host time, not CoreVideo's
/// current-to-predicted-output lead, is the duration consumed by each animation.
/// A 20 ms output lead on a 100 Hz display is NOT 20 ms elapsed per callback.
@MainActor
final class RadiusRowAnimationClock {
  private struct Entry {
    let generation: UInt64
    var lastTime: CFTimeInterval
    let tick: (CFTimeInterval) -> Void
  }
  private let now: () -> CFTimeInterval
  private let automaticallyDriven: Bool
  private var entries: [ObjectIdentifier: Entry] = [:]
  private var generation: UInt64 = 0
  private var driver: RadiusNativeDisplayDriver?
  /// Runs at the end of every tick, inside its transaction, after all owners
  /// have advanced. Presentation that depends on several rows reads here.
  var afterAdvance: (() -> Void)?

  var activeCount: Int { entries.count }

  init(now: @escaping () -> CFTimeInterval = CACurrentMediaTime, automaticallyDriven: Bool = true) {
    self.now = now; self.automaticallyDriven = automaticallyDriven
  }

  func contains(_ owner: AnyObject) -> Bool { entries[ObjectIdentifier(owner)] != nil }

  @discardableResult
  func start(_ owner: AnyObject, view: NSView, tick: @escaping (CFTimeInterval) -> Void) -> Bool {
    if automaticallyDriven && driver == nil {
      // A closing row may leave its parent before the other rows finish. Bind
      // to the stable content view, not to that transient row's display link.
      guard let content = view.window?.contentView,
        let driver = RadiusNativeDisplayDriver(view: content, callback: { [weak self] in self?.advance() }) else { return false }
      self.driver = driver
    }
    generation &+= 1
    entries[ObjectIdentifier(owner)] = .init(generation: generation, lastTime: now(), tick: tick)
    return true
  }

  func stop(_ owner: AnyObject) {
    entries.removeValue(forKey: ObjectIdentifier(owner))
    if entries.isEmpty { driver?.stop(); driver = nil }
  }

  func advance() {
    let time = now()
    // Completions can remove/restart other animations. Fence this tick's
    // snapshot so an old callback cannot advance a new generation.
    let current = entries
    CATransaction.begin(); CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    for (id, entry) in current {
      guard entries[id]?.generation == entry.generation,
        time.isFinite, time > entry.lastTime else { continue }
      entries[id]?.lastTime = time
      entry.tick(time - entry.lastTime)
    }
    afterAdvance?()
  }
}
