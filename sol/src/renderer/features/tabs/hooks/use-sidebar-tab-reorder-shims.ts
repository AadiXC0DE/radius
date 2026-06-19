import { useCallback } from 'react'

import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type {
  TabGroup,
  TabGroupMembershipTarget,
} from '@renderer/features/tabs/groups/tab-groups'
import {
  logSidebarDragDebug,
  logSidebarDragDebugAlways,
} from '@renderer/features/tabs/lib/sidebar-drag-debug-log'
import {
  resolveSidebarFrameGlobalInsertionIndex,
} from '@renderer/features/tabs/lib/sidebar-frame-index'

interface UseSidebarTabReorderShimsArgs {
  tabs: readonly BrowserTab[]
  tabGroups: readonly TabGroup[]
  moveTabToSidebarSlot: (
    tabIds: readonly number[],
    targetOrderIndex: number,
    targetGroup: TabGroupMembershipTarget,
  ) => void
  reorderTabBlock: (tabIds: readonly number[], newIndex: number) => void
  reorderTabGroup: (groupId: string, newIndex: number) => void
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
  /** Reorder a full group within the unpinned frame. */
  reorderUnpinnedTabGroup: (groupId: string, tabIds: readonly number[], newIndex: number) => void
  /** Reorder a block within the pinned-groups frame. */
  reorderPinnedGroupTabBlock: (tabIds: readonly number[], newIndex: number) => void
  /** Reorder a full group within the pinned-groups frame. */
  reorderPinnedTabGroup: (groupId: string, newGroupIndex: number) => void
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
  reorderTabGroup,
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
      const pinnedGroupTabIds = new Set<number>()
      for (const group of tabGroups) {
        if (!group.pinned) continue
        for (const tabId of group.tabIds) {
          pinnedGroupTabIds.add(tabId)
        }
      }
      const liveTabIdsWithoutDragged = tabs
        .map((tab) => tab.tabId)
        .filter((tabId) => !draggedTabIds.has(tabId))
      const frameTabIds = targetPinnedGroup
        ? tabs
            .filter((tab) => !draggedTabIds.has(tab.tabId) && pinnedGroupTabIds.has(tab.tabId))
            .map((tab) => tab.tabId)
        : tabs
            .filter((tab) =>
              !draggedTabIds.has(tab.tabId) &&
              !tab.pinned &&
              !pinnedGroupTabIds.has(tab.tabId),
            )
            .map((tab) => tab.tabId)
      const absoluteIndex = resolveSidebarFrameGlobalInsertionIndex({
        frameTabIds,
        liveTabIds: liveTabIdsWithoutDragged,
        newIndex,
      })
      logSidebarDragDebug('commit-shim:move-to-unpinned-sidebar-slot', {
        absoluteIndex,
        draggedTabIds: [...draggedTabIds],
        frameTabIds,
        legacyOffset: targetPinnedGroup
          ? standalonePinnedTabCountExcluding(draggedTabIds)
          : sidebarPinnedAreaTabCountExcluding(draggedTabIds),
        liveTabIdsWithoutDragged,
        pinnedGroupTabIds: [...pinnedGroupTabIds],
        pinnedGroups: tabGroups
          .filter((group) => group.pinned)
          .map((group) => ({
            id: group.id,
            managed: group.managed ?? false,
            tabIds: group.tabIds,
          })),
        pinnedTabsFromTabs: tabs
          .filter((tab) => tab.pinned)
          .map((tab) => tab.tabId),
        requestedUnpinnedIndex: newIndex,
        tabOrder: tabs.map((tab) => ({
          pinned: tab.pinned,
          tabId: tab.tabId,
        })),
        targetGroup,
        targetPinnedGroup,
      })
      moveTabToSidebarSlot(tabIds, absoluteIndex, targetGroup)
    },
    [
      moveTabToSidebarSlot,
      sidebarPinnedAreaTabCountExcluding,
      standalonePinnedTabCountExcluding,
      tabGroups,
      tabs,
    ],
  )

  const reorderUnpinnedTabBlock = useCallback(
    (tabIds: readonly number[], newIndex: number) => {
      const draggedTabIds = new Set(tabIds)
      const pinnedAreaOffset = sidebarPinnedAreaTabCountExcluding(draggedTabIds)
      const absoluteIndex = pinnedAreaOffset + newIndex
      logSidebarDragDebug('commit-shim:reorder-unpinned-tab-block', {
        absoluteIndex,
        draggedTabIds: [...draggedTabIds],
        pinnedAreaOffset,
        requestedUnpinnedIndex: newIndex,
        tabOrder: tabs.map((tab) => ({
          pinned: tab.pinned,
          tabId: tab.tabId,
        })),
      })
      reorderTabBlock(tabIds, absoluteIndex)
    },
    [reorderTabBlock, sidebarPinnedAreaTabCountExcluding, tabs],
  )

  const reorderUnpinnedTabGroup = useCallback(
    (groupId: string, tabIds: readonly number[], newIndex: number) => {
      const draggedTabIds = new Set(tabIds)
      const pinnedAreaOffset = sidebarPinnedAreaTabCountExcluding(draggedTabIds)
      const absoluteIndex = pinnedAreaOffset + newIndex
      logSidebarDragDebugAlways('commit-shim:reorder-unpinned-tab-group', {
        absoluteIndex,
        draggedTabIds: [...draggedTabIds],
        groupId,
        pinnedAreaOffset,
        requestedUnpinnedIndex: newIndex,
        tabOrder: tabs.map((tab) => ({
          pinned: tab.pinned,
          tabId: tab.tabId,
        })),
      })
      reorderTabGroup(groupId, absoluteIndex)
    },
    [reorderTabGroup, sidebarPinnedAreaTabCountExcluding, tabs],
  )

  const reorderPinnedGroupTabBlock = useCallback(
    (tabIds: readonly number[], newIndex: number) => {
      const draggedTabIds = new Set(tabIds)
      const standalonePinnedOffset = standalonePinnedTabCountExcluding(draggedTabIds)
      const absoluteIndex = standalonePinnedOffset + newIndex
      logSidebarDragDebug('commit-shim:reorder-pinned-group-tab-block', {
        absoluteIndex,
        draggedTabIds: [...draggedTabIds],
        requestedPinnedGroupIndex: newIndex,
        standalonePinnedOffset,
        tabOrder: tabs.map((tab) => ({
          pinned: tab.pinned,
          tabId: tab.tabId,
        })),
      })
      reorderTabBlock(tabIds, absoluteIndex)
    },
    [reorderTabBlock, standalonePinnedTabCountExcluding, tabs],
  )

  const reorderPinnedTabGroup = useCallback(
    (groupId: string, newGroupIndex: number) => {
      const draggedGroup = tabGroups.find((group) => group.id === groupId)
      if (!draggedGroup) return
      const draggedTabIds = new Set(draggedGroup.tabIds)
      const standalonePinnedOffset = standalonePinnedTabCountExcluding(draggedTabIds)
      const pinnedGroupsWithoutDragged = tabGroups.filter((group) =>
        group.pinned && group.id !== groupId
      )
      const clampedGroupIndex = Math.max(0, Math.min(newGroupIndex, pinnedGroupsWithoutDragged.length))
      const pinnedGroupTabOffset = pinnedGroupsWithoutDragged
        .slice(0, clampedGroupIndex)
        .reduce((count, group) => count + group.tabIds.length, 0)
      const absoluteIndex = standalonePinnedOffset + pinnedGroupTabOffset
      logSidebarDragDebugAlways('commit-shim:reorder-pinned-tab-group', {
        absoluteIndex,
        clampedGroupIndex,
        draggedTabIds: [...draggedTabIds],
        groupId,
        pinnedGroups: tabGroups
          .filter((group) => group.pinned)
          .map((group) => ({
            id: group.id,
            tabIds: group.tabIds,
          })),
        pinnedGroupTabOffset,
        requestedPinnedGroupIndex: newGroupIndex,
        standalonePinnedOffset,
        tabOrder: tabs.map((tab) => ({
          pinned: tab.pinned,
          tabId: tab.tabId,
        })),
      })
      reorderTabGroup(groupId, absoluteIndex)
    },
    [reorderTabGroup, standalonePinnedTabCountExcluding, tabGroups, tabs],
  )

  return {
    standalonePinnedTabCountExcluding,
    sidebarPinnedAreaTabCountExcluding,
    moveTabToUnpinnedSidebarSlot,
    reorderUnpinnedTabBlock,
    reorderUnpinnedTabGroup,
    reorderPinnedGroupTabBlock,
    reorderPinnedTabGroup,
  }
}
