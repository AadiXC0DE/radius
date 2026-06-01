import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { TabSlotView } from '@renderer/features/tabs/lib/tab-slots'

export type HorizontalTabSlotEntry = {
  kind: 'single' | 'split'
  leaves: readonly { id: string; tabId: number }[]
  slotId: string
  tab: BrowserTab
}

function sameLeaves(
  left: readonly { id: string; tabId: number }[],
  right: readonly { id: string; tabId: number }[],
): boolean {
  return left.length === right.length &&
    left.every((leaf, index) => {
      const other = right[index]
      return leaf.id === other.id && leaf.tabId === other.tabId
    })
}

function maybeReuseHorizontalTabSlotEntry(
  previousBySlotId: ReadonlyMap<string, HorizontalTabSlotEntry>,
  entry: HorizontalTabSlotEntry,
): HorizontalTabSlotEntry {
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

export function buildHorizontalTabSlotEntries(
  tabs: readonly BrowserTab[],
  tabSlots: readonly TabSlotView[],
  previousEntries: readonly HorizontalTabSlotEntry[] = [],
): HorizontalTabSlotEntry[] {
  const previousBySlotId = new Map(previousEntries.map((entry) => [entry.slotId, entry]))
  if (tabSlots.length === 0) {
    return tabs.map((tab) =>
      maybeReuseHorizontalTabSlotEntry(previousBySlotId, {
        kind: 'single' as const,
        leaves: [{ id: String(tab.tabId), tabId: tab.tabId }],
        slotId: String(tab.tabId),
        tab,
      }),
    )
  }

  const tabById = new Map(tabs.map((tab) => [tab.tabId, tab]))
  return tabSlots
    .map((slot) => {
      const firstLeaf = slot.leaves[0]
      const tab = firstLeaf ? tabById.get(firstLeaf.tabId) : null
      return tab
        ? maybeReuseHorizontalTabSlotEntry(previousBySlotId, {
            kind: slot.split ? 'split' as const : 'single' as const,
            leaves: slot.leaves,
            slotId: slot.slotId,
            tab,
          })
        : null
    })
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
}
