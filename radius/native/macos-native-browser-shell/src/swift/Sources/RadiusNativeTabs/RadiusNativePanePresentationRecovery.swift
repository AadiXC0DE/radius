import AppKit
import QuartzCore

/// A drag borrows visibility, not the lifetime or geometry of accepted chrome.
/// Restore it before the next layout pass: that pass may intentionally defer
/// repaint until a page/geometry receipt arrives, even after the drag has ended.
@MainActor
final class RadiusNativePaneControlVisibility {
  private struct Entry {
    weak var view: NSView?
    weak var parent: NSView?
  }
  private var hidden: [ObjectIdentifier: Entry] = [:]

  func hide(_ views: [NSView]) {
    for view in views where !view.isHidden {
      let key = ObjectIdentifier(view)
      if hidden[key] == nil { hidden[key] = Entry(view: view, parent: view.superview) }
      view.isHidden = true
    }
  }

  func restore() {
    let entries = hidden.values
    hidden.removeAll()
    for entry in entries {
      guard let view = entry.view, let parent = entry.parent, view.superview === parent else { continue }
      view.isHidden = false
    }
  }
}

/// A bounded rendering wait, never an animation duration or a revision fence.
/// Refreshes and retargets must not extend it and keep input owned indefinitely.
struct RadiusNativePaneHandoffDeadline {
  private(set) var expiresAt: TimeInterval?
  mutating func begin(at time: TimeInterval) {
    if expiresAt == nil { expiresAt = time + 2 }
  }
  func hasExpired(at time: TimeInterval) -> Bool {
    expiresAt.map { time >= $0 } ?? false
  }
  mutating func reset() { expiresAt = nil }
}
