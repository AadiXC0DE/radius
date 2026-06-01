import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { TabSlotView } from '@renderer/features/tabs/lib/tab-slots'

export type TabSlotEntry = {
  kind: 'single' | 'split'
  slotId: string
  tab: BrowserTab
  leaves: TabSlotView['leaves']
}

export function buildSidebarTabSlotEntries(
  tabs: readonly BrowserTab[],
  tabSlots: readonly TabSlotView[],
  tabById: ReadonlyMap<number, BrowserTab>,
): TabSlotEntry[] {
  if (tabSlots.length === 0) {
    return tabs.map((tab) => ({
      kind: 'single' as const,
      slotId: String(tab.tabId),
      tab,
      leaves: [{ kind: 'leaf' as const, id: String(tab.tabId), tabId: tab.tabId }],
    }))
  }

  const entries: TabSlotEntry[] = []
  for (const slot of tabSlots) {
    const firstLeaf = slot.leaves[0]
    const tab = firstLeaf ? tabById.get(firstLeaf.tabId) ?? null : null
    if (!tab) continue
    entries.push({
      kind: slot.split ? 'split' : 'single',
      slotId: slot.slotId,
      tab,
      leaves: slot.leaves,
    })
  }
  return entries
}
