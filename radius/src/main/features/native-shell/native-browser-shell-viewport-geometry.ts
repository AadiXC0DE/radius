import type {
  NativeBrowserShellGeometry,
  NativeBrowserShellRect,
  NativeBrowserShellState,
} from '@shared/native-shell/contracts'

function copyRect(rect: NativeBrowserShellRect): NativeBrowserShellRect {
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
}

/** Distinguish a coherent off-screen target from a temporarily unknown layout. */
export function resolveNativeBrowserShellPreviewVisibility(
  state: NativeBrowserShellState,
  geometry: NativeBrowserShellGeometry | null,
  targetWebContentsId: number,
): boolean | null {
  if (!geometry || geometry.shellId !== state.shellId
    || geometry.nativeLayoutRevision !== state.nativeLayoutRevision
    || !geometry.viewportVisibilityAuthoritative
    || (state.singlePaneLayout.enabled && geometry.layoutRevision !== state.singlePaneLayout.layoutRevision)) return null
  if (!geometry.visibleViewportTargetWebContentsIds.includes(targetWebContentsId)) return false
  // Positive membership without matching viewport geometry is still unknown.
  return resolveNativeBrowserShellViewportRect(state, geometry, targetWebContentsId, { includeUnfocused: true }) ? true : null
}

function flattenLeaves(
  node: NativeBrowserShellState['splitLayout']['slots'][number]['root'],
): Array<{ cellId: string; tabId: number }> {
  return node.kind === 'leaf'
    ? [{ cellId: node.id, tabId: node.tabId }]
    : node.children.flatMap(flattenLeaves)
}

function activeLeaves(state: NativeBrowserShellState): Array<{
  cellId: string
  tabId: number
}> {
  const activeSlot = (
    state.splitLayout.activeSlotId
      ? state.splitLayout.slots.find((slot) => slot.id === state.splitLayout.activeSlotId) ?? null
      : null
  ) ?? state.splitLayout.slots.find((slot) => (
    state.activeTabId !== null
    && flattenLeaves(slot.root).some((leaf) => leaf.tabId === state.activeTabId)
  )) ?? null
  return activeSlot ? flattenLeaves(activeSlot.root) : []
}

function focusedLeaf(state: NativeBrowserShellState): {
  cellId: string
  tabId: number
} | null {
  const leaves = activeLeaves(state)
  const leaf = state.splitLayout.focusedCellId
    ? leaves.find((candidate) => candidate.cellId === state.splitLayout.focusedCellId) ?? null
    : leaves.find((candidate) => candidate.tabId === state.activeTabId) ?? null
  return leaf?.tabId === state.activeTabId ? leaf : null
}

/**
 * Resolves the visible AppKit-authored viewport for a target WebContents.
 * A null result is intentional: callers must not fall back to hidden renderer
 * DOM once the native shell has claimed viewport ownership.
 */
export function resolveNativeBrowserShellViewportRect(
  state: NativeBrowserShellState,
  geometry: NativeBrowserShellGeometry | null,
  targetWebContentsId: number,
  options: { includeUnfocused?: boolean } = {},
): NativeBrowserShellRect | null {
  if (
    !geometry
    || !Number.isSafeInteger(targetWebContentsId)
    || targetWebContentsId <= 0
    || geometry.shellId !== state.shellId
    || geometry.nativeLayoutRevision !== state.nativeLayoutRevision
    || !geometry.viewportVisibilityAuthoritative
    || !geometry.managedViewportTargetWebContentsIds.includes(targetWebContentsId)
    || !geometry.visibleViewportTargetWebContentsIds.includes(targetWebContentsId)
  ) return null

  if (state.contentFullscreenWebContentsId !== null) {
    return state.contentFullscreenWebContentsId === targetWebContentsId
      && geometry.enabled
      && geometry.targetWebContentsId === targetWebContentsId
      && geometry.viewportRect
      ? copyRect(geometry.viewportRect)
      : null
  }

  if (state.browserContentHidden) return null

  if (state.singlePaneLayout.enabled) {
    return state.singlePaneLayout.targetWebContentsId === targetWebContentsId
      && geometry.enabled
      && geometry.layoutRevision === state.singlePaneLayout.layoutRevision
      && geometry.targetWebContentsId === targetWebContentsId
      && geometry.viewportRect
      ? copyRect(geometry.viewportRect)
      : null
  }

  if (geometry.enabled || geometry.viewportRect !== null) return null
  const leaf = options.includeUnfocused
    ? activeLeaves(state).find((candidate) => candidate.tabId === targetWebContentsId)
    : focusedLeaf(state)
  if (!leaf || leaf.tabId !== targetWebContentsId) return null
  const viewport = geometry.splitViewports.find((candidate) => (
    candidate.cellId === leaf.cellId
    && candidate.tabId === leaf.tabId
    && candidate.targetWebContentsId === targetWebContentsId
  ))
  return viewport ? copyRect(viewport.viewportRect) : null
}
