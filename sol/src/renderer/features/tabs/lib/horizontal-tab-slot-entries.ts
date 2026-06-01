import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { TabSlotView } from '@renderer/features/tabs/lib/tab-slots'

export type HorizontalTabSlotEntry = {
  kind: 'single' | 'split'
  leaves: readonly { id: string; tabId: number }[]
  slotId: string
  tab: BrowserTab
}

export function buildHorizontalTabSlotEntries(
  tabs: readonly BrowserTab[],
  tabSlots: readonly TabSlotView[],
): HorizontalTabSlotEntry[] {
  if (tabSlots.length === 0) {
    return tabs.map((tab) => ({
      kind: 'single' as const,
      leaves: [{ id: String(tab.tabId), tabId: tab.tabId }],
      slotId: String(tab.tabId),
      tab,
    }))
  }

  const tabById = new Map(tabs.map((tab) => [tab.tabId, tab]))
  return tabSlots
    .map((slot) => {
      const firstLeaf = slot.leaves[0]
      const tab = firstLeaf ? tabById.get(firstLeaf.tabId) : null
      return tab
        ? {
            kind: slot.split ? 'split' as const : 'single' as const,
            leaves: slot.leaves,
            slotId: slot.slotId,
            tab,
          }
        : null
    })
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
}
