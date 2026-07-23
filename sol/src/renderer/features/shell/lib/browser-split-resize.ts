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
