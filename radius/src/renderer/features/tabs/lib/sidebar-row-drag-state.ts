import type { TabSlotEntry } from './sidebar-tab-slot-entries.ts'

type SidebarRowDragStateSlice = {
  draggedLeafTabIds: ReadonlySet<number> | null
  isTabDragInProgress: boolean
  reorderingTabId: number | null
}

/**
 * Whether the whole origin row should collapse for the active reorder drag.
 * Split rows only vanish when EVERY leaf is being dragged; a partial-leaf
 * drag keeps the row (its residual leaves) visible while the dragged
 * segment is hidden via `sidebarRowDraggedLeafTabIds` below.
 */
export function sidebarRowIsReordering(
  entry: Pick<TabSlotEntry, 'kind' | 'leaves' | 'tab'>,
  state: SidebarRowDragStateSlice,
): boolean {
  if (state.reorderingTabId === null || state.reorderingTabId !== entry.tab.tabId) {
    return false
  }
  if (entry.kind !== 'split') return true
  const draggedLeafTabIds = state.draggedLeafTabIds
  if (!draggedLeafTabIds) return true
  return entry.leaves.every((leaf) => draggedLeafTabIds.has(leaf.tabId))
}

/**
 * Dragged leaf ids scoped to this split row, for per-segment hiding during
 * a partial-leaf drag. Null when the row is not involved in the drag.
 */
export function sidebarRowDraggedLeafTabIds(
  entry: Pick<TabSlotEntry, 'kind' | 'leaves'>,
  state: SidebarRowDragStateSlice,
): ReadonlySet<number> | null {
  if (entry.kind !== 'split' || !state.isTabDragInProgress) return null
  const draggedLeafTabIds = state.draggedLeafTabIds
  if (!draggedLeafTabIds) return null
  return entry.leaves.some((leaf) => draggedLeafTabIds.has(leaf.tabId))
    ? draggedLeafTabIds
    : null
}
