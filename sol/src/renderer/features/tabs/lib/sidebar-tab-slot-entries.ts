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
