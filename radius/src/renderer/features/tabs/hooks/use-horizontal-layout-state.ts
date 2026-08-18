import { useCallback, useEffect, useMemo, useRef } from 'react'

import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import {
  buildHorizontalLayoutSnapshot,
  type HorizontalHoverInsertion,
  type HorizontalReorderPreviewState,
  type HorizontalSourceGroupPlaceholder,
  projectHorizontalReorderPreviewEntries,
} from '@renderer/features/tabs/lib/horizontal-layout-model'
import type { HorizontalPendingGroupDropProjection } from '@renderer/features/tabs/lib/horizontal-pending-group-drop'
import {
  buildHorizontalTabSlotEntries,
} from '@renderer/features/tabs/lib/horizontal-tab-slot-entries'
import { filterStandalonePinnedTabSlotEntries } from '@renderer/features/tabs/lib/pinned-tab-slot-entries'
import { isTabSlotEntryActive } from '@renderer/features/tabs/lib/tab-slot-active-state'
import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'
import type { TabSlotView } from '@renderer/features/tabs/lib/tab-slots'
import { benchmarkTime } from '@renderer/features/tabs/lib/benchmark-diagnostics'
import { logHorizontalStripDebug } from '@renderer/features/tabs/lib/horizontal-strip-debug-log'

type UseHorizontalLayoutStateOptions = {
  activeCellId: string | null
  activeTabId: number | null
  containerWidth?: number | null
  draggingGroupId: string | null
  horizontalReorderPreviewState: HorizontalReorderPreviewState | null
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

function tabSlotViewsHaveSameStructure(
  left: readonly TabSlotView[],
  right: readonly TabSlotView[],
): boolean {
  return left.length === right.length &&
    left.every((slot, index) => {
      const other = right[index]
      return slot.slotId === other.slotId &&
        slot.root === other.root &&
        slot.split === other.split &&
        slot.leaves.length === other.leaves.length &&
        slot.leaves.every((leaf, leafIndex) => {
          const otherLeaf = other.leaves[leafIndex]
          return leaf.id === otherLeaf.id && leaf.tabId === otherLeaf.tabId
        })
    })
}

export function useHorizontalLayoutState({
  activeCellId,
  activeTabId,
  containerWidth,
  draggingGroupId,
  horizontalReorderPreviewState,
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
  const previousTabSlotEntriesRef = useRef<{
    entries: ReturnType<typeof buildHorizontalTabSlotEntries>
    tabSlots: readonly TabSlotView[]
    tabs: readonly BrowserTab[]
  } | null>(null)
  const tabSlotEntries = useMemo(
    () => {
      const previous = previousTabSlotEntriesRef.current
      if (
        previous &&
        previous.tabs === tabs &&
        tabSlotViewsHaveSameStructure(previous.tabSlots, tabSlots)
      ) {
        return previous.entries
      }
      const entries = benchmarkTime(
        'horizontalLayout.memo.tabSlotEntries',
        () => buildHorizontalTabSlotEntries(tabs, tabSlots, previous?.entries),
        {
          tabCount: tabs.length,
          tabSlotCount: tabSlots.length,
        },
      )
      previousTabSlotEntriesRef.current = { entries, tabs, tabSlots }
      return entries
    },
    [tabSlots, tabs],
  )
  const normalTabGroups = useMemo(
    () => benchmarkTime(
      'horizontalLayout.memo.normalGroups',
      () => tabGroups.filter((group) => !group.pinned),
      { groupCount: tabGroups.length },
    ),
    [tabGroups],
  )
  const hasCollapsedNormalGroup = useMemo(
    () => normalTabGroups.some((group) => group.collapsed),
    [normalTabGroups],
  )
  const pinnedGroupTabIds = useMemo(
    () => benchmarkTime(
      'horizontalLayout.memo.pinnedGroupTabIds',
      () => new Set(
        tabGroups
          .filter((group) => group.pinned)
          .flatMap((group) => group.tabIds),
      ),
      { groupCount: tabGroups.length },
    ),
    [tabGroups],
  )
  const pinnedTabSlotEntries = useMemo(
    () => benchmarkTime(
      'horizontalLayout.memo.pinnedEntries',
      () => filterStandalonePinnedTabSlotEntries(tabSlotEntries, pinnedGroupTabIds),
      {
        pinnedGroupTabCount: pinnedGroupTabIds.size,
        slotCount: tabSlotEntries.length,
      },
    ),
    [pinnedGroupTabIds, tabSlotEntries],
  )
  const unpinnedTabSlotEntries = useMemo(
    () => benchmarkTime(
      'horizontalLayout.memo.unpinnedEntries',
      () => tabSlotEntries.filter((entry) =>
        !entry.tab.pinned &&
        !entry.leaves.some((leaf) => pinnedGroupTabIds.has(leaf.tabId)),
      ),
      {
        pinnedGroupTabCount: pinnedGroupTabIds.size,
        slotCount: tabSlotEntries.length,
      },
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
      const baseEntries = (
        pinningPreviewTabId === null &&
        pinnedPreviewTabId === null &&
        pendingPreviewTabId === null &&
        pendingPinnedTargetTabId === null
      )
        ? unpinnedTabSlotEntries
        : tabSlotEntries.filter((entry) =>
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

      return benchmarkTime(
        'horizontalLayout.memo.visualUnpinnedEntries',
        () => projectHorizontalReorderPreviewEntries(
          baseEntries,
          horizontalReorderPreviewState,
          (entry) => entry.leaves.map((leaf) => leaf.tabId),
        ),
        {
          baseEntryCount: baseEntries.length,
          hasPendingGroupDrop: pendingGroupDrop !== null,
          hasReorderPreview: horizontalReorderPreviewState !== null,
        },
      )
    },
    [horizontalReorderPreviewState, pendingGroupDrop, pinnedGroupTabIds, pinnedPreviewTabId, pinningPreviewTabId, tabGroups, tabSlotEntries, unpinnedTabSlotEntries],
  )

  const isActiveHorizontalEntry = useCallback(
    (entry: (typeof tabSlotEntries)[number]) =>
      isTabSlotEntryActive(entry.leaves, { activeCellId, activeTabId }),
    [activeCellId, activeTabId],
  )
  const noActiveHorizontalEntry = useCallback(() => false, [])
  const isHorizontalEntryActive = hasCollapsedNormalGroup
    ? isActiveHorizontalEntry
    : noActiveHorizontalEntry

  const horizontalLayout = useMemo(
    () => benchmarkTime(
      'horizontalLayout.memo.layoutSnapshot',
      () => buildHorizontalLayoutSnapshot({
        containerWidth,
        entries: visualUnpinnedTabSlotEntries,
        getEntryTabIds: (entry) => entry.leaves.map((leaf) => leaf.tabId),
        getTabId: (entry) => entry.tab.tabId,
        groups: normalTabGroups,
        hoverInsertionState,
        isEntryActive: isHorizontalEntryActive,
        pendingGroupDrop,
        sourceGroupPlaceholder,
      }),
      {
        entryCount: visualUnpinnedTabSlotEntries.length,
        groupCount: normalTabGroups.length,
        hasHoverInsertion: hoverInsertionState !== null,
        hasPendingGroupDrop: pendingGroupDrop !== null,
        layoutWidth: containerWidth ?? null,
      },
    ),
    [containerWidth, hoverInsertionState, isHorizontalEntryActive, normalTabGroups, pendingGroupDrop, sourceGroupPlaceholder, visualUnpinnedTabSlotEntries],
  )

  const horizontalMotionContext = useMemo(
    () => ({
      // Keep the grouped rows held while the release ghost settles back to
      // its slot. The real group remains hidden under `reorderingGroupId`, so
      // letting its child tabs animate independently creates a visible flash
      // when the ghost hands back to the real DOM.
      isDraggingGroupVisual: draggingGroupId !== null || reorderingGroupId !== null,
      reorderingGroupId,
      reorderingTabId,
    }),
    [draggingGroupId, reorderingGroupId, reorderingTabId],
  )

  useEffect(() => {
    logHorizontalStripDebug('layout.snapshot', {
      activeCellId,
      activeTabId,
      entries: visualUnpinnedTabSlotEntries.map((entry, entryIndex) => ({
        entryIndex,
        kind: entry.kind,
        primaryTabId: entry.tab.tabId,
        slotId: entry.slotId,
        tabIds: entry.leaves.map((leaf) => leaf.tabId),
      })),
      groups: normalTabGroups.map((group, groupIndex) => ({
        collapsed: group.collapsed,
        groupId: group.id,
        groupIndex,
        name: group.name,
        pinned: Boolean(group.pinned),
        tabIds: [...group.tabIds],
      })),
      pendingGroupDrop,
      slots: horizontalLayout.slots.map((slot, slotIndex) => ({
        groupId: slot.group?.id ?? null,
        key: slot.key,
        kind: slot.kind,
        left: Math.round(slot.layout.left * 100) / 100,
        slotIndex,
        tabIds: [...slot.tabIds],
        width: Math.round(slot.layout.width * 100) / 100,
      })),
      topLevelItems: horizontalLayout.topLevelItems.map((item, itemIndex) => ({
        collapsed: item.kind === 'group-run' ? item.group.collapsed : undefined,
        groupId: item.kind === 'group-run' ? item.group.id : null,
        itemIndex,
        kind: item.kind,
        membershipTabIds: item.kind === 'group-run' ? [...item.group.tabIds] : undefined,
        primaryTabId: item.kind === 'tab' ? item.entry.tab.tabId : undefined,
        tabIds: item.kind === 'group-run'
          ? item.tabs.flatMap((entry) => entry.leaves.map((leaf) => leaf.tabId))
          : item.entry.leaves.map((leaf) => leaf.tabId),
      })),
      totalWidth: horizontalLayout.totalWidth,
      visibleTabSlotCount: horizontalLayout.visibleTabSlotCount,
    })
  }, [activeCellId, activeTabId, horizontalLayout, normalTabGroups, pendingGroupDrop, visualUnpinnedTabSlotEntries])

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
