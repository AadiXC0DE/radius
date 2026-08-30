import {
  findSlotContainingTab,
  flattenLeaves,
  tabToActivateAfterClosingTabSlot,
  type TabSlotsState,
} from './tab-slots'

export type PinnedTabCloseShortcutTab = {
  readonly tabId: number
  readonly pinned: boolean
}

export function resolvePinnedTabCloseShortcutTarget(
  activeTab: PinnedTabCloseShortcutTab | null | undefined,
  tabs: readonly PinnedTabCloseShortcutTab[],
  splitLayout: TabSlotsState,
): number | null | undefined {
  if (!activeTab?.pinned) return undefined
  const activeSlot = findSlotContainingTab(splitLayout, activeTab.tabId)
  if (activeSlot && flattenLeaves(activeSlot.root).length > 1) return undefined

  return tabToActivateAfterClosingTabSlot(
    splitLayout,
    activeTab.tabId,
    tabs.map((tab) => tab.tabId),
  )
}
