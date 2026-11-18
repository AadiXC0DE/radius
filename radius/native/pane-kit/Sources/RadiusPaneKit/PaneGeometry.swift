import Foundation
import CoreGraphics

public struct PaneDivider: Equatable, Sendable {
  public let splitID: String
  public let beforeIndex: Int
  public let axis: PaneAxis
  public let frame: CGRect
  public let container: CGRect
  public let weights: [Double]
  public let availableLength: CGFloat
  public let minimumLengths: [CGFloat]
}

public struct PaneGeometry: Equatable, Sendable {
  public let frames: [String: CGRect]
  public let order: [String]
  public let dividers: [PaneDivider]
  public init(frames: [String: CGRect], order: [String], dividers: [PaneDivider] = []) {
    self.frames = frames; self.order = order; self.dividers = dividers
  }

  /// Coordinates are top-left / flipped, in points. Minimum size applies recursively.
  public static func resolve(_ snapshot: PaneSnapshot, in bounds: CGRect, gap: CGFloat = 8,
                             minimumSize: CGSize = CGSize(width: 80, height: 60)) throws -> Self {
    guard bounds.isFinitePaneRect, bounds.width >= 0, bounds.height >= 0,
      gap.isFinite, gap >= 0, minimumSize.width.isFinite, minimumSize.height.isFinite,
      minimumSize.width >= 0, minimumSize.height >= 0 else { throw PaneLayoutError.invalidGeometry }
    var frames: [String: CGRect] = [:], order: [String] = [], dividers: [PaneDivider] = []
    var minimums: [String: CGSize] = [:]
    func measure(_ node: PaneNode) -> CGSize {
      let result: CGSize
      switch node {
      case .pane: result = minimumSize
      case .split(_, let axis, let children, _):
        let sizes = children.map(measure), gaps = gap * CGFloat(children.count - 1)
        result = axis == .horizontal
          ? CGSize(width: sizes.reduce(gaps) { $0 + $1.width }, height: sizes.map(\.height).max() ?? 0)
          : CGSize(width: sizes.map(\.width).max() ?? 0, height: sizes.reduce(gaps) { $0 + $1.height })
      }
      minimums[node.id] = result; return result
    }
    let minimum = measure(snapshot.root)
    guard bounds.width >= minimum.width, bounds.height >= minimum.height else { throw PaneLayoutError.insufficientSpace }
    func place(_ node: PaneNode, _ rect: CGRect) {
      switch node {
      case .pane(let id): frames[id] = rect; order.append(id)
      case .split(let id, let axis, let children, let weights):
        let length = (axis == .horizontal ? rect.width : rect.height) - gap * CGFloat(children.count - 1)
        let mins = children.map { axis == .horizontal ? minimums[$0.id]!.width : minimums[$0.id]!.height }
        var lengths = Array(repeating: CGFloat(0), count: children.count)
        var free = Set(children.indices), remaining = length
        // Water-fill constrained children, keeping the ratios of unconstrained siblings.
        while !free.isEmpty {
          let total = free.sorted().reduce(0) { $0 + weights[$1] }
          let clamped = free.sorted().filter { remaining * CGFloat(weights[$0] / total) < mins[$0] }
          if clamped.isEmpty {
            for i in free { lengths[i] = remaining * CGFloat(weights[i] / total) }
            break
          }
          for i in clamped { lengths[i] = mins[i]; remaining -= mins[i]; free.remove(i) }
        }
        var cursor = axis == .horizontal ? rect.minX : rect.minY
        for i in children.indices {
          let end = axis == .horizontal ? rect.maxX : rect.maxY
          let childLength = i == children.count - 1 ? max(0, end - cursor) : lengths[i]
          let childRect = axis == .horizontal
            ? CGRect(x: cursor, y: rect.minY, width: childLength, height: rect.height)
            : CGRect(x: rect.minX, y: cursor, width: rect.width, height: childLength)
          place(children[i], childRect); cursor += childLength
          if i < children.count - 1 {
            let frame = axis == .horizontal
              ? CGRect(x: cursor, y: rect.minY, width: gap, height: rect.height)
              : CGRect(x: rect.minX, y: cursor, width: rect.width, height: gap)
            dividers.append(.init(splitID: id, beforeIndex: i, axis: axis, frame: frame,
                                  container: rect, weights: lengths.map(Double.init), availableLength: length,
                                  minimumLengths: mins))
            cursor += gap
          }
        }
      }
    }
    place(snapshot.root, bounds)
    return .init(frames: frames, order: order, dividers: dividers)
  }
}

public enum PaneDividerResize {
  public struct Result: Equatable, Sendable {
    public let weights: [Double]
    public let appliedDelta: CGFloat
  }
  /// PaneKit's water-filled geometry uses recursive point minima, not Radius's
  /// separate fractional policy. Preserve the displayed siblings as weights.
  public static func resolve(divider: PaneDivider, delta: CGFloat) -> Result? {
    let i = divider.beforeIndex, sizes = divider.weights, mins = divider.minimumLengths
    guard i >= 0, i + 1 < sizes.count, mins.count == sizes.count,
      delta.isFinite, sizes.allSatisfy({ $0.isFinite && $0 >= 0 }),
      mins.allSatisfy({ $0.isFinite && $0 >= 0 }) else { return nil }
    let pair = sizes[i] + sizes[i + 1], lower = Double(mins[i]), upper = pair - Double(mins[i + 1])
    guard pair.isFinite, upper + 1e-9 >= lower else { return nil }
    let before = min(max(lower, upper), max(lower, sizes[i] + Double(delta)))
    var result = sizes
    result[i] = before; result[i + 1] = pair - before
    return .init(weights: result, appliedDelta: CGFloat(before - sizes[i]))
  }
  public static func resolve(weights: [Double], beforeIndex: Int, delta: CGFloat,
                             availableLength: CGFloat, minimumFraction: Double = 0.12) -> Result? {
    guard beforeIndex >= 0, beforeIndex < weights.count - 1,
      delta.isFinite, availableLength.isFinite, availableLength > 0,
      minimumFraction.isFinite, minimumFraction >= 0,
      weights.allSatisfy({ $0.isFinite && $0 >= 0 }) else { return nil }
    let total = weights.reduce(0, +)
    guard total.isFinite, total > 0 else { return nil }
    let a = weights[beforeIndex], pair = a + weights[beforeIndex + 1]
    let minimum = min(minimumFraction * total, pair / 2)
    let requested = a + Double(delta / availableLength) * total
    let before = min(pair - minimum, max(minimum, requested))
    var result = weights
    result[beforeIndex] = before; result[beforeIndex + 1] = pair - before
    return .init(weights: result, appliedDelta: CGFloat((before - a) / total) * availableLength)
  }
}

extension CGRect {
  var isFinitePaneRect: Bool { origin.x.isFinite && origin.y.isFinite && width.isFinite && height.isFinite }
}
