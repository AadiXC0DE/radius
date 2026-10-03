import AppKit
import CoreGraphics
import Foundation

/// A small direct-manipulation recognizer used by every native Radius tab
/// surface. AppKit still owns event delivery; this type owns the deterministic
/// pressed -> dragging -> ended/cancelled state transition so row and split
/// implementations cannot drift apart.
public struct RadiusPointerDragGesture: Equatable, Sendable {
  public enum ActivationAxis: Equatable, Sendable {
    case twoDimensional
    case vertical
  }

  public enum Phase: Equatable, Sendable {
    case idle
    case pressed
    case dragging
    case ended
    case cancelled
  }

  public enum Update: Equatable, Sendable {
    case none
    case began(origin: CGPoint, location: CGPoint)
    case changed(location: CGPoint)
  }

  public enum Completion: Equatable, Sendable {
    case click(location: CGPoint)
    case drag(origin: CGPoint, location: CGPoint)
    case cancelled
  }

  public private(set) var phase: Phase = .idle
  public private(set) var origin: CGPoint?
  public private(set) var location: CGPoint?
  public let activationDistance: CGFloat
  public let activationAxis: ActivationAxis

  public init(
    activationDistance: CGFloat,
    activationAxis: ActivationAxis = .twoDimensional
  ) {
    self.activationDistance = max(0, activationDistance)
    self.activationAxis = activationAxis
  }

  public mutating func begin(at point: CGPoint) {
    phase = .pressed
    origin = point
    location = point
  }

  public mutating func update(to point: CGPoint) -> Update {
    guard let origin, phase == .pressed || phase == .dragging else { return .none }
    location = point
    if phase == .pressed {
      let distance = activationAxis == .vertical
        ? abs(point.y - origin.y)
        : hypot(point.x - origin.x, point.y - origin.y)
      guard distance >= activationDistance else {
        return .none
      }
      phase = .dragging
      return .began(origin: origin, location: point)
    }
    return .changed(location: point)
  }

  public mutating func end(at point: CGPoint) -> Completion {
    guard phase != .cancelled else { return .cancelled }
    guard let origin else { return .cancelled }
    location = point
    let completion: Completion = phase == .dragging
      ? .drag(origin: origin, location: point)
      : .click(location: point)
    phase = .ended
    return completion
  }

  public mutating func cancel() {
    phase = .cancelled
  }

  public mutating func reset() {
    phase = .idle
    origin = nil
    location = nil
  }
}

/// AppKit treats transparent custom views inside a movable window background
/// as titlebar drag regions unless they explicitly opt out. Radius's HTML
/// sidebar does the same with `-webkit-app-region: no-drag` on tabs. Every
/// native pointer target inherits this class so the first click and the full
/// drag sequence reach the tab rather than moving the window.
@MainActor
class RadiusNativeInteractiveView: NSView {
  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    // The shell assigns sibling z-order before attaching controls. Without an
    // explicit layer, `layer?.zPosition = ...` silently does nothing and the
    // browser-card paint surface covers navigation, chat and resize controls.
    wantsLayer = true
  }

  required init?(coder: NSCoder) {
    super.init(coder: coder)
    wantsLayer = true
  }

  override func setFrameSize(_ newSize: NSSize) {
    let changed = frame.size != newSize
    super.setFrameSize(newSize)
    if changed { needsLayout = true }
  }

  override var mouseDownCanMoveWindow: Bool { false }

  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

  override func shouldDelayWindowOrdering(for event: NSEvent) -> Bool { true }
}
