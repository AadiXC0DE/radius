import { useMemo } from 'react'

import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import {
  buildSidebarLayoutSnapshot,
  buildSidebarSlotsWithPlaceholder,
  filterSidebarEntriesForPinnedPreview,
  type SidebarSourceGroupPlaceholder,
} from '@renderer/features/tabs/lib/sidebar-layout-model'
import {
  projectSidebarTabGroupsForPreview,
} from '@renderer/features/tabs/lib/sidebar-drag-model'
import { getSidebarHoverPhantomSlotHeight } from '@renderer/features/tabs/lib/sidebar-hover-insertion'
import type { SidebarPendingGroupDropProjection } from '@renderer/features/tabs/lib/sidebar-pending-group-drop'
import {
  buildSidebarTabSlotEntries,
  type TabSlotEntry,
} from '@renderer/features/tabs/lib/sidebar-tab-slot-entries'
import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'
import type { TabSlotView } from '@renderer/features/tabs/lib/tab-slots'
import type { SidebarHoverInsertionState } from '@renderer/features/tabs/lib/sidebar-hover-insertion'

type UseSidebarLayoutStateOptions = {
  draggingGroupVisual: { groupId: string; offsetY: number } | null
  dragSourceGroupPlaceholder: SidebarSourceGroupPlaceholder | null
  hoverInsertionState: SidebarHoverInsertionState | null
  pendingGroupDrop: SidebarPendingGroupDropProjection | null
  pinningPreviewTabId: number | null
  reorderingTabId: number | null
  tabById: ReadonlyMap<number, BrowserTab>
  tabGroups: readonly TabGroup[]
  tabs: readonly BrowserTab[]
  tabSlots: readonly TabSlotView[]
}

function insertEntryAtTabOrderIndex(
  entries: readonly TabSlotEntry[],
  entry: TabSlotEntry,
  orderIndex: number,
): TabSlotEntry[] {
  const nextEntries = entries.filter((candidate) => candidate.slotId !== entry.slotId)
  const targetOrderIndex = Math.max(0, Math.floor(orderIndex))
  let tabsBeforeEntry = 0

  for (let index = 0; index < nextEntries.length; index++) {
    const candidate = nextEntries[index]
    if (!candidate) continue
    if (targetOrderIndex <= tabsBeforeEntry) {
      return [
        ...nextEntries.slice(0, index),
        entry,
        ...nextEntries.slice(index),
      ]
    }
    tabsBeforeEntry += Math.max(1, candidate.leaves.length)
  }

  return [...nextEntries, entry]
}

export function useSidebarLayoutState({
  draggingGroupVisual,
  dragSourceGroupPlaceholder,
  hoverInsertionState,
  pendingGroupDrop,
  pinningPreviewTabId,
  reorderingTabId,
  tabById,
  tabGroups,
  tabs,
  tabSlots,
}: UseSidebarLayoutStateOptions) {
  const hoverPhantomSlotHeight = getSidebarHoverPhantomSlotHeight(hoverInsertionState)

  const tabSlotEntries = useMemo<TabSlotEntry[]>(
    () => buildSidebarTabSlotEntries(tabs, tabSlots, tabById),
    [tabById, tabSlots, tabs],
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

  const pinningPreviewTabIsGrouped = useMemo(() => {
    if (pinningPreviewTabId === null) return false
    return normalTabGroups.some((group) => group.tabIds.includes(pinningPreviewTabId))
  }, [normalTabGroups, pinningPreviewTabId])

  const visualUnpinnedTabSlotEntries = useMemo(() => {
    const pendingTargetGroup = pendingGroupDrop?.targetGroupId
      ? tabGroups.find((group) => group.id === pendingGroupDrop.targetGroupId) ?? null
      : null
    const pendingPinnedTargetTabId =
      pendingGroupDrop && pendingTargetGroup?.pinned
        ? pendingGroupDrop.tabId
        : null
    const baseUnpinnedTabSlotEntries = filterSidebarEntriesForPinnedPreview(
      unpinnedTabSlotEntries,
      [pinningPreviewTabId, pendingPinnedTargetTabId],
    )
    if (!pendingGroupDrop) return baseUnpinnedTabSlotEntries
    const pendingDropTargetsNormalArea =
      !pendingGroupDrop.targetGroupId ||
      pendingTargetGroup?.pinned !== true
    if (!pendingDropTargetsNormalArea) {
      return baseUnpinnedTabSlotEntries
    }
    const pendingPreviewEntry = tabSlotEntries.find((entry) =>
      entry.leaves.some((leaf) => leaf.tabId === pendingGroupDrop.tabId),
    )
    if (!pendingPreviewEntry) return baseUnpinnedTabSlotEntries
    if (baseUnpinnedTabSlotEntries.some((entry) => entry.slotId === pendingPreviewEntry.slotId)) {
      return baseUnpinnedTabSlotEntries
    }
    return insertEntryAtTabOrderIndex(
      baseUnpinnedTabSlotEntries,
      pendingPreviewEntry,
      pendingGroupDrop.targetOrderIndex,
    )
  }, [pendingGroupDrop, pinningPreviewTabId, tabGroups, tabSlotEntries, unpinnedTabSlotEntries])

  const visualTabGroups = useMemo(() => {
    const projectedGroups = projectSidebarTabGroupsForPreview(normalTabGroups, pendingGroupDrop)
    if (!pinningPreviewTabIsGrouped || pinningPreviewTabId === null) {
      return projectedGroups
    }
    return projectedGroups
      .map((group) => ({
        ...group,
        tabIds: group.tabIds.filter((tabId) => tabId !== pinningPreviewTabId),
      }))
      .filter((group) => group.tabIds.length > 0)
  }, [normalTabGroups, pendingGroupDrop, pinningPreviewTabId, pinningPreviewTabIsGrouped])

  const sourceGroupBelongsToNormalLayout =
    dragSourceGroupPlaceholder
      ? normalTabGroups.some((group) => group.id === dragSourceGroupPlaceholder.group.id)
      : false
  const targetGroupBelongsToNormalLayout =
    !pendingGroupDrop?.targetGroupId ||
    normalTabGroups.some((group) => group.id === pendingGroupDrop.targetGroupId)

  const placeholderGroup =
    pendingGroupDrop &&
    dragSourceGroupPlaceholder &&
    sourceGroupBelongsToNormalLayout &&
    targetGroupBelongsToNormalLayout &&
    dragSourceGroupPlaceholder.group.id === pendingGroupDrop.sourceGroupId &&
    !visualTabGroups.some((group) => group.id === dragSourceGroupPlaceholder.group.id)
      ? dragSourceGroupPlaceholder
      : !pendingGroupDrop &&
          pinningPreviewTabIsGrouped &&
          pinningPreviewTabId !== null &&
          dragSourceGroupPlaceholder?.draggedTabIds.includes(pinningPreviewTabId) &&
          !visualTabGroups.some((group) => group.id === dragSourceGroupPlaceholder.group.id)
        ? dragSourceGroupPlaceholder
        : null

  const sidebarSlots = useMemo(
    () => {
      return buildSidebarSlotsWithPlaceholder(
        visualUnpinnedTabSlotEntries,
        visualTabGroups,
        (entry) => entry.tab.tabId,
        (entry) => entry.leaves.map((leaf) => leaf.tabId),
        placeholderGroup,
        pendingGroupDrop?.sourceGroupPlaceholderSide ?? 'before-dragged-tab',
      )
    },
    [pendingGroupDrop?.sourceGroupPlaceholderSide, placeholderGroup, visualTabGroups, visualUnpinnedTabSlotEntries],
  )

  const sidebarLayout = useMemo(() => buildSidebarLayoutSnapshot({
    hoverInsertionState: hoverInsertionState
      ? {
          insertionIndex: hoverInsertionState.insertionIndex,
          slotSizePx: hoverPhantomSlotHeight,
        }
      : null,
    pendingGroupDrop,
    slots: sidebarSlots,
  }), [hoverInsertionState, hoverPhantomSlotHeight, pendingGroupDrop, sidebarSlots])

  const sidebarMotionContext = useMemo(() => {
    const pendingTargetGroupId =
      pendingGroupDrop?.previewState?.kind === 'insideGroup'
        ? pendingGroupDrop.previewState.targetGroupId
        : pendingGroupDrop?.targetGroupId ?? null
    const activePreviewGroupId =
      pendingTargetGroupId && normalTabGroups.some((group) => group.id === pendingTargetGroupId)
        ? pendingTargetGroupId
        : null
    const pendingSourceGroup = pendingGroupDrop?.sourceGroupId
      ? tabGroups.find((group) => group.id === pendingGroupDrop.sourceGroupId) ?? null
      : null
    const pendingTargetGroup = pendingTargetGroupId
      ? tabGroups.find((group) => group.id === pendingTargetGroupId) ?? null
      : null
    const holdRowsForPinnedGroupEntry =
      Boolean(
        pendingGroupDrop &&
        pendingTargetGroup?.pinned &&
        pendingGroupDrop.tabId === reorderingTabId,
      )
    const holdRowsForPinnedGroupExitToTop =
      Boolean(
        pendingGroupDrop &&
        pendingSourceGroup?.pinned &&
        pendingGroupDrop.targetGroupId === null &&
        pendingGroupDrop.targetOrderIndex <= 0 &&
        pendingGroupDrop.tabId === reorderingTabId,
      )
    return {
      activePreviewGroupId,
      holdRowsForPinnedGroupEntry,
      holdRowsForPinnedGroupExitToTop,
      isDraggingGroupVisual: Boolean(draggingGroupVisual),
      pendingPreviewTabId: pendingGroupDrop?.tabId ?? null,
      reorderingTabId,
    }
  }, [draggingGroupVisual, normalTabGroups, pendingGroupDrop, reorderingTabId, tabGroups])

  return {
    hoverPhantomSlotHeight,
    renderRows: sidebarLayout.rows,
    sidebarLayout,
    sidebarMotionContext,
    sidebarSlots,
    pinnedTabSlotEntries,
    tabSlotEntries,
    unpinnedTabSlotEntries,
  }
}
