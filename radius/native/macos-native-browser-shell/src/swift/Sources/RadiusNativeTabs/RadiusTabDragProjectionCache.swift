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
