import { useCallback, useMemo } from 'react'

import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type {
  ReorderTabGroupOptions,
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
import {
  buildSidebarTabSlotEntries,
} from '@renderer/features/tabs/lib/sidebar-tab-slot-entries'
import type { TabSlotView } from '@renderer/features/tabs/lib/tab-slots'

interface UseSidebarTabReorderShimsArgs {
  tabs: readonly BrowserTab[]
  tabGroups: readonly TabGroup[]
  tabSlots: readonly TabSlotView[]
  moveTabToSidebarSlot: (
    tabIds: readonly number[],
    targetOrderIndex: number,
    targetGroup: TabGroupMembershipTarget,
    options?: {
      anchorTabId?: number | null
      anchorPosition?: 'before' | 'after'
      operationId?: string
      onBeforeAuthoritativeSnapshotFold?: () => void
    },
  ) => Promise<{ acceptedRevision: number } | null> | { acceptedRevision: number } | null
  reorderTabBlock: (tabIds: readonly number[], newIndex: number) => void
  reorderTabGroup: (groupId: string, newIndex: number, options?: ReorderTabGroupOptions) => void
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
    options?: {
      operationId?: string
      onBeforeAuthoritativeSnapshotFold?: () => void
    },
  ) => Promise<{ acceptedRevision: number } | null> | { acceptedRevision: number } | null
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
  tabSlots,
  moveTabToSidebarSlot,
  reorderTabBlock,
  reorderTabGroup,
}: UseSidebarTabReorderShimsArgs): SidebarTabReorderShims {
  const visualSidebarFrameOrder = useMemo(() => {
    const tabById = new Map(tabs.map((tab) => [tab.tabId, tab] as const))
    const entries = buildSidebarTabSlotEntries(tabs, tabSlots, tabById)
    const tabGroupByTabId = new Map<number, TabGroup>()
    const pinnedGroupTabIds = new Set<number>()
    for (const group of tabGroups) {
      for (const tabId of group.tabIds) {
        tabGroupByTabId.set(tabId, group)
      }
      if (!group.pinned) continue
      for (const tabId of group.tabIds) pinnedGroupTabIds.add(tabId)
    }

    const standalonePinnedTabIds: number[] = []
    const pinnedGroupTabIdsInFrame: number[] = []
    const unpinnedTabIds: number[] = []
    const visualGroupTabIdsByGroupId = new Map<string, number[]>()
    const addVisualGroupTabIds = (groupId: string, tabIds: readonly number[]) => {
      const current = visualGroupTabIdsByGroupId.get(groupId) ?? []
      const seen = new Set(current)
      for (const tabId of tabIds) {
        if (seen.has(tabId)) continue
        seen.add(tabId)
        current.push(tabId)
      }
      visualGroupTabIdsByGroupId.set(groupId, current)
    }
    for (const entry of entries) {
      const entryTabIds = entry.leaves.map((leaf) => leaf.tabId)
      const entryGroup = entry.leaves[0]
        ? tabGroupByTabId.get(entry.leaves[0].tabId) ?? null
        : null
      if (entryGroup) {
        addVisualGroupTabIds(entryGroup.id, entryTabIds)
      }
      if (entry.leaves.some((leaf) => pinnedGroupTabIds.has(leaf.tabId))) {
        pinnedGroupTabIdsInFrame.push(...entryTabIds)
        continue
      }
      if (entry.tab.pinned) {
        standalonePinnedTabIds.push(...entryTabIds)
        continue
      }
      unpinnedTabIds.push(...entryTabIds)
    }

    return {
      pinnedAreaTabIds: [...standalonePinnedTabIds, ...pinnedGroupTabIdsInFrame],
      pinnedGroupTabIds: pinnedGroupTabIdsInFrame,
      standalonePinnedTabIds,
      unpinnedTabIds,
      visualGroupTabIdsByGroupId,
    }
  }, [tabGroups, tabSlots, tabs])
  const {
    pinnedAreaTabIds: visualPinnedAreaTabIds,
    pinnedGroupTabIds: visualPinnedGroupTabIds,
    standalonePinnedTabIds: visualStandalonePinnedTabIds,
    unpinnedTabIds: visualUnpinnedTabIds,
    visualGroupTabIdsByGroupId,
  } = visualSidebarFrameOrder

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
      options?: {
        operationId?: string
        onBeforeAuthoritativeSnapshotFold?: () => void
      },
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
        ? visualPinnedGroupTabIds.filter((tabId) => !draggedTabIds.has(tabId))
        : visualUnpinnedTabIds.filter((tabId) => !draggedTabIds.has(tabId))
      const absoluteIndex = resolveSidebarFrameGlobalInsertionIndex({
        frameTabIds,
        liveTabIds: liveTabIdsWithoutDragged,
        newIndex,
      })
      // Anchor-tab commit: the absolute index above is computed from
      // render-time state, but the runtime applies it against the live
      // manager order — which can shift mid-drag. Pass the anchor tab so
      // the commit re-resolves the index against the live order.
      const clampedFrameIndex = Math.max(0, Math.min(frameTabIds.length, Math.floor(newIndex)))
      const beforeAnchorTabId = frameTabIds[clampedFrameIndex]
      const afterAnchorTabId = frameTabIds[frameTabIds.length - 1]
      const anchorOptions = beforeAnchorTabId !== undefined
        ? { anchorTabId: beforeAnchorTabId, anchorPosition: 'before' as const }
        : afterAnchorTabId !== undefined
          ? { anchorTabId: afterAnchorTabId, anchorPosition: 'after' as const }
          : {}
      logSidebarDragDebug('commit-shim:move-to-unpinned-sidebar-slot', {
        absoluteIndex,
        anchorOptions,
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
      return moveTabToSidebarSlot(tabIds, absoluteIndex, targetGroup, {
        ...anchorOptions,
        ...options,
      })
    },
    [
      moveTabToSidebarSlot,
      sidebarPinnedAreaTabCountExcluding,
      standalonePinnedTabCountExcluding,
      tabGroups,
      tabs,
      visualPinnedGroupTabIds,
      visualUnpinnedTabIds,
    ],
  )

  const reorderUnpinnedTabBlock = useCallback(
    (tabIds: readonly number[], newIndex: number) => {
      const draggedTabIds = new Set(tabIds)
      const liveTabIdsWithoutDragged = tabs
        .map((tab) => tab.tabId)
        .filter((tabId) => !draggedTabIds.has(tabId))
      const frameTabIds = visualUnpinnedTabIds
        .filter((tabId) => !draggedTabIds.has(tabId))
      const legacyPinnedAreaOffset = sidebarPinnedAreaTabCountExcluding(draggedTabIds)
      const absoluteIndex = resolveSidebarFrameGlobalInsertionIndex({
        frameTabIds,
        liveTabIds: liveTabIdsWithoutDragged,
        newIndex,
      })
      logSidebarDragDebug('commit-shim:reorder-unpinned-tab-block', {
        absoluteIndex,
        draggedTabIds: [...draggedTabIds],
        frameTabIds,
        legacyAbsoluteIndex: legacyPinnedAreaOffset + newIndex,
        liveTabIdsWithoutDragged,
        pinnedAreaOffset: legacyPinnedAreaOffset,
        requestedUnpinnedIndex: newIndex,
        tabOrder: tabs.map((tab) => ({
          pinned: tab.pinned,
          tabId: tab.tabId,
        })),
      })
      reorderTabBlock(tabIds, absoluteIndex)
    },
    [reorderTabBlock, sidebarPinnedAreaTabCountExcluding, tabs, visualUnpinnedTabIds],
  )

  const reorderUnpinnedTabGroup = useCallback(
    (groupId: string, tabIds: readonly number[], newIndex: number) => {
      const draggedTabIds = new Set(visualGroupTabIdsByGroupId.get(groupId) ?? tabIds)
      const liveTabIdsWithoutDragged = tabs
        .map((tab) => tab.tabId)
        .filter((tabId) => !draggedTabIds.has(tabId))
      const frameTabIds = visualUnpinnedTabIds
        .filter((tabId) => !draggedTabIds.has(tabId))
      const legacyPinnedAreaOffset = sidebarPinnedAreaTabCountExcluding(draggedTabIds)
      const absoluteIndex = resolveSidebarFrameGlobalInsertionIndex({
        frameTabIds,
        liveTabIds: liveTabIdsWithoutDragged,
        newIndex,
      })
      logSidebarDragDebugAlways('commit-shim:reorder-unpinned-tab-group', {
        absoluteIndex,
        draggedTabIds: [...draggedTabIds],
        frameTabIds,
        groupId,
        legacyAbsoluteIndex: legacyPinnedAreaOffset + newIndex,
        liveTabIdsWithoutDragged,
        pinnedAreaOffset: legacyPinnedAreaOffset,
        requestedUnpinnedIndex: newIndex,
        tabOrder: tabs.map((tab) => ({
          pinned: tab.pinned,
          tabId: tab.tabId,
        })),
      })
      reorderTabGroup(
        groupId,
        absoluteIndex,
        draggedTabIds.size === 0 ? { pinned: false, normalGroupOrderIndex: newIndex } : undefined,
      )
    },
    [
      reorderTabGroup,
      sidebarPinnedAreaTabCountExcluding,
      tabs,
      visualGroupTabIdsByGroupId,
      visualUnpinnedTabIds,
    ],
  )

  const reorderPinnedGroupTabBlock = useCallback(
    (tabIds: readonly number[], newIndex: number) => {
      const draggedTabIds = new Set(tabIds)
      const liveTabIdsWithoutDragged = tabs
        .map((tab) => tab.tabId)
        .filter((tabId) => !draggedTabIds.has(tabId))
      const frameTabIds = visualPinnedAreaTabIds
        .filter((tabId) => !draggedTabIds.has(tabId))
      const standalonePinnedOffset = visualStandalonePinnedTabIds
        .filter((tabId) => !draggedTabIds.has(tabId)).length
      const legacyStandalonePinnedOffset = standalonePinnedTabCountExcluding(draggedTabIds)
      const absoluteIndex = resolveSidebarFrameGlobalInsertionIndex({
        frameTabIds,
        liveTabIds: liveTabIdsWithoutDragged,
        newIndex: standalonePinnedOffset + newIndex,
      })
      logSidebarDragDebug('commit-shim:reorder-pinned-group-tab-block', {
        absoluteIndex,
        draggedTabIds: [...draggedTabIds],
        frameTabIds,
        legacyAbsoluteIndex: legacyStandalonePinnedOffset + newIndex,
        liveTabIdsWithoutDragged,
        requestedPinnedGroupIndex: newIndex,
        standalonePinnedOffset,
        tabOrder: tabs.map((tab) => ({
          pinned: tab.pinned,
          tabId: tab.tabId,
        })),
      })
      reorderTabBlock(tabIds, absoluteIndex)
    },
    [
      reorderTabBlock,
      standalonePinnedTabCountExcluding,
      tabs,
      visualPinnedAreaTabIds,
      visualStandalonePinnedTabIds,
    ],
  )

  const reorderPinnedTabGroup = useCallback(
    (groupId: string, newGroupIndex: number) => {
      const draggedGroup = tabGroups.find((group) => group.id === groupId)
      if (!draggedGroup) return
      const draggedTabIds = new Set(visualGroupTabIdsByGroupId.get(groupId) ?? draggedGroup.tabIds)
      const standalonePinnedOffset = visualStandalonePinnedTabIds
        .filter((tabId) => !draggedTabIds.has(tabId)).length
      const legacyStandalonePinnedOffset = standalonePinnedTabCountExcluding(draggedTabIds)
      const pinnedGroupsWithoutDragged = tabGroups.filter((group) =>
        group.pinned && group.id !== groupId
      )
      const clampedGroupIndex = Math.max(0, Math.min(newGroupIndex, pinnedGroupsWithoutDragged.length))
      const pinnedGroupTabOffset = pinnedGroupsWithoutDragged
        .slice(0, clampedGroupIndex)
        .reduce((count, group) => count + group.tabIds.length, 0)
      const liveTabIdsWithoutDragged = tabs
        .map((tab) => tab.tabId)
        .filter((tabId) => !draggedTabIds.has(tabId))
      const frameTabIds = visualPinnedAreaTabIds
        .filter((tabId) => !draggedTabIds.has(tabId))
      const absoluteIndex = resolveSidebarFrameGlobalInsertionIndex({
        frameTabIds,
        liveTabIds: liveTabIdsWithoutDragged,
        newIndex: standalonePinnedOffset + pinnedGroupTabOffset,
      })
      logSidebarDragDebugAlways('commit-shim:reorder-pinned-tab-group', {
        absoluteIndex,
        clampedGroupIndex,
        draggedTabIds: [...draggedTabIds],
        frameTabIds,
        groupId,
        legacyAbsoluteIndex: legacyStandalonePinnedOffset + pinnedGroupTabOffset,
        liveTabIdsWithoutDragged,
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
      reorderTabGroup(groupId, absoluteIndex, {
        pinned: true,
        pinnedGroupIndex: clampedGroupIndex,
      })
    },
    [
      reorderTabGroup,
      standalonePinnedTabCountExcluding,
      tabGroups,
      tabs,
      visualGroupTabIdsByGroupId,
      visualPinnedAreaTabIds,
      visualStandalonePinnedTabIds,
    ],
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
