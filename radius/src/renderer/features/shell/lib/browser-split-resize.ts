import type { SplitAxis, TabSlotNode } from '@renderer/features/tabs/lib/tab-slots'

interface ResolveSplitResizeOptions {
  startSizes: readonly number[]
  beforeIndex: number
  deltaPx: number
  flexSpacePx: number
  minPaneFraction: number
}

interface ResolvedSplitResize {
  sizes: number[]
  appliedDeltaPx: number
}

export type SplitResizeFocusedSide = 'before' | 'after' | 'none'

interface ResolveSplitResizeFocusedSideOptions {
  axis: SplitAxis
  beforeNode: TabSlotNode
  afterNode: TabSlotNode
  focusedCellId: string | null
}

type SplitResizeBoundaryEdge = 'leading' | 'trailing'

function hasFocusedLeafOnBoundary(
  node: TabSlotNode,
  focusedCellId: string,
  axis: SplitAxis,
  edge: SplitResizeBoundaryEdge,
): boolean {
  if (node.kind === 'leaf') return node.id === focusedCellId
  if (node.children.length === 0) return false

  if (node.axis !== axis) {
    return node.children.some((child) => (
      hasFocusedLeafOnBoundary(child, focusedCellId, axis, edge)
    ))
  }

  const boundaryChild = edge === 'leading'
    ? node.children[0]
    : node.children[node.children.length - 1]
  return hasFocusedLeafOnBoundary(boundaryChild, focusedCellId, axis, edge)
}

/**
 * Identify whether the focused leaf actually touches this divider. A focused
 * leaf elsewhere inside a nested sibling must not bias an unrelated handle.
 */
export function resolveSplitResizeFocusedSide({
  axis,
  beforeNode,
  afterNode,
  focusedCellId,
}: ResolveSplitResizeFocusedSideOptions): SplitResizeFocusedSide {
  if (!focusedCellId) return 'none'
  if (hasFocusedLeafOnBoundary(beforeNode, focusedCellId, axis, 'trailing')) return 'before'
  if (hasFocusedLeafOnBoundary(afterNode, focusedCellId, axis, 'leading')) return 'after'
  return 'none'
}

/**
 * Convert a pointer delta into the split's arbitrary flex-weight space.
 * Persisted layouts are not guaranteed to be normalized, so pixel movement
 * must be scaled by the total weight before updating the adjacent pair.
 */
export function resolveSplitResize({
  startSizes,
  beforeIndex,
  deltaPx,
  flexSpacePx,
  minPaneFraction,
}: ResolveSplitResizeOptions): ResolvedSplitResize | null {
  if (beforeIndex < 0 || beforeIndex + 1 >= startSizes.length || flexSpacePx <= 0) {
    return null
  }
  if (startSizes.some((size) => !Number.isFinite(size) || size < 0)) return null

  const totalWeight = startSizes.reduce((sum, size) => sum + size, 0)
  if (totalWeight <= 0) return null

  const startBefore = startSizes[beforeIndex]
  const startAfter = startSizes[beforeIndex + 1]
  const pairTotal = startBefore + startAfter
  const minimumWeight = Math.min(minPaneFraction * totalWeight, pairTotal / 2)
  const requestedBefore = startBefore + (deltaPx / flexSpacePx) * totalWeight
  const before = Math.min(
    pairTotal - minimumWeight,
    Math.max(minimumWeight, requestedBefore),
  )
  const after = pairTotal - before
  const sizes = startSizes.slice()
  sizes[beforeIndex] = before
  sizes[beforeIndex + 1] = after

  return {
    sizes,
    appliedDeltaPx: ((before - startBefore) / totalWeight) * flexSpacePx,
  }
}
