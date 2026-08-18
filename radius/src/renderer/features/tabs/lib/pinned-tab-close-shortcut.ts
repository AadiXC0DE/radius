import {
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

  return tabToActivateAfterClosingTabSlot(
    splitLayout,
    activeTab.tabId,
    tabs.map((tab) => tab.tabId),
  )
}
