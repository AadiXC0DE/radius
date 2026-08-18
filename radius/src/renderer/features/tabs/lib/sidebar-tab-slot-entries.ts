import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { TabSlotView } from '@renderer/features/tabs/lib/tab-slots'

export type TabSlotEntry = {
  kind: 'single' | 'split'
  slotId: string
  tab: BrowserTab
  leaves: TabSlotView['leaves']
}

function sameLeaves(
  left: TabSlotView['leaves'],
  right: TabSlotView['leaves'],
): boolean {
  return left.length === right.length &&
    left.every((leaf, index) => {
      const other = right[index]
      return leaf.id === other.id && leaf.tabId === other.tabId
    })
}

// Reusing entry objects keeps row-level memoization effective: a row only
// re-renders when its own entry (tab reference or leaves) actually changed.
function maybeReuseSidebarTabSlotEntry(
  previousBySlotId: ReadonlyMap<string, TabSlotEntry>,
  entry: TabSlotEntry,
): TabSlotEntry {
  const previous = previousBySlotId.get(entry.slotId)
  if (
    previous &&
    previous.kind === entry.kind &&
    previous.tab === entry.tab &&
    sameLeaves(previous.leaves, entry.leaves)
  ) {
    return previous
  }
  return entry
}

/**
 * Suffix appended to a slot id when a drag carries only SOME of a split
 * slot's leaves. The dragged leaves project as their own synthetic entry
 * (this id) while the residual leaves keep the original slot id, so the
 * origin row's DOM identity survives the preview.
 */
export const SIDEBAR_PARTIAL_DRAG_SLOT_ID_SUFFIX = '::drag'

function sidebarPartialDragSlotId(slotId: string): string {
  return `${slotId}${SIDEBAR_PARTIAL_DRAG_SLOT_ID_SUFFIX}`
}

function buildLeafSubsetEntry(
  entry: TabSlotEntry,
  leaves: TabSlotEntry['leaves'],
  slotId: string,
  tabById: ReadonlyMap<number, BrowserTab>,
): TabSlotEntry {
  const primaryLeaf = leaves[0]
  return {
    kind: leaves.length > 1 ? 'split' : 'single',
    slotId,
    tab: (primaryLeaf ? tabById.get(primaryLeaf.tabId) : undefined) ?? entry.tab,
    leaves,
  }
}

/**
 * Narrow an entry to the given leaves (for drag ghosts/snapshots of a
 * partial-leaf drag). Returns the entry unchanged when the leaves cover it.
 */
export function narrowSidebarTabSlotEntryToLeaves(
  entry: TabSlotEntry,
  leafTabIds: readonly number[],
  tabById: ReadonlyMap<number, BrowserTab>,
): TabSlotEntry {
  const leafTabIdSet = new Set(leafTabIds)
  const narrowedLeaves = entry.leaves.filter((leaf) => leafTabIdSet.has(leaf.tabId))
  if (narrowedLeaves.length === 0 || narrowedLeaves.length === entry.leaves.length) {
    return entry
  }
  return buildLeafSubsetEntry(entry, narrowedLeaves, sidebarPartialDragSlotId(entry.slotId), tabById)
}

/**
 * Split any entry that contains SOME (but not all) of the dragged tab ids
 * into a residual entry (remaining leaves, original slot id) plus a synthetic
 * dragged entry (dragged leaves only). Downstream drag projections move
 * entries whole, so without this a partial-leaf drag out of a split row
 * would relocate the entire split. Returns the input array when no entry
 * needs splitting.
 */
export function splitSidebarTabSlotEntriesForPartialDrag(
  entries: readonly TabSlotEntry[],
  draggedTabIds: readonly number[] | null | undefined,
  tabById: ReadonlyMap<number, BrowserTab>,
): readonly TabSlotEntry[] {
  if (!draggedTabIds || draggedTabIds.length === 0) return entries
  const draggedTabIdSet = new Set(draggedTabIds)
  const needsSplit = entries.some((entry) => {
    const draggedLeafCount = entry.leaves.filter((leaf) => draggedTabIdSet.has(leaf.tabId)).length
    return draggedLeafCount > 0 && draggedLeafCount < entry.leaves.length
  })
  if (!needsSplit) return entries

  const nextEntries: TabSlotEntry[] = []
  for (const entry of entries) {
    const draggedLeaves = entry.leaves.filter((leaf) => draggedTabIdSet.has(leaf.tabId))
    if (draggedLeaves.length === 0 || draggedLeaves.length === entry.leaves.length) {
      nextEntries.push(entry)
      continue
    }
    const residualLeaves = entry.leaves.filter((leaf) => !draggedTabIdSet.has(leaf.tabId))
    const residualEntry = buildLeafSubsetEntry(entry, residualLeaves, entry.slotId, tabById)
    const draggedEntry = buildLeafSubsetEntry(
      entry,
      draggedLeaves,
      sidebarPartialDragSlotId(entry.slotId),
      tabById,
    )
    // Keep the flat leaf order stable: a dragged first leaf stays in front
    // of the residual so leaf-count order indexes are unchanged by the split.
    if (entry.leaves[0] && draggedTabIdSet.has(entry.leaves[0].tabId)) {
      nextEntries.push(draggedEntry, residualEntry)
    } else {
      nextEntries.push(residualEntry, draggedEntry)
    }
  }
  return nextEntries
}

export function buildSidebarTabSlotEntries(
  tabs: readonly BrowserTab[],
  tabSlots: readonly TabSlotView[],
  tabById: ReadonlyMap<number, BrowserTab>,
  previousEntries: readonly TabSlotEntry[] = [],
): TabSlotEntry[] {
  const previousBySlotId = new Map(previousEntries.map((entry) => [entry.slotId, entry]))
  if (tabSlots.length === 0) {
    return tabs.map((tab) =>
      maybeReuseSidebarTabSlotEntry(previousBySlotId, {
        kind: 'single' as const,
        slotId: String(tab.tabId),
        tab,
        leaves: [{ kind: 'leaf' as const, id: String(tab.tabId), tabId: tab.tabId }],
      }),
    )
  }

  const entries: TabSlotEntry[] = []
  for (const slot of tabSlots) {
    const firstLeaf = slot.leaves[0]
    const tab = firstLeaf ? tabById.get(firstLeaf.tabId) ?? null : null
    if (!tab) continue
    entries.push(maybeReuseSidebarTabSlotEntry(previousBySlotId, {
      kind: slot.split ? 'split' : 'single',
      slotId: slot.slotId,
      tab,
      leaves: slot.leaves,
    }))
  }
  return entries
}
