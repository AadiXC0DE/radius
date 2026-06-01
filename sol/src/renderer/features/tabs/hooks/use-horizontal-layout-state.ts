import { useCallback, useMemo } from 'react'

import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import {
  buildHorizontalLayoutSnapshot,
  type HorizontalHoverInsertion,
  type HorizontalSourceGroupPlaceholder,
} from '@renderer/features/tabs/lib/horizontal-layout-model'
import type { HorizontalPendingGroupDropProjection } from '@renderer/features/tabs/lib/horizontal-pending-group-drop'
import {
  buildHorizontalTabSlotEntries,
} from '@renderer/features/tabs/lib/horizontal-tab-slot-entries'
import { isTabSlotEntryActive } from '@renderer/features/tabs/lib/tab-slot-active-state'
import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'
import type { TabSlotView } from '@renderer/features/tabs/lib/tab-slots'

type UseHorizontalLayoutStateOptions = {
  activeCellId: string | null
  activeTabId: number | null
  draggingGroupId: string | null
  hoverInsertionState: HorizontalHoverInsertion | null
  pendingGroupDrop: HorizontalPendingGroupDropProjection | null
  pinningPreviewTabId: number | null
  pinnedPreviewTabId: number | null
  reorderingGroupId: string | null
  reorderingTabId: number | null
  sourceGroupPlaceholder: HorizontalSourceGroupPlaceholder | null
  tabGroups: readonly TabGroup[]
  tabs: readonly BrowserTab[]
  tabSlots: readonly TabSlotView[]
}

export function useHorizontalLayoutState({
  activeCellId,
  activeTabId,
  draggingGroupId,
  hoverInsertionState,
  pendingGroupDrop,
  pinningPreviewTabId,
  pinnedPreviewTabId,
  reorderingGroupId,
  reorderingTabId,
  sourceGroupPlaceholder,
  tabGroups,
  tabs,
  tabSlots,
}: UseHorizontalLayoutStateOptions) {
  const tabSlotEntries = useMemo(
    () => buildHorizontalTabSlotEntries(tabs, tabSlots),
    [tabSlots, tabs],
  )
  const pinnedTabSlotEntries = useMemo(
    () => tabSlotEntries.filter((entry) => entry.tab.pinned),
    [tabSlotEntries],
  )
  const normalTabGroups = useMemo(
    () => tabGroups.filter((group) => !group.pinned),
    [tabGroups],
  )
  const pinnedGroupTabIds = useMemo(
    () => new Set(
      tabGroups
        .filter((group) => group.pinned)
        .flatMap((group) => group.tabIds),
    ),
    [tabGroups],
  )
  const unpinnedTabSlotEntries = useMemo(
    () => tabSlotEntries.filter((entry) =>
      !entry.tab.pinned &&
      !entry.leaves.some((leaf) => pinnedGroupTabIds.has(leaf.tabId)),
    ),
    [pinnedGroupTabIds, tabSlotEntries],
  )
  const visualUnpinnedTabSlotEntries = useMemo(
    () => {
      const pendingTargetGroup = pendingGroupDrop?.targetGroupId
        ? tabGroups.find((group) => group.id === pendingGroupDrop.targetGroupId) ?? null
        : null
      const pendingPinnedTargetTabId =
        pendingGroupDrop && pendingTargetGroup?.pinned
          ? pendingGroupDrop.tabId
          : null
      const pendingPreviewTabId = (() => {
        if (!pendingGroupDrop) return null
        if (pendingTargetGroup?.pinned) return null
        return pendingGroupDrop.tabId
      })()
      if (
        pinningPreviewTabId === null &&
        pinnedPreviewTabId === null &&
        pendingPreviewTabId === null &&
        pendingPinnedTargetTabId === null
      ) {
        return unpinnedTabSlotEntries
      }
      return tabSlotEntries.filter((entry) =>
        (
          !entry.tab.pinned &&
          !entry.leaves.some((leaf) =>
            pinnedGroupTabIds.has(leaf.tabId) ||
            leaf.tabId === pinningPreviewTabId ||
            leaf.tabId === pendingPinnedTargetTabId,
          )
        ) ||
        entry.leaves.some((leaf) =>
          leaf.tabId !== pinningPreviewTabId &&
          leaf.tabId !== pendingPinnedTargetTabId &&
          (
            leaf.tabId === pinnedPreviewTabId ||
            leaf.tabId === pendingPreviewTabId
          ),
        ),
      )
    },
    [pendingGroupDrop, pinnedGroupTabIds, pinnedPreviewTabId, pinningPreviewTabId, tabGroups, tabSlotEntries, unpinnedTabSlotEntries],
  )

  const isHorizontalEntryActive = useCallback(
    (entry: (typeof tabSlotEntries)[number]) =>
      isTabSlotEntryActive(entry.leaves, { activeCellId, activeTabId }),
    [activeCellId, activeTabId],
  )

  const horizontalLayout = useMemo(
    () => buildHorizontalLayoutSnapshot({
      entries: visualUnpinnedTabSlotEntries,
      getTabId: (entry) => entry.tab.tabId,
      groups: normalTabGroups,
      hoverInsertionState,
      isEntryActive: isHorizontalEntryActive,
      pendingGroupDrop,
      sourceGroupPlaceholder,
    }),
    [hoverInsertionState, isHorizontalEntryActive, normalTabGroups, pendingGroupDrop, sourceGroupPlaceholder, visualUnpinnedTabSlotEntries],
  )

  const horizontalMotionContext = useMemo(
    () => ({
      isDraggingGroupVisual: draggingGroupId !== null,
      reorderingGroupId,
      reorderingTabId,
    }),
    [draggingGroupId, reorderingGroupId, reorderingTabId],
  )

  return {
    allTabSlotEntries: tabSlotEntries,
    groupedTabItemsWithPhantom: horizontalLayout.groupedItemsWithPhantom,
    horizontalLayout,
    horizontalMotionContext,
    horizontalTabItems: horizontalLayout.topLevelItems,
    isHorizontalEntryActive,
    pinnedTabSlotEntries,
    tabSlotEntries: visualUnpinnedTabSlotEntries,
  }
}
