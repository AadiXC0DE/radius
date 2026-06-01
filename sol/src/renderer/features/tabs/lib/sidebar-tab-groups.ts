import type { TabGroup } from '../groups/tab-groups'
import { findActiveTabSlotLeaf } from './tab-slot-active-state'

type SidebarTabGroupLookupTab = {
  tabId: number
}

type SidebarCloseLeaf = {
  id: string
  tabId: number
}

export function buildSidebarTabGroupIdByTabId(
  tabs: readonly SidebarTabGroupLookupTab[],
  tabGroups: readonly TabGroup[],
): Map<number, string | null> {
  const result = new Map<number, string | null>()
  for (const tab of tabs) {
    result.set(tab.tabId, null)
  }
  for (const group of tabGroups) {
    for (const tabId of group.tabIds) {
      result.set(tabId, group.id)
    }
  }
  return result
}

export function resolveSidebarCloseTabId(
  leaves: readonly SidebarCloseLeaf[],
  activeCellId: string | null,
  activeTabId: number | null,
  fallbackTabId: number,
): number {
  return (
    findActiveTabSlotLeaf(leaves, { activeCellId, activeTabId }) ??
    leaves[0]
  )?.tabId ?? fallbackTabId
}
