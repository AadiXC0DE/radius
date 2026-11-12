import Foundation

/// One transient projection per gesture. Pointer location/direction are not
/// structural input: they move the ghost immediately without rebuilding tabs.
struct RadiusTabDragProjectionCache {
  private struct Key: Equatable {
    let state: RadiusNativeBrowserShellState
    let presentation: RadiusTabDragPresentation
    let source: RadiusTabPresentationItem
    let style: RadiusNativeTabStyle
    let placement: RadiusTabDragPlacement
    let placeholderSide: RadiusTabSourceGroupPlaceholderSide?
    let sourceOrderIndex: Int?
    let tearoutOrderIndex: Int?
  }
  private var key: Key?
  private var value: RadiusTabDragProjectedScene?
  private(set) var buildCount = 0

  mutating func project(state: RadiusNativeBrowserShellState,
                        presentation: RadiusTabDragPresentation,
                        source: RadiusTabPresentationItem,
                        decision: RadiusTabDragPlacementDecision,
                        style: RadiusNativeTabStyle) -> RadiusTabDragProjectedScene {
    let next = Key(state: state, presentation: presentation, source: source, style: style,
      placement: decision.placement, placeholderSide: decision.sourceGroupPlaceholderSide,
      sourceOrderIndex: decision.sourceOrderIndex,
      tearoutOrderIndex: decision.placement == .tearout ? decision.previewState.targetOrderIndex : nil)
    if key == next, let value { return value }
    let result = RadiusTabDragSceneProjector.project(state: state, presentation: presentation,
      source: source, decision: decision, style: style)
    key = next
    value = result
    buildCount += 1
    return result
  }

  mutating func reset() { key = nil; value = nil; buildCount = 0 }
}

/// Whole-group previews have the same gesture lifetime as tab previews. The
/// target row's pointer-space frame is not an input to the scene projector.
struct RadiusGroupDragProjectionCache {
  private struct Key: Equatable {
    let state: RadiusNativeBrowserShellState
    let groupID: String
    let index: Int
    let pinned: Bool
    let sectionIndex: Int
    let style: RadiusNativeTabStyle
  }
  private var key: Key?
  private var value: RadiusGroupDragProjectedScene?
  private(set) var buildCount = 0

  mutating func project(state: RadiusNativeBrowserShellState, groupId: String,
                        drop: RadiusResolvedGroupDrop, style: RadiusNativeTabStyle) -> RadiusGroupDragProjectedScene? {
    let next = Key(state: state, groupID: groupId, index: drop.index,
      pinned: drop.targetPinned, sectionIndex: drop.targetSectionIndex, style: style)
    if key == next { return value }
    value = RadiusGroupDragSceneProjector.project(state: state, groupId: groupId, drop: drop, style: style)
    key = next
    buildCount += 1
    return value
  }

  mutating func reset() { key = nil; value = nil; buildCount = 0 }
}
