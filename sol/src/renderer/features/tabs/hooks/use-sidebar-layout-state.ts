import { useCallback, useMemo, useRef } from 'react'

import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import {
  appendSidebarEntriesForMissingTabIds,
  buildSidebarLayoutSnapshot,
  buildSidebarRowTransformProjection,
  buildSidebarSlotsWithPlaceholder,
  coalesceRepeatedSidebarSectionSlots,
  filterSidebarEntriesForPinnedPreview,
  projectSidebarEntriesForBlockReorderPreview,
  projectSidebarEntriesForPendingDrop,
  projectSidebarTabGroupsForBlockReorderPreview,
  type SidebarBlockReorderPreviewState,
  type SidebarRowTransformProjection,
  type SidebarSourceGroupPlaceholder,
} from '@renderer/features/tabs/lib/sidebar-layout-model'
import {
  projectSidebarTabGroupsForPreview,
} from '@renderer/features/tabs/lib/sidebar-drag-model'
import {
  prepareSidebarDragTransaction,
  resolveSidebarDragTransactionProjection,
  type SidebarDragTransactionActiveDrag,
} from '@renderer/features/tabs/lib/sidebar-drag-transaction'
import { getSidebarHoverPhantomSlotHeight } from '@renderer/features/tabs/lib/sidebar-hover-insertion'
import {
  shouldUseTransformOnlySidebarPendingDrop,
  type SidebarPendingGroupDropProjection,
} from '@renderer/features/tabs/lib/sidebar-pending-group-drop'
import type { SidebarGroupSectionModel } from '@renderer/features/tabs/lib/sidebar-sections'
import {
  buildSidebarTabSlotEntries,
  type TabSlotEntry,
} from '@renderer/features/tabs/lib/sidebar-tab-slot-entries'
import { filterStandalonePinnedTabSlotEntries } from '@renderer/features/tabs/lib/pinned-tab-slot-entries'
import {
  isProjectFolderTabGroup,
  type TabGroup,
} from '@renderer/features/tabs/groups/tab-groups'
import type { TabSlotView } from '@renderer/features/tabs/lib/tab-slots'
import type { SidebarHoverInsertionState } from '@renderer/features/tabs/lib/sidebar-hover-insertion'

const EMPTY_SIDEBAR_ROW_TRANSFORM_PROJECTION: SidebarRowTransformProjection = {
  active: false,
  transforms: new Map(),
}

type RuntimeSidebarProjectionInput = {
  blockReorderPreviewState?: SidebarBlockReorderPreviewState | null
  pendingGroupDrop?: SidebarPendingGroupDropProjection | null
}

type UseSidebarLayoutStateOptions = {
  blockReorderPreviewState: SidebarBlockReorderPreviewState | null
  draggingGroupVisual: { groupId: string; offsetY: number } | null
  dragSourceGroupPlaceholder: SidebarSourceGroupPlaceholder | null
  hoverInsertionState: SidebarHoverInsertionState | null
  normalGroupDragPreviewGroupId: string | null
  pendingGroupDrop: SidebarPendingGroupDropProjection | null
  pinnedGroupDragPreviewGroupId: string | null
  pinningPreviewTabId: number | null
  reorderingTabId: number | null
  sectionByGroupId?: ReadonlyMap<string, SidebarGroupSectionModel>
  tabById: ReadonlyMap<number, BrowserTab>
  tabGroups: readonly TabGroup[]
  tabs: readonly BrowserTab[]
  tabSlots: readonly TabSlotView[]
}

export function useSidebarLayoutState({
  blockReorderPreviewState,
  draggingGroupVisual,
  dragSourceGroupPlaceholder,
  hoverInsertionState,
  normalGroupDragPreviewGroupId,
  pendingGroupDrop,
  pinnedGroupDragPreviewGroupId,
  pinningPreviewTabId,
  reorderingTabId,
  sectionByGroupId,
  tabById,
  tabGroups,
  tabs,
  tabSlots,
}: UseSidebarLayoutStateOptions) {
  const hoverPhantomSlotHeight = getSidebarHoverPhantomSlotHeight(hoverInsertionState)

  const previousTabSlotEntriesRef = useRef<TabSlotEntry[]>([])
  const tabSlotEntries = useMemo<TabSlotEntry[]>(
    () => {
      const entries = buildSidebarTabSlotEntries(
        tabs,
        tabSlots,
        tabById,
        previousTabSlotEntriesRef.current,
      )
      previousTabSlotEntriesRef.current = entries
      return entries
    },
    [tabById, tabSlots, tabs],
  )

  const normalTabGroups = useMemo(
    () => tabGroups
      .filter((group) => (
        (!group.pinned || group.id === normalGroupDragPreviewGroupId) &&
        group.id !== pinnedGroupDragPreviewGroupId
      ))
      .map((group) =>
        group.id === normalGroupDragPreviewGroupId
          ? { ...group, pinned: false }
          : group
      ),
    [normalGroupDragPreviewGroupId, pinnedGroupDragPreviewGroupId, tabGroups],
  )

  const pinnedGroupTabIds = useMemo(
    () => new Set(
      tabGroups
        .filter((group) => (
          (group.pinned || group.id === pinnedGroupDragPreviewGroupId) &&
          group.id !== normalGroupDragPreviewGroupId
        ))
        .flatMap((group) => group.tabIds),
    ),
    [normalGroupDragPreviewGroupId, pinnedGroupDragPreviewGroupId, tabGroups],
  )

  const pinnedTabSlotEntries = useMemo(
    () => filterStandalonePinnedTabSlotEntries(tabSlotEntries, pinnedGroupTabIds),
    [pinnedGroupTabIds, tabSlotEntries],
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

  const pendingTargetGroup = useMemo(
    () => pendingGroupDrop?.targetGroupId
      ? tabGroups.find((group) => group.id === pendingGroupDrop.targetGroupId) ?? null
      : null,
    [pendingGroupDrop?.targetGroupId, tabGroups],
  )
  const pendingPinnedTargetTabId =
    pendingGroupDrop && pendingTargetGroup?.pinned
      ? pendingGroupDrop.tabId
      : null
  const baseUnpinnedTabSlotEntries = useMemo(
    () => filterSidebarEntriesForPinnedPreview(
      unpinnedTabSlotEntries,
      [pinningPreviewTabId, pendingPinnedTargetTabId],
    ),
    [pendingPinnedTargetTabId, pinningPreviewTabId, unpinnedTabSlotEntries],
  )
  const pendingDropTargetsNormalArea =
    Boolean(pendingGroupDrop) &&
    (!pendingGroupDrop?.targetGroupId || pendingTargetGroup?.pinned !== true)
  const normalPreviewTabSlotEntries = useMemo(
    () => {
      if (!pendingGroupDrop || !pendingDropTargetsNormalArea) {
        return baseUnpinnedTabSlotEntries
      }
      return appendSidebarEntriesForMissingTabIds(
        baseUnpinnedTabSlotEntries,
        tabSlotEntries,
        pendingGroupDrop.tabIds ?? [pendingGroupDrop.tabId],
        (entry) => entry.leaves.map((leaf) => leaf.tabId),
      )
    },
    [baseUnpinnedTabSlotEntries, pendingDropTargetsNormalArea, pendingGroupDrop, tabSlotEntries],
  )
  const pendingDraggedEntryInNormalLayout = Boolean(
    pendingGroupDrop &&
    normalPreviewTabSlotEntries.some((entry) =>
      entry.leaves.some((leaf) =>
        (pendingGroupDrop.tabIds ?? [pendingGroupDrop.tabId]).includes(leaf.tabId),
      ),
    ),
  )
  const useTransformOnlyPendingDrop = shouldUseTransformOnlySidebarPendingDrop({
    pendingDraggedEntryInNormalLayout,
    pendingDropTargetsNormalArea,
    pendingGroupDrop,
  })
  const useTransformOnlyBlockReorder =
    blockReorderPreviewState !== null &&
    normalGroupDragPreviewGroupId === null
  const renderPendingGroupDrop = useTransformOnlyPendingDrop ? null : pendingGroupDrop

  const renderUnpinnedTabSlotEntries = useMemo(() => {
    if (!renderPendingGroupDrop || !pendingDropTargetsNormalArea) return normalPreviewTabSlotEntries
    return projectSidebarEntriesForPendingDrop(
      normalPreviewTabSlotEntries,
      renderPendingGroupDrop,
      (entry) => entry.leaves.map((leaf) => leaf.tabId),
    )
  }, [normalPreviewTabSlotEntries, pendingDropTargetsNormalArea, renderPendingGroupDrop])

  const projectedUnpinnedTabSlotEntries = useMemo(() => {
    if (!pendingGroupDrop || !pendingDropTargetsNormalArea) return normalPreviewTabSlotEntries
    return projectSidebarEntriesForPendingDrop(
      normalPreviewTabSlotEntries,
      pendingGroupDrop,
      (entry) => entry.leaves.map((leaf) => leaf.tabId),
    )
  }, [normalPreviewTabSlotEntries, pendingDropTargetsNormalArea, pendingGroupDrop])

  const visualBlockOrderedUnpinnedTabSlotEntries = useMemo(() => {
    if (useTransformOnlyBlockReorder) return renderUnpinnedTabSlotEntries
    return projectSidebarEntriesForBlockReorderPreview(
      renderUnpinnedTabSlotEntries,
      blockReorderPreviewState,
      (entry) => entry.leaves.map((leaf) => leaf.tabId),
    )
  }, [blockReorderPreviewState, renderUnpinnedTabSlotEntries, useTransformOnlyBlockReorder])

  const projectedBlockOrderedUnpinnedTabSlotEntries = useMemo(() => {
    return projectSidebarEntriesForBlockReorderPreview(
      projectedUnpinnedTabSlotEntries,
      blockReorderPreviewState,
      (entry) => entry.leaves.map((leaf) => leaf.tabId),
    )
  }, [blockReorderPreviewState, projectedUnpinnedTabSlotEntries])

  const visualPendingTabGroups = useMemo(() => {
    const projectedGroups = projectSidebarTabGroupsForPreview(normalTabGroups, renderPendingGroupDrop)
    if (!pinningPreviewTabIsGrouped || pinningPreviewTabId === null) {
      return projectedGroups
    }
    return projectedGroups
      .map((group) => ({
        ...group,
        tabIds: group.tabIds.filter((tabId) => tabId !== pinningPreviewTabId),
      }))
      .filter((group) => group.tabIds.length > 0 || isProjectFolderTabGroup(group))
  }, [normalTabGroups, pinningPreviewTabId, pinningPreviewTabIsGrouped, renderPendingGroupDrop])

  const visualTabGroups = useMemo(
    () => projectSidebarTabGroupsForBlockReorderPreview(visualPendingTabGroups, blockReorderPreviewState),
    [blockReorderPreviewState, visualPendingTabGroups],
  )

  const projectedPendingTabGroups = useMemo(() => {
    const projectedGroups = projectSidebarTabGroupsForPreview(normalTabGroups, pendingGroupDrop)
    if (!pinningPreviewTabIsGrouped || pinningPreviewTabId === null) {
      return projectedGroups
    }
    return projectedGroups
      .map((group) => ({
        ...group,
        tabIds: group.tabIds.filter((tabId) => tabId !== pinningPreviewTabId),
      }))
      .filter((group) => group.tabIds.length > 0 || isProjectFolderTabGroup(group))
  }, [normalTabGroups, pendingGroupDrop, pinningPreviewTabId, pinningPreviewTabIsGrouped])

  const projectedTabGroups = useMemo(
    () => projectSidebarTabGroupsForBlockReorderPreview(projectedPendingTabGroups, blockReorderPreviewState),
    [blockReorderPreviewState, projectedPendingTabGroups],
  )

  const sourceGroupBelongsToNormalLayout =
    dragSourceGroupPlaceholder
      ? normalTabGroups.some((group) => group.id === dragSourceGroupPlaceholder.group.id)
      : false
  const targetGroupBelongsToNormalLayout =
    !renderPendingGroupDrop?.targetGroupId ||
    normalTabGroups.some((group) => group.id === renderPendingGroupDrop.targetGroupId)
  const shouldUsePinnedPreviewPlaceholder =
    !renderPendingGroupDrop &&
    pinningPreviewTabIsGrouped &&
    pinningPreviewTabId !== null &&
    dragSourceGroupPlaceholder !== null &&
    dragSourceGroupPlaceholder.draggedTabIds.includes(pinningPreviewTabId) &&
    !visualTabGroups.some((group) => group.id === dragSourceGroupPlaceholder.group.id)

  const placeholderGroup =
    renderPendingGroupDrop &&
    dragSourceGroupPlaceholder &&
    sourceGroupBelongsToNormalLayout &&
    targetGroupBelongsToNormalLayout &&
    dragSourceGroupPlaceholder.group.id === renderPendingGroupDrop.sourceGroupId &&
    !visualTabGroups.some((group) => group.id === dragSourceGroupPlaceholder.group.id)
      ? dragSourceGroupPlaceholder
      : shouldUsePinnedPreviewPlaceholder
        ? dragSourceGroupPlaceholder
        : null

  const projectedTargetGroupBelongsToNormalLayout =
    !pendingGroupDrop?.targetGroupId ||
    normalTabGroups.some((group) => group.id === pendingGroupDrop.targetGroupId)
  const projectedPlaceholderGroup =
    pendingGroupDrop &&
    dragSourceGroupPlaceholder &&
    sourceGroupBelongsToNormalLayout &&
    projectedTargetGroupBelongsToNormalLayout &&
    dragSourceGroupPlaceholder.group.id === pendingGroupDrop.sourceGroupId &&
    !projectedTabGroups.some((group) => group.id === dragSourceGroupPlaceholder.group.id)
      ? dragSourceGroupPlaceholder
      : shouldUsePinnedPreviewPlaceholder
        ? dragSourceGroupPlaceholder
        : null

  const sidebarSlots = useMemo(
    () => {
      const slots = buildSidebarSlotsWithPlaceholder(
        visualBlockOrderedUnpinnedTabSlotEntries,
        visualTabGroups,
        (entry) => entry.tab.tabId,
        (entry) => entry.leaves.map((leaf) => leaf.tabId),
        placeholderGroup,
        renderPendingGroupDrop?.sourceGroupPlaceholderSide ?? 'before-dragged-tab',
      )
      return coalesceRepeatedSidebarSectionSlots(slots, sectionByGroupId)
    },
    [
      placeholderGroup,
      renderPendingGroupDrop?.sourceGroupPlaceholderSide,
      sectionByGroupId,
      visualBlockOrderedUnpinnedTabSlotEntries,
      visualTabGroups,
    ],
  )

  const projectedSidebarSlots = useMemo(
    () => {
      const slots = buildSidebarSlotsWithPlaceholder(
        projectedBlockOrderedUnpinnedTabSlotEntries,
        projectedTabGroups,
        (entry) => entry.tab.tabId,
        (entry) => entry.leaves.map((leaf) => leaf.tabId),
        projectedPlaceholderGroup,
        pendingGroupDrop?.sourceGroupPlaceholderSide ?? 'before-dragged-tab',
      )
      return coalesceRepeatedSidebarSectionSlots(slots, sectionByGroupId)
    },
    [
      pendingGroupDrop?.sourceGroupPlaceholderSide,
      projectedBlockOrderedUnpinnedTabSlotEntries,
      projectedPlaceholderGroup,
      projectedTabGroups,
      sectionByGroupId,
    ],
  )

  const sidebarLayout = useMemo(() => buildSidebarLayoutSnapshot({
    hoverInsertionState: hoverInsertionState
      ? {
          insertionIndex: hoverInsertionState.insertionIndex,
          slotSizePx: hoverPhantomSlotHeight,
        }
      : null,
    pendingGroupDrop: renderPendingGroupDrop,
    sectionByGroupId,
    slots: sidebarSlots,
  }), [hoverInsertionState, hoverPhantomSlotHeight, renderPendingGroupDrop, sectionByGroupId, sidebarSlots])

  const projectedSidebarLayout = useMemo(() => buildSidebarLayoutSnapshot({
    hoverInsertionState: hoverInsertionState
      ? {
          insertionIndex: hoverInsertionState.insertionIndex,
          slotSizePx: hoverPhantomSlotHeight,
        }
      : null,
    pendingGroupDrop,
    sectionByGroupId,
    slots: projectedSidebarSlots,
  }), [hoverInsertionState, hoverPhantomSlotHeight, pendingGroupDrop, projectedSidebarSlots, sectionByGroupId])

  const sidebarRowTransformProjection = useMemo(() => {
    if (!useTransformOnlyPendingDrop && !useTransformOnlyBlockReorder) {
      return EMPTY_SIDEBAR_ROW_TRANSFORM_PROJECTION
    }
    const skippedMotionKeys = new Set<string>()
    if (pendingGroupDrop) {
      for (const tabId of pendingGroupDrop.tabIds ?? [pendingGroupDrop.tabId]) {
        skippedMotionKeys.add(`tab:${tabId}`)
      }
    }
    if (blockReorderPreviewState) {
      for (const tabId of blockReorderPreviewState.draggedTabIds) {
        skippedMotionKeys.add(`tab:${tabId}`)
      }
      if (blockReorderPreviewState.draggedItemId.startsWith('group:')) {
        const groupId = blockReorderPreviewState.draggedItemId.slice('group:'.length)
        skippedMotionKeys.add(`group-header:${groupId}`)
        skippedMotionKeys.add(`group-empty:${groupId}`)
        skippedMotionKeys.add(`group-spacer:${groupId}`)
      }
    }
    return buildSidebarRowTransformProjection({
      base: sidebarLayout,
      projected: projectedSidebarLayout,
      skippedMotionKeys,
    })
  }, [
    blockReorderPreviewState,
    pendingGroupDrop,
    projectedSidebarLayout,
    sidebarLayout,
    useTransformOnlyBlockReorder,
    useTransformOnlyPendingDrop,
  ])

  const prepareSidebarRuntimeDragTransaction = useCallback(
    (options: {
      activeDrag?: SidebarDragTransactionActiveDrag
      dragSourceGroupPlaceholder?: SidebarSourceGroupPlaceholder | null
    } = {}) => {
      const dragSourceGroupPlaceholderOverride =
        Object.hasOwn(options, 'dragSourceGroupPlaceholder')
          ? options.dragSourceGroupPlaceholder ?? null
          : dragSourceGroupPlaceholder
      const transactionSourceGroupBelongsToNormalLayout =
        dragSourceGroupPlaceholderOverride
          ? normalTabGroups.some((group) => group.id === dragSourceGroupPlaceholderOverride.group.id)
          : false
      const transactionEntries = appendSidebarEntriesForMissingTabIds(
        unpinnedTabSlotEntries,
        tabSlotEntries,
        options.activeDrag?.draggedTabIds ?? [],
        (entry) => entry.leaves.map((leaf) => leaf.tabId),
      )
      return prepareSidebarDragTransaction({
        activeDrag: options.activeDrag ?? {},
        baseLayout: sidebarLayout,
        dragSourceGroupPlaceholder: dragSourceGroupPlaceholderOverride,
        entries: transactionEntries,
        getEntryTabIds: (entry) => entry.leaves.map((leaf) => leaf.tabId),
        getTabId: (entry) => entry.tab.tabId,
        hoverInsertionState: hoverInsertionState
          ? {
              insertionIndex: hoverInsertionState.insertionIndex,
              slotSizePx: hoverPhantomSlotHeight,
            }
          : null,
        normalGroups: normalTabGroups,
        pinningPreviewTabId,
        pinningPreviewTabIsGrouped,
        sectionByGroupId: sectionByGroupId ?? new Map(),
        shouldUsePinnedPreviewPlaceholder,
        sourceGroupBelongsToNormalLayout: transactionSourceGroupBelongsToNormalLayout,
        tabGroups,
      })
    },
    [
      dragSourceGroupPlaceholder,
      hoverInsertionState,
      hoverPhantomSlotHeight,
      normalTabGroups,
      pinningPreviewTabId,
      pinningPreviewTabIsGrouped,
      sectionByGroupId,
      shouldUsePinnedPreviewPlaceholder,
      sidebarLayout,
      tabGroups,
      tabSlotEntries,
      unpinnedTabSlotEntries,
    ],
  )

  const computeSidebarRuntimeRowTransformProjection = useCallback(
    ({
      blockReorderPreviewState: runtimeBlockReorderPreviewState = null,
      pendingGroupDrop: runtimePendingGroupDrop = null,
    }: RuntimeSidebarProjectionInput): SidebarRowTransformProjection | null => {
      const transaction = prepareSidebarRuntimeDragTransaction()
      if (runtimePendingGroupDrop) {
        return resolveSidebarDragTransactionProjection(transaction, {
          kind: 'pending-drop',
          pendingGroupDrop: runtimePendingGroupDrop,
        })
      }
      if (runtimeBlockReorderPreviewState) {
        return resolveSidebarDragTransactionProjection(transaction, {
          kind: 'block-reorder',
          previewState: runtimeBlockReorderPreviewState,
        })
      }
      return null
    },
    [prepareSidebarRuntimeDragTransaction],
  )

  const sidebarMotionContext = useMemo(() => {
    const pendingTargetGroupId =
      renderPendingGroupDrop?.previewState?.kind === 'insideGroup'
        ? renderPendingGroupDrop.previewState.targetGroupId
        : renderPendingGroupDrop?.targetGroupId ?? null
    const activePreviewGroupId =
      pendingTargetGroupId && normalTabGroups.some((group) => group.id === pendingTargetGroupId)
        ? pendingTargetGroupId
        : null
    const pendingSourceGroup = renderPendingGroupDrop?.sourceGroupId
      ? tabGroups.find((group) => group.id === renderPendingGroupDrop.sourceGroupId) ?? null
      : null
    const pendingTargetGroup = pendingTargetGroupId
      ? tabGroups.find((group) => group.id === pendingTargetGroupId) ?? null
      : null
    const holdRowsForPinnedGroupEntry = Boolean(
      renderPendingGroupDrop &&
      pendingTargetGroup?.pinned &&
      renderPendingGroupDrop.tabId === reorderingTabId,
    )
    const holdRowsForPinnedGroupExitToTop = Boolean(
      renderPendingGroupDrop &&
      pendingSourceGroup?.pinned &&
      renderPendingGroupDrop.targetGroupId === null &&
      renderPendingGroupDrop.targetOrderIndex <= 0 &&
      renderPendingGroupDrop.tabId === reorderingTabId,
    )
    return {
      activePreviewGroupId,
      animateRowsDuringGroupDrag: normalGroupDragPreviewGroupId !== null,
      draggingGroupId: draggingGroupVisual?.groupId ?? null,
      holdRowsForPinnedGroupEntry,
      holdRowsForPinnedGroupExitToTop,
      isDraggingGroupVisual: Boolean(draggingGroupVisual),
      pendingPreviewTabId: renderPendingGroupDrop?.tabId ?? null,
      reorderingTabId,
    }
  }, [draggingGroupVisual, normalGroupDragPreviewGroupId, normalTabGroups, renderPendingGroupDrop, reorderingTabId, tabGroups])

  return {
    hoverPhantomSlotHeight,
    renderRows: sidebarLayout.rows,
    renderPendingGroupDrop,
    sidebarLayout,
    sidebarMotionContext,
    sidebarRowTransformProjection,
    computeSidebarRuntimeRowTransformProjection,
    prepareSidebarRuntimeDragTransaction,
    sidebarSlots,
    pinnedTabSlotEntries,
    tabSlotEntries,
    unpinnedTabSlotEntries,
  }
}
