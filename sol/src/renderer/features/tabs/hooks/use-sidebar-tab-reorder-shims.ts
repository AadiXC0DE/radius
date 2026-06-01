import { useCallback } from 'react'

import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type {
  TabGroup,
  TabGroupMembershipTarget,
} from '@renderer/features/tabs/groups/tab-groups'

interface UseSidebarTabReorderShimsArgs {
  tabs: readonly BrowserTab[]
  tabGroups: readonly TabGroup[]
  moveTabToSidebarSlot: (
    tabIds: readonly number[],
    targetOrderIndex: number,
    targetGroup: TabGroupMembershipTarget,
  ) => void
  reorderTabBlock: (tabIds: readonly number[], newIndex: number) => void
}

export interface SidebarTabReorderShims {
  /** Number of standalone pinned tabs not in `tabIds`. */
  standalonePinnedTabCountExcluding: (tabIds?: ReadonlySet<number>) => number
  /** Number of pinned tiles (standalone + grouped) not in `tabIds`. */
  sidebarPinnedAreaTabCountExcluding: (tabIds?: ReadonlySet<number>) => number
  /**
   * Insert at the given **unpinned-frame** index. The shim adjusts
   * the index by the count of pinned tabs in front of the unpinned
   * frame so the underlying `moveTabToSidebarSlot` (which expects an
   * absolute `tabSlots` index) lands the block in the right place.
   */
  moveTabToUnpinnedSidebarSlot: (
    tabIds: readonly number[],
    newIndex: number,
    targetGroup: TabGroupMembershipTarget,
  ) => void
  /** Reorder a block within the unpinned frame. */
  reorderUnpinnedTabBlock: (tabIds: readonly number[], newIndex: number) => void
  /** Reorder a block within the pinned-groups frame. */
  reorderPinnedGroupTabBlock: (tabIds: readonly number[], newIndex: number) => void
}

/**
 * Translate "unpinned-frame index" or "pinned-groups-frame index"
 * into the global `tabSlots` index that `useTabs` expects.
 *
 * The sidebar paints three vertically-stacked sections (pinned
 * standalone tiles → pinned groups → unpinned rows), but the
 * underlying tab store knows nothing about that decomposition: it
 * just owns one ordered list. These shims live here (instead of
 * inline in the sidebar component) so a) the math is in one place,
 * b) the sidebar reads as composition, and c) future sections can
 * reuse the offset helpers without reimplementing the pinned/group
 * counts.
 */
export function useSidebarTabReorderShims({
  tabs,
  tabGroups,
  moveTabToSidebarSlot,
  reorderTabBlock,
}: UseSidebarTabReorderShimsArgs): SidebarTabReorderShims {
  const standalonePinnedTabCountExcluding = useCallback(
    (tabIds: ReadonlySet<number> = new Set()) =>
      tabs.filter((tab) => tab.pinned && !tabIds.has(tab.tabId)).length,
    [tabs],
  )

  const sidebarPinnedAreaTabCountExcluding = useCallback(
    (tabIds: ReadonlySet<number> = new Set()) => {
      const pinnedGroupTabIds = new Set<number>()
      for (const group of tabGroups) {
        if (!group.pinned) continue
        for (const tabId of group.tabIds) {
          pinnedGroupTabIds.add(tabId)
        }
      }

      let count = 0
      for (const tab of tabs) {
        if (tabIds.has(tab.tabId)) continue
        if (tab.pinned || pinnedGroupTabIds.has(tab.tabId)) count += 1
      }
      return count
    },
    [tabGroups, tabs],
  )

  const moveTabToUnpinnedSidebarSlot = useCallback(
    (
      tabIds: readonly number[],
      newIndex: number,
      targetGroup: TabGroupMembershipTarget,
    ) => {
      const draggedTabIds = new Set(tabIds)
      const targetPinnedGroup = targetGroup
        ? tabGroups.some((group) => group.id === targetGroup.groupId && group.pinned)
        : false
      const offset = targetPinnedGroup
        ? standalonePinnedTabCountExcluding(draggedTabIds)
        : sidebarPinnedAreaTabCountExcluding(draggedTabIds)
      moveTabToSidebarSlot(tabIds, offset + newIndex, targetGroup)
    },
    [
      moveTabToSidebarSlot,
      sidebarPinnedAreaTabCountExcluding,
      standalonePinnedTabCountExcluding,
      tabGroups,
    ],
  )

  const reorderUnpinnedTabBlock = useCallback(
    (tabIds: readonly number[], newIndex: number) => {
      reorderTabBlock(tabIds, sidebarPinnedAreaTabCountExcluding(new Set(tabIds)) + newIndex)
    },
    [reorderTabBlock, sidebarPinnedAreaTabCountExcluding],
  )

  const reorderPinnedGroupTabBlock = useCallback(
    (tabIds: readonly number[], newIndex: number) => {
      reorderTabBlock(tabIds, standalonePinnedTabCountExcluding(new Set(tabIds)) + newIndex)
    },
    [reorderTabBlock, standalonePinnedTabCountExcluding],
  )

  return {
    standalonePinnedTabCountExcluding,
    sidebarPinnedAreaTabCountExcluding,
    moveTabToUnpinnedSidebarSlot,
    reorderUnpinnedTabBlock,
    reorderPinnedGroupTabBlock,
  }
}
