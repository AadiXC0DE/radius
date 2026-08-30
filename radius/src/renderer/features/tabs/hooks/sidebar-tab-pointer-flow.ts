import { flushSync } from 'react-dom'

import {
  createSidebarCanonicalDragTarget,
  resolvePinnedSourceNormalHitTestY,
  resolvePinnedSourceNormalDropTarget,
  resolveSidebarDragIntentDirection,
  resolveSidebarGroupAcceptedTargetReorder,
  resolveSidebarDragLeadingEdgeY,
  shouldHoldSidebarMembershipBoundaryTransition,
  shouldHoldSidebarNormalPendingReorder,
  type SidebarGroupBoundary,
  type SidebarTabPreviewShape,
} from '@renderer/features/tabs/lib/sidebar-drag-model'
import {
  COLLAPSED_GROUP_DRAG_OPEN_DELAY_MS,
  PINNED_TAB_REORDER_DISTANCE_PX,
  SIDEBAR_DRAG_POLICY,
  SIDEBAR_TAB_GEOMETRY,
  TAB_GROUP_BOTTOM_ENTRY_CENTER_INSET_PX,
  TAB_GROUP_BOTTOM_EXIT_BUFFER_PX,
  TAB_GROUP_DRAGGED_SLOT_BOUNDARY_OFFSET_PX,
  TAB_GROUP_TOP_ENTRY_CENTER_INSET_PX,
  TAB_REORDER_ADVANCE_PX,
  TAB_REORDER_DISTANCE_PX,
  TAB_REORDER_REVERSE_HYSTERESIS_PX,
  TAB_TEAR_OUT_DISTANCE_PX,
} from '@renderer/features/tabs/lib/sidebar-drag-constants'
import { captureTabElementDataUrl } from '@renderer/features/tabs/lib/sidebar-preview-renderer'
import {
  getScreenPointFromPointer,
  getScreenRect,
  screenRectToClientRect,
} from '@renderer/features/tabs/lib/sidebar-screen-geometry'
import {
  getOrPrepareSidebarDragRuntime,
  getPreparedSidebarDragBlockInsertIndex,
  getPreparedSidebarDragGroup,
  isPreparedSidebarDragGroupPinned,
  prepareSidebarDragGroupBoundaries,
} from '@renderer/features/tabs/lib/sidebar-drag-runtime'
import { recordSidebarDragPerformanceCounter } from '@renderer/features/tabs/lib/sidebar-drag-performance'
import {
  markSidebarDragFrameBenchmarkPinnedSurfaceEntered,
  markSidebarDragFrameBenchmarkPinnedSurfaceExited,
  markSidebarDragFrameBenchmarkReactFallbackRequest,
} from '@renderer/features/tabs/lib/sidebar-drag-frame-benchmark'
import {
  captureSidebarPinnedLayoutDebugState,
  captureSidebarPointerHitDebugState,
  captureSidebarTabHandoffDebugState,
  captureSidebarVisualDebugState,
  captureSidebarVisualDebugSnapshot,
  diffSidebarPinnedLayoutDebugState,
  isSidebarDragDebugAlwaysEnabled,
  isSidebarDragDebugEnabled,
  logSidebarDragDebug,
  logSidebarDragDebugAlways,
} from '@renderer/features/tabs/lib/sidebar-drag-debug-log'
import {
  SIDEBAR_PINNED_BOUNDARY_EXIT_SLOP_PX,
  SIDEBAR_PINNED_BOUNDARY_NORMAL_TAB_EXIT_SLOP_PX,
  SIDEBAR_PINNED_BOUNDARY_SINGLE_SOURCE_EXIT_SLOP_PX,
  SIDEBAR_PINNED_DROP_ZONE_EXIT_SLOP_PX,
  SIDEBAR_PINNED_GROUP_DROP_ZONE_EXIT_SLOP_PX,
  isClientPointInsideSidebarPinnedDropZone,
  isSidebarPinnedBoundaryActive,
  isSidebarPinnedDropLeadingEdgeActive,
  isSidebarPinnedGroupSourceExitActive,
  resolveSidebarPinnedGroupInteractionDropZoneRect,
  resolveSidebarPinnedGroupReleasePendingDrop,
  resolveSidebarPinnedGroupBottomDropTarget,
  shouldPreferSidebarPinnedGroupBottomDropTarget,
  shouldUseSidebarPinnedDropZoneRelease,
  stabilizeSidebarPinnedGroupDropTarget,
} from '@renderer/features/tabs/lib/sidebar-pinned-section-layout'
import { shouldCommitPinnedTabReorderOnRelease } from '@renderer/features/tabs/groups/tab-groups'
import type {
  SidebarPointerGestureFlowContext,
  SidebarPointerMoveFrame,
} from '@renderer/features/tabs/hooks/sidebar-pointer-gesture-types'
import type { TabSlotEntry } from '@renderer/features/tabs/lib/sidebar-tab-slot-entries'
import {
  resetSidebarTabDragGroupReentryMemory,
  resetSidebarTabDragPinnedPreviewState,
} from '@renderer/features/tabs/lib/sidebar-drag-sessions'
import {
  createSidebarPendingDropProjection,
  createSidebarPinnedTabProjection,
  createSidebarTearoutProjection,
  resolveSidebarProjectionPendingGroupDrop,
  sidebarDragProjectionKey,
  type SidebarDragProjection,
} from '@renderer/features/tabs/lib/sidebar-drag-projection'
import {
  resolveSidebarTabDragProjection,
  withSidebarProjectionTargetRect,
  type SidebarTabDragProjectionResolution,
} from '@renderer/features/tabs/lib/sidebar-drag-projection-resolver'
import type { PreparedSidebarDragPlacementSlot } from '@renderer/features/tabs/lib/sidebar-drag-placement'
import {
  resolveSidebarDragReleasePlan,
} from '@renderer/features/tabs/lib/sidebar-drag-release'
import {
  resolveSidebarPendingDropRequiresStructuralProjection,
  type SidebarPendingGroupDropProjection,
} from '@renderer/features/tabs/lib/sidebar-pending-group-drop'

function summarizeSidebarPendingDrop(
  pending: {
    previewState?: { kind: string } | null
    requiresStructuralProjection?: boolean
    sourceGroupId?: string | null
    tabId: number
    tabIds?: readonly number[]
    targetGroupId: string | null
    targetGroupTabIndex?: number | null
    targetOrderIndex?: number
  } | null,
) {
  return pending
    ? {
        previewKind: pending.previewState?.kind ?? null,
        requiresStructuralProjection: pending.requiresStructuralProjection ?? false,
        sourceGroupId: pending.sourceGroupId ?? null,
        tabId: pending.tabId,
        tabIds: pending.tabIds ?? [pending.tabId],
        targetGroupId: pending.targetGroupId,
        targetGroupTabIndex: pending.targetGroupTabIndex ?? null,
        targetOrderIndex: pending.targetOrderIndex ?? null,
      }
    : null
}

function summarizeSidebarDropTarget(
  dropTarget: {
    orderIndex: number
    targetGroup: { groupId: string; tabIndex?: number } | null
  },
) {
  return {
    orderIndex: dropTarget.orderIndex,
    targetGroupId: dropTarget.targetGroup?.groupId ?? null,
    targetGroupTabIndex: dropTarget.targetGroup?.tabIndex ?? null,
  }
}

function roundDebugPx(value: number) {
  if (!Number.isFinite(value)) return value
  return Math.round(value * 100) / 100
}

function summarizeSidebarPlacementSlot(slot: PreparedSidebarDragPlacementSlot | null) {
  return slot
    ? {
        band: slot.band,
        dropTarget: summarizeSidebarDropTarget(slot.dropTarget),
        fromY: roundDebugPx(slot.fromY),
        key: slot.key,
        placement: slot.placement,
        region: slot.region,
        sampleY: roundDebugPx(slot.sampleY),
        toY: roundDebugPx(slot.toY),
      }
    : null
}

function createSidebarNormalReorderHysteresisSlot(
  orderIndex: number,
): PreparedSidebarDragPlacementSlot {
  return {
    band: 'outside',
    dropTarget: {
      orderIndex,
      targetGroup: null,
    },
    fromY: Number.NEGATIVE_INFINITY,
    key: `normal-hysteresis:${orderIndex}`,
    placement: { kind: 'normal', orderIndex },
    region: { kind: 'outside' },
    sampleY: 0,
    toY: Number.POSITIVE_INFINITY,
  }
}

function createSidebarMembershipBoundaryHysteresisSlot(
  dropTarget: {
    orderIndex: number
    targetGroup: { groupId: string; tabIndex?: number } | null
  },
  isPinnedGroupId: (groupId: string) => boolean,
): PreparedSidebarDragPlacementSlot {
  if (!dropTarget.targetGroup) {
    return createSidebarNormalReorderHysteresisSlot(dropTarget.orderIndex)
  }

  const groupId = dropTarget.targetGroup.groupId
  const tabIndex = dropTarget.targetGroup.tabIndex ?? 0
  const pinned = isPinnedGroupId(groupId)
  return {
    band: 'inside-group-index',
    dropTarget,
    fromY: Number.NEGATIVE_INFINITY,
    key: `membership-boundary-hysteresis:${groupId}:${tabIndex}:${dropTarget.orderIndex}`,
    placement: pinned
      ? { groupId, kind: 'pinned-group', orderIndex: dropTarget.orderIndex, tabIndex }
      : { groupId, kind: 'group', orderIndex: dropTarget.orderIndex, tabIndex },
    region: { groupId, kind: 'inside-group-index', tabIndex },
    sampleY: 0,
    toY: Number.POSITIVE_INFINITY,
  }
}

function summarizeSidebarGroupBoundary(boundary: SidebarGroupBoundary | undefined) {
  return boundary
    ? {
        bottom: boundary.bottom,
        top: boundary.top,
      }
    : null
}

function summarizeClientRect(rect: DOMRect | null) {
  return rect
    ? {
        bottom: Math.round(rect.bottom * 100) / 100,
        height: Math.round(rect.height * 100) / 100,
        left: Math.round(rect.left * 100) / 100,
        right: Math.round(rect.right * 100) / 100,
        top: Math.round(rect.top * 100) / 100,
        width: Math.round(rect.width * 100) / 100,
      }
    : null
}

type SidebarDragBoundaryDebugState = {
  signature: string | null
  transition: Record<string, unknown> | null
}

const sidebarDragBoundaryDebugState = new WeakMap<object, SidebarDragBoundaryDebugState>()

function readSidebarDragBoundaryDebugState(session: object): SidebarDragBoundaryDebugState {
  const existing = sidebarDragBoundaryDebugState.get(session)
  if (existing) return existing
  const created = { signature: null, transition: null }
  sidebarDragBoundaryDebugState.set(session, created)
  return created
}

function resolvePinnedSourceBoundaryExitSlopPx(input: {
  pinnedTabSlotEntriesLength: number
  sourcePinned: boolean
}) {
  return input.sourcePinned && input.pinnedTabSlotEntriesLength === 1
    ? SIDEBAR_PINNED_BOUNDARY_SINGLE_SOURCE_EXIT_SLOP_PX
    : SIDEBAR_PINNED_BOUNDARY_EXIT_SLOP_PX
}

function normalPreviewRectFromPointer(event: SidebarPointerMoveFrame, stripRect: DOMRect | null) {
  if (!stripRect) return null
  const width = Math.max(
    1,
    stripRect.width - SIDEBAR_TAB_GEOMETRY.normalLeftInset - SIDEBAR_TAB_GEOMETRY.normalRightInset,
  )
  const height = SIDEBAR_TAB_GEOMETRY.normalHeight
  return {
    x: Math.round(window.screenX + stripRect.left + SIDEBAR_TAB_GEOMETRY.normalLeftInset),
    y: Math.round(window.screenY + event.clientY - height / 2),
    width: Math.round(width),
    height,
  }
}

function cloneDropZoneRect(
  rect: DOMRect | { bottom: number; left: number; right: number; top: number } | null,
) {
  return rect
    ? {
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        top: rect.top,
      }
    : null
}

function buildPinnedDropOrder(
  pinnedEntries: readonly TabSlotEntry[],
  draggedTabIds: readonly number[],
  insertionIndex: number,
): number[] {
  const draggedTabIdSet = new Set(draggedTabIds)
  const pinnedEntriesWithoutDragged = pinnedEntries.filter((entry) =>
    !entry.leaves.some((leaf) => draggedTabIdSet.has(leaf.tabId)),
  )
  const targetIndex = Math.max(
    0,
    Math.min(pinnedEntriesWithoutDragged.length, Math.floor(insertionIndex)),
  )
  return [
    ...pinnedEntriesWithoutDragged.slice(0, targetIndex)
      .flatMap((entry) => entry.leaves.map((leaf) => leaf.tabId)),
    ...draggedTabIds,
    ...pinnedEntriesWithoutDragged.slice(targetIndex)
      .flatMap((entry) => entry.leaves.map((leaf) => leaf.tabId)),
  ]
}

function getDragSourceSlotEntry(
  session: { sourceSlotEntry: TabSlotEntry | null; tabId: number },
  entries: readonly TabSlotEntry[],
): TabSlotEntry | null {
  return session.sourceSlotEntry ?? entries.find((entry) =>
    entry.leaves.some((leaf) => leaf.tabId === session.tabId),
  ) ?? null
}

function nextDragVisualUpdateVersion(session: { visualUpdateVersion: number }): number {
  session.visualUpdateVersion += 1
  return session.visualUpdateVersion
}

function runSidebarDragVisualFrame(
  context: SidebarPointerGestureFlowContext,
  update: () => void,
) {
  if (context.pointerMoveFrameActiveRef.current) {
    update()
    return
  }
  window.requestAnimationFrame(update)
}

function setSidebarDragProjectionFromPendingDrop(
  session: { dragProjection: SidebarDragProjection | null },
  pendingGroupDrop: SidebarPendingGroupDropProjection,
  options: {
    isPinnedGroupId?: (groupId: string) => boolean
  } = {},
): SidebarDragProjection {
  const projection = createSidebarPendingDropProjection({
    direction: pendingGroupDrop.previewState?.direction,
    isPinnedGroupId: options.isPinnedGroupId,
    pendingGroupDrop,
  })
  session.dragProjection = projection
  return projection
}

function setSidebarDragProjection(
  session: { dragProjection: SidebarDragProjection | null },
  projection: SidebarDragProjection,
): SidebarDragProjection {
  session.dragProjection = projection
  return projection
}

function clearSidebarDragProjection(
  session: { dragProjection: SidebarDragProjection | null },
) {
  session.dragProjection = null
}

function applySidebarDragBoundaryCacheWrites(
  tabId: number,
  resolution: SidebarTabDragProjectionResolution,
  dragBoundaryLineCache: Map<string, number>,
) {
  for (const write of resolution.boundaryCacheWrites) {
    dragBoundaryLineCache.set(`${tabId}:${write.groupId}:${write.side}`, write.value)
  }
}

export function handleSidebarTabPointerMove(
  event: SidebarPointerMoveFrame,
  context: SidebarPointerGestureFlowContext,
): false | void {
  const dragDebugEnabled = isSidebarDragDebugEnabled()
  const {
    allowedCollapsedGroupDropRef,
    beginTabTearOutLift,
    beginTabTearOutPreview,
    cancelTabTearOutPreview,
    clearLocalHoverInsertionState,
    clearSidebarPinnedRuntimePreview,
    clearSidebarRuntimeReorderPreview,
    collapsedGroupDragOpenRef,
    computePinnedGroupPlacementSlot,
    computeSidebarPlacementSlot,
    computeSidebarSlotDropTarget,
    createSidebarDragPreviewSnapshot,
    dragBoundaryLineCacheRef,
    dragSessionRef,
    findCollapsedGroupTitleAtPointer,
    pendingGroupDropRef,
    pinnedTabSlotEntriesLength,
    readPinnedDropGeometryClientRects,
    readPinnedDropInsertionIndex,
    readPinnedPreviewLayout,
    readRendererDragGhost,
    readSidebarDropInsertionIndex,
    readSidebarInsertionSlotScreenRect,
    readSidebarListClientRect,
    readSidebarRuntimePendingDropTargetScreenRect,
    readDragPreviewTargetScreenRect,
    readDraggedTabSlotScreenRect,
    readGroupedDropSlotScreenRect,
    readStableGroupBottomClientY,
    readStableGroupTopClientY,
    resetCollapsedGroupDragOpenDwell,
    returnTabTearOutToDockedReplica,
    scheduleUpdatePreview,
    setActiveTab,
    setDragSourceGroupPlaceholder,
    setDraggingTabId,
    setPinnedDropPreviewIndex,
    setPinnedDropTargetActive,
    setRendererDragGhost,
    setReorderingTabId,
    setTornOutTabId,
    tabElementRefs,
    tabGroupIdByTabIdRef,
    tabGroups,
    tabs,
    tabSlotEntriesRef,
    updatePendingGroupDrop,
    updateSidebarPinnedRuntimePreview,
    updateSidebarRuntimeDragProjectionPreview,
    updateSidebarRuntimeReorderPreview,
    updateTabTearOutPreview,
  } = context
  const current = dragSessionRef.current
  if (!current || event.pointerId !== current.pointerId) {
    return false
  }

  const screenPoint = getScreenPointFromPointer(event)
  const previousClientY = current.latestClientY
  if (event.clientY > previousClientY) {
    current.lastMainAxisDirection = 'down'
  } else if (event.clientY < previousClientY) {
    current.lastMainAxisDirection = 'up'
  }
  current.latestClientY = event.clientY
  current.latestScreenPoint = screenPoint

  const deltaY = event.clientY - current.startY
  const deltaX = event.clientX - current.startX
  // Vertical analog of `tabs-bar.tsx`'s `leftTabBand`. We use the
  // strip's X bounds (sidebar width) rather than the dragged tab's
  // own X bounds because every tab in the strip shares the same X
  // range, and any X-axis exit means tear-out intent regardless of
  // which row the cursor was in at press time.
  const stripRect = readSidebarListClientRect()
  const leftStripBand = stripRect
    ? event.clientX < stripRect.left - TAB_TEAR_OUT_DISTANCE_PX ||
      event.clientX > stripRect.right + TAB_TEAR_OUT_DISTANCE_PX
    : false
  const intendsLift = leftStripBand
  const reorderDistance = current.sourcePinned
    ? Math.hypot(deltaX, deltaY)
    : Math.abs(deltaY)
  const reorderThreshold = current.sourcePinned
    ? PINNED_TAB_REORDER_DISTANCE_PX
    : TAB_REORDER_DISTANCE_PX
  const intendsReorder = !leftStripBand && reorderDistance >= reorderThreshold
  if (current.dragStage === 'pressed') {
    if (current.previewBeginInFlight || (!intendsLift && !intendsReorder)) {
      return
    }
  }
  const dragRuntime = getOrPrepareSidebarDragRuntime(current, tabs, tabGroups)
  const {
    boundaryRect: pinnedBoundaryRect,
    dropZoneRect: pinnedDropZoneRect,
    groupDropZoneRect: livePinnedGroupDropZoneRect,
  } = readPinnedDropGeometryClientRects()
  const pinnedBoundary = pinnedBoundaryRect
    ? {
        left: pinnedBoundaryRect.left,
        right: pinnedBoundaryRect.right,
        y: pinnedBoundaryRect.top,
      }
    : null
  if (!current.pinnedGroupDropZoneRect && livePinnedGroupDropZoneRect) {
    current.pinnedGroupDropZoneRect = cloneDropZoneRect(livePinnedGroupDropZoneRect)
  }
  const pointer = { clientX: event.clientX, clientY: event.clientY }
  const activePendingGroupDrop = pendingGroupDropRef.current?.tabId === current.tabId
    ? pendingGroupDropRef.current
    : null
  const sourcePinnedGroup =
    isPreparedSidebarDragGroupPinned(dragRuntime, current.sourceGroupId)
  const pendingTargetGroupId = activePendingGroupDrop
    ? activePendingGroupDrop.targetGroupId
    : current.sourceGroupId
  const pinnedGroupDropZoneRect = resolveSidebarPinnedGroupInteractionDropZoneRect({
    frozenRect: current.pinnedGroupDropZoneRect,
    liveRect: livePinnedGroupDropZoneRect,
    pendingTargetGroupId,
    sourcePinnedGroup,
  })
  const pendingPinnedGroupMembership =
    activePendingGroupDrop?.targetGroupId &&
    isPreparedSidebarDragGroupPinned(dragRuntime, activePendingGroupDrop.targetGroupId)
      ? activePendingGroupDrop
      : null
  const sourcePinnedGroupExitActive = isSidebarPinnedGroupSourceExitActive(
    {
      clientX: event.clientX,
      direction: current.lastMainAxisDirection,
      pointerY: event.clientY,
      sourcePinnedGroup,
    },
    pinnedGroupDropZoneRect,
  )
  const pointerInPinnedDropZone = isClientPointInsideSidebarPinnedDropZone(
    pointer,
    pinnedDropZoneRect,
  )
  const pointerInPinnedDropZoneExitBuffer = isClientPointInsideSidebarPinnedDropZone(
    pointer,
    pinnedDropZoneRect,
    SIDEBAR_PINNED_DROP_ZONE_EXIT_SLOP_PX,
  )
  const pointerInPinnedGroupDropZone =
    !sourcePinnedGroupExitActive &&
    isClientPointInsideSidebarPinnedDropZone(
      pointer,
      pinnedGroupDropZoneRect,
      pendingPinnedGroupMembership && !sourcePinnedGroup
        ? SIDEBAR_PINNED_GROUP_DROP_ZONE_EXIT_SLOP_PX
        : 0,
    )
  const pointerInPinnedGroupDropZoneCore = isClientPointInsideSidebarPinnedDropZone(
    pointer,
    pinnedGroupDropZoneRect,
    0,
  )
  const sourceGrabOffsetY = current.startY - current.tabRect.top
  const projectedSourceTop = event.clientY - sourceGrabOffsetY
  const projectedSourceCenterY = projectedSourceTop + current.tabRect.height / 2
  const draggedLeadingEdgeInPinnedDropZoneExitBuffer = isSidebarPinnedDropLeadingEdgeActive(
    {
      clientX: event.clientX,
      direction: current.lastMainAxisDirection,
      leadingEdgeY: projectedSourceTop,
    },
    pinnedDropZoneRect,
    SIDEBAR_PINNED_DROP_ZONE_EXIT_SLOP_PX,
  )
  const normalTabPinnedEntryActive =
    !current.sourcePinned &&
    pinnedBoundary !== null &&
    event.clientX >= pinnedBoundary.left &&
    event.clientX <= pinnedBoundary.right &&
    projectedSourceCenterY <= pinnedBoundary.y
  const normalTabPinnedRetainActive =
    !current.sourcePinned &&
    pinnedBoundary !== null &&
    event.clientX >= pinnedBoundary.left &&
    event.clientX <= pinnedBoundary.right &&
    projectedSourceCenterY <= pinnedBoundary.y + SIDEBAR_PINNED_BOUNDARY_NORMAL_TAB_EXIT_SLOP_PX
  const sourcePinnedBoundaryExitSlopPx = resolvePinnedSourceBoundaryExitSlopPx({
    pinnedTabSlotEntriesLength,
    sourcePinned: current.sourcePinned,
  })
  const pinnedDropSurfaceEntered =
    !leftStripBand &&
    (current.sourcePinned
      ? (
          isSidebarPinnedBoundaryActive(
            {
              clientX: event.clientX,
              leadingEdgeY: projectedSourceTop,
              pointerY: event.clientY,
              sourcePinned: current.sourcePinned,
            },
            pinnedBoundary,
          ) ||
          pointerInPinnedDropZone
        )
      : normalTabPinnedEntryActive) &&
    !pointerInPinnedGroupDropZone
  const pinnedDropSurfaceRetained =
    current.pinnedDropSurfaceLatched &&
    !leftStripBand &&
    (current.sourcePinned
      ? (pinnedBoundary
          ? isSidebarPinnedBoundaryActive(
            {
              clientX: event.clientX,
              leadingEdgeY: projectedSourceTop,
              pointerY: event.clientY,
              sourcePinned: current.sourcePinned,
            },
            pinnedBoundary,
            sourcePinnedBoundaryExitSlopPx,
          )
          : pointerInPinnedDropZoneExitBuffer)
      : (normalTabPinnedRetainActive || (
          pinnedBoundary === null &&
          draggedLeadingEdgeInPinnedDropZoneExitBuffer
        ))) &&
    !pointerInPinnedGroupDropZone
  const wasPinnedDropSurfaceActive = current.pinnedDropSurfaceLatched
  const pinnedDropSurfaceActive = pinnedDropSurfaceEntered || pinnedDropSurfaceRetained
  current.pinnedDropSurfaceLatched = pinnedDropSurfaceActive
  if (pinnedDropSurfaceActive && !wasPinnedDropSurfaceActive) {
    markSidebarDragFrameBenchmarkPinnedSurfaceEntered()
  } else if (!pinnedDropSurfaceActive && wasPinnedDropSurfaceActive) {
    markSidebarDragFrameBenchmarkPinnedSurfaceExited()
  }
  if (pinnedDropSurfaceActive !== wasPinnedDropSurfaceActive) {
    setPinnedDropTargetActive(pinnedDropSurfaceActive)
    if (dragDebugEnabled) {
      logSidebarDragDebug('pinned-drag:surface-change', {
        draggedLeadingEdgeInPinnedDropZoneExitBuffer,
        leftStripBand,
        normalTabPinnedEntryActive,
        normalTabPinnedRetainActive,
        pinnedBoundary,
        pinnedBoundaryRect: summarizeClientRect(pinnedBoundaryRect),
        pinnedDropSurfaceActive,
        pinnedDropSurfaceEntered,
        pinnedDropSurfaceRetained,
        pinnedDropZoneRect: summarizeClientRect(pinnedDropZoneRect),
        pointer: { x: event.clientX, y: event.clientY },
        pointerInPinnedDropZone,
        pointerInPinnedDropZoneExitBuffer,
        pointerInPinnedGroupDropZone,
        projectedSourceCenterY,
        projectedSourceTop,
        sourceGrabOffsetY,
        sourcePinnedBoundaryExitSlopPx,
        sourcePinned: current.sourcePinned,
        tabId: current.tabId,
        wasPinnedDropSurfaceActive,
      })
    }
  }
  if (dragDebugEnabled) {
    logSidebarDragDebug('move:zones', {
      cachedPinnedGroupDrop: summarizeSidebarPendingDrop(current.lastPinnedGroupPendingDrop),
      draggedLeadingEdgeInPinnedDropZoneExitBuffer,
      direction: current.lastMainAxisDirection,
      dragStage: current.dragStage,
      leftStripBand,
      normalTabPinnedEntryActive,
      normalTabPinnedRetainActive,
      pendingGroupDrop: summarizeSidebarPendingDrop(pendingGroupDropRef.current),
      pinnedBoundary,
      pinnedBoundaryRect: summarizeClientRect(pinnedBoundaryRect),
      pinnedDropSurfaceActive,
      pinnedDropSurfaceEntered,
      pinnedDropSurfaceRetained,
      pinnedDropZoneRect: summarizeClientRect(pinnedDropZoneRect),
      pointer: { x: event.clientX, y: event.clientY },
      pointerInPinnedDropZone,
      pointerInPinnedDropZoneExitBuffer,
      pointerInPinnedGroupDropZone,
      pointerInPinnedGroupDropZoneCore,
      projectedSourceCenterY,
      projectedSourceTop,
      sourceGroupId: current.sourceGroupId,
      sourceGrabOffsetY,
      sourcePinnedBoundaryExitSlopPx,
      sourcePinned: current.sourcePinned,
      tabId: current.tabId,
    })
  }
  if (!pinnedDropSurfaceActive) {
    if (
      current.pinnedDropIndex !== null ||
      current.sourceOrderRestoredForPinnedPreview
    ) {
      setPinnedDropPreviewIndex(null)
      clearSidebarPinnedRuntimePreview()
    }
    resetSidebarTabDragPinnedPreviewState(current)
    if (current.dragProjection?.placement.kind === 'pinned-tab') {
      clearSidebarDragProjection(current)
    }
  }

  // ----- Already lifting: standard tear-out follow behaviour -----
  if (current.dragStage === 'lifting' && current.previewSessionId) {
    if (!leftStripBand) {
      current.dragStage = 'reordering'
      setTornOutTabId(null)
      setReorderingTabId(current.tabId)
      const draggedSlotRect = readDraggedTabSlotScreenRect(current.tabId)
      const clientRect = draggedSlotRect
        ? screenRectToClientRect(draggedSlotRect)
        : {
            height: Math.round(current.tabRect.height),
            width: Math.round(current.tabRect.width),
            x: Math.round(current.tabRect.left),
            y: Math.round(current.tabRect.top),
          }
      const ghostEntry = getDragSourceSlotEntry(current, tabSlotEntriesRef.current)
      if (ghostEntry) {
        const grabOffsetY = current.startY - current.tabRect.top
        setRendererDragGhost({
          entry: ghostEntry,
          grabOffsetY,
          height: Math.round(clientRect.height),
          left: Math.round(clientRect.x),
          shape: tabGroupIdByTabIdRef.current.get(current.tabId) ? 'grouped' : 'normal',
          tabId: current.tabId,
          top: Math.round(event.clientY - grabOffsetY),
          width: Math.round(clientRect.width),
        })
      }
      void returnTabTearOutToDockedReplica(current.previewSessionId, screenPoint, {
        alphaOverride: 0,
      }).catch((error) => {
        console.error('[browser-shell] failed to return tab tear-out to docked replica', error)
      })
      return
    }
    scheduleUpdatePreview(current.previewSessionId, screenPoint, { phase: 'lifting' })
    return
  }

  // ----- Reordering: in-strip drag, renderer-owned visually until lift-out -----
  if (current.dragStage === 'reordering') {
    if (current.previewSessionId && current.handoffPending) {
      // The native panel was created at the source row. Do not let it
      // follow the cursor until React has hidden the source row, or the
      // two visual owners separate and create a flash.
      return
    }
    if (leftStripBand) {
      current.dragProjection = createSidebarTearoutProjection()
      resetSidebarTabDragGroupReentryMemory(current, dragBoundaryLineCacheRef.current)
      clearLocalHoverInsertionState()
      updatePendingGroupDrop(null)
      clearSidebarRuntimeReorderPreview()
      clearSidebarPinnedRuntimePreview()
      current.lastPinnedGroupPendingDrop = null
      if (!current.previewSessionId) {
        if (current.previewBeginInFlight) {
          current.dragStage = 'lifting'
          setRendererDragGhost(null)
          setReorderingTabId(null)
          setTornOutTabId(current.tabId)
          return
        }
        current.previewBeginInFlight = true
        const ghost = readRendererDragGhost()
        const liftRect = ghost
          ? getScreenRect(new DOMRect(ghost.left, ghost.top, ghost.width, ghost.height))
          : getScreenRect(current.tabRect)
        void createSidebarDragPreviewSnapshot(current.tabId, ghost?.shape ?? 'normal', liftRect)
          .catch(() => undefined)
          .then((tabSnapshotDataUrl) => (
            tabSnapshotDataUrl ??
            captureTabElementDataUrl(tabElementRefs.current.get(current.tabId) ?? null, liftRect)
          ))
          .then((tabSnapshotDataUrl) => beginTabTearOutPreview(current.tabId, screenPoint, liftRect, {
            initialPhase: 'lifting',
            orientation: 'vertical',
            tabSnapshotDataUrl,
          }))
          .then((result) => {
            const latest = dragSessionRef.current
            if (!latest || latest.pointerId !== current.pointerId) {
              if (result?.previewSessionId) {
                void cancelTabTearOutPreview(result.previewSessionId, { mode: 'discard' })
              }
              return
            }
            latest.previewBeginInFlight = false
            if (!result) return
            latest.previewSessionId = result.previewSessionId
            latest.dragStage = 'lifting'
            setRendererDragGhost(null)
            setReorderingTabId(null)
            setTornOutTabId(latest.tabId)
            void beginTabTearOutLift(result.previewSessionId).catch((error) => {
              console.error('[browser-shell] failed to begin tab tear-out lift', error)
            })
            scheduleUpdatePreview(result.previewSessionId, latest.latestScreenPoint, { phase: 'lifting' })
          })
          .catch((error) => {
            const latest = dragSessionRef.current
            if (latest && latest.pointerId === current.pointerId) {
              latest.previewBeginInFlight = false
            }
            console.error('[browser-shell] failed to begin tab tear-out preview', error)
          })
        return
      }
      current.dragStage = 'lifting'
      setRendererDragGhost(null)
      setReorderingTabId(null)
      setTornOutTabId(current.tabId)
      void beginTabTearOutLift(current.previewSessionId).catch((error) => {
        console.error('[browser-shell] failed to begin tab tear-out lift', error)
      })
      scheduleUpdatePreview(current.previewSessionId, screenPoint, {
        alphaOverride: 1,
        phase: 'lifting',
      })
      return
    }
    if (pinnedDropSurfaceActive) {
      resetSidebarTabDragGroupReentryMemory(current, dragBoundaryLineCacheRef.current)
      resetCollapsedGroupDragOpenDwell()
      clearLocalHoverInsertionState()
      current.visitedPinnedDropSurface = true
      current.normalDropAcceptedClientY = null
      current.normalDropAcceptedTargetResolveDirection = null
      current.normalDropOrderIndex = null
      current.lastPinnedGroupPendingDrop = null
      updatePendingGroupDrop(null)
      clearSidebarRuntimeReorderPreview()
      if (
        !current.sourcePinned &&
        current.sourceTabOrderIndex !== null &&
        !current.sourceOrderRestoredForPinnedPreview
      ) {
        current.normalDropAcceptedClientY = event.clientY
        current.normalDropOrderIndex = current.sourceTabOrderIndex
        current.sourceOrderRestoredForPinnedPreview = true
      }
      const targetPreviewShape: SidebarTabPreviewShape = 'pinned'
      const pinnedPreviewLayout = readPinnedPreviewLayout(
        { clientX: event.clientX, clientY: event.clientY },
        { sourcePinned: current.sourcePinned, zoneRect: pinnedDropZoneRect },
      )
      const pinnedDropIndex = pinnedPreviewLayout?.index ?? null
      current.dragProjection = createSidebarPinnedTabProjection({
        targetIndex: pinnedDropIndex,
      })
      const usedPinnedRuntimePreview =
        pinnedDropIndex !== null &&
        updateSidebarPinnedRuntimePreview({
          draggedTabId: current.tabId,
          sourcePinned: current.sourcePinned,
          targetIndex: pinnedDropIndex,
        })
      if (dragDebugEnabled) {
        logSidebarDragDebug('pinned-drag:preview', {
          currentPinnedDropIndex: current.pinnedDropIndex,
          pinnedDropIndex,
          pinnedDropSurfaceActive,
          pinnedPreviewLayout: pinnedPreviewLayout
            ? {
                index: pinnedPreviewLayout.index,
                rect: pinnedPreviewLayout.rect,
              }
            : null,
          pointer: { x: event.clientX, y: event.clientY },
          sourcePinned: current.sourcePinned,
          tabId: current.tabId,
          usedPinnedRuntimePreview,
        })
      }
      if (usedPinnedRuntimePreview) {
        if (current.pinnedDropIndex !== pinnedDropIndex) {
          setPinnedDropPreviewIndex(null)
        }
      } else {
        clearSidebarPinnedRuntimePreview()
        if (current.pinnedDropIndex !== pinnedDropIndex) {
          if (pinnedDropIndex !== null) {
            markSidebarDragFrameBenchmarkReactFallbackRequest(pinnedDropIndex)
          }
          setPinnedDropPreviewIndex(pinnedDropIndex)
        }
      }
      if (
        current.pinnedDropIndex !== null &&
        pinnedDropIndex !== null &&
        current.pinnedDropIndex !== pinnedDropIndex
      ) {
        window.browserShell.performTearOutHapticFeedback('alignment')
      }
      current.pinnedDropIndex = pinnedDropIndex
      const targetRect = pinnedPreviewLayout?.rect ?? null
      const visualUpdateVersion = nextDragVisualUpdateVersion(current)
      runSidebarDragVisualFrame(context, () => {
        const activeSession = dragSessionRef.current
        if (
          !activeSession ||
          activeSession.previewSessionId !== current.previewSessionId ||
          activeSession.visualUpdateVersion !== visualUpdateVersion
        ) return
        if (!targetRect) return

        const clientRect = screenRectToClientRect(targetRect)
        const ghostEntry = getDragSourceSlotEntry(current, tabSlotEntriesRef.current)
        if (ghostEntry) {
          const grabOffsetY =
            targetPreviewShape === 'pinned'
              ? clientRect.height / 2
              : readRendererDragGhost()?.grabOffsetY ?? current.startY - current.tabRect.top
          const ghostLeft =
            targetPreviewShape === 'pinned'
              ? Math.round(event.clientX - clientRect.width / 2)
              : clientRect.x
          setRendererDragGhost({
            entry: ghostEntry,
            grabOffsetY,
            height: clientRect.height,
            left: ghostLeft,
            shape: targetPreviewShape,
            tabId: current.tabId,
            top: event.clientY - grabOffsetY,
            width: clientRect.width,
          })
        }
        if (!current.previewSessionId) {
          return
        }

        const targetWidth = Math.round(targetRect.width)
        const shouldRefreshSnapshot =
          activeSession.previewSnapshotShape !== targetPreviewShape ||
          activeSession.previewSnapshotWidth !== targetWidth
        const sendPreviewUpdate = (tabSnapshotDataUrl?: string) => {
          const latestSession = dragSessionRef.current
          if (!latestSession || latestSession.previewSessionId !== current.previewSessionId) return
          const previewSessionId = current.previewSessionId
          if (!previewSessionId) return
          latestSession.previewSnapshotShape = targetPreviewShape
          latestSession.previewSnapshotWidth = targetWidth
          scheduleUpdatePreview(previewSessionId, screenPoint, {
            alphaOverride: 0,
            phase: 'reordering',
            tabRect: targetRect,
            tabSnapshotDataUrl,
          })
        }
        if (!shouldRefreshSnapshot) {
          sendPreviewUpdate()
          return
        }
        void createSidebarDragPreviewSnapshot(current.tabId, targetPreviewShape, targetRect)
          .then((tabSnapshotDataUrl) => {
            sendPreviewUpdate(tabSnapshotDataUrl)
          })
          .catch(() => {
            sendPreviewUpdate()
          })
      })
      return
    }

    if (pointerInPinnedGroupDropZone && !leftStripBand) {
      resetSidebarTabDragGroupReentryMemory(current, dragBoundaryLineCacheRef.current)
      resetCollapsedGroupDragOpenDwell()
      clearLocalHoverInsertionState()
      current.normalDropAcceptedClientY = null
      current.normalDropAcceptedTargetResolveDirection = null
      current.normalDropOrderIndex = null
      current.pinnedDropIndex = null
      setPinnedDropPreviewIndex(null)
      clearSidebarPinnedRuntimePreview()
      setPinnedDropTargetActive(false)

      const draggedSlotEntry = getDragSourceSlotEntry(current, tabSlotEntriesRef.current)
      if (!draggedSlotEntry) return

      const draggedTabIds = current.draggedTabIds
      const pendingMembership = pendingGroupDropRef.current?.tabId === current.tabId
        ? pendingGroupDropRef.current
        : null
      const currentGroupId = tabGroupIdByTabIdRef.current.get(current.tabId) ?? null
      const effectiveCurrentGroupId = pendingMembership
        ? pendingMembership.targetGroupId
        : currentGroupId
      const rawPlacementSlot = computePinnedGroupPlacementSlot(event.clientY, draggedTabIds, {
        allowedCollapsedGroupId: allowedCollapsedGroupDropRef.current,
        bottomExitBufferPx: TAB_GROUP_BOTTOM_EXIT_BUFFER_PX,
        bottomExitGroupId: effectiveCurrentGroupId,
        draggedSlotBoundaryOffsetPx: TAB_GROUP_DRAGGED_SLOT_BOUNDARY_OFFSET_PX,
        groupTitleTopEntryInsetPx: TAB_GROUP_TOP_ENTRY_CENTER_INSET_PX,
      })
      const rawDropTarget = rawPlacementSlot.dropTarget
      let dropTarget = resolveSidebarPinnedGroupBottomDropTarget({
        dropTarget: rawDropTarget,
        pinnedGroupDropZoneRect,
        preferBottomDropTarget: shouldPreferSidebarPinnedGroupBottomDropTarget({
          direction: current.lastMainAxisDirection,
          pendingTargetGroupId: pendingMembership?.targetGroupId ?? null,
          sourcePinned: current.sourcePinned,
          sourcePinnedGroup,
        }),
        pointerClientY: event.clientY,
        tabGroups,
      })
      dropTarget = stabilizeSidebarPinnedGroupDropTarget({
        direction: current.lastMainAxisDirection,
        dropTarget,
        isPinnedGroupId: (groupId) => isPreparedSidebarDragGroupPinned(dragRuntime, groupId),
        pendingMembership,
        pointerClientY: event.clientY,
        preservePendingTarget: !pointerInPinnedGroupDropZoneCore,
        readGroupedDropSlotClientRect: (groupId, tabIndex) => {
          const rect = readGroupedDropSlotScreenRect(groupId, tabIndex)
          return rect ? screenRectToClientRect(rect) : null
        },
      })
      const targetGroupId = dropTarget.targetGroup?.groupId ?? null
      if (!targetGroupId) {
        if (dragDebugEnabled) {
          logSidebarDragDebug('move:pinned-group-target:null', {
            cachedPinnedGroupDropBefore: summarizeSidebarPendingDrop(current.lastPinnedGroupPendingDrop),
            dropTarget,
            pendingGroupDrop: summarizeSidebarPendingDrop(pendingGroupDropRef.current),
            pointer: { x: event.clientX, y: event.clientY },
            rawDropTarget,
            tabId: current.tabId,
          })
        }
        current.lastPinnedGroupPendingDrop = null
        clearSidebarDragProjection(current)
        updatePendingGroupDrop(null)
        clearSidebarRuntimeReorderPreview()
        return
      }

      const targetGroupTabIndex = dropTarget.targetGroup?.tabIndex ?? 0
      const sourceGroupId = current.sourcePinned ? null : current.sourceGroupId
      const targetRect =
        readGroupedDropSlotScreenRect(targetGroupId, targetGroupTabIndex) ??
        readSidebarInsertionSlotScreenRect(0, 'grouped') ??
        normalPreviewRectFromPointer(event, stripRect)
      const canonicalTarget = createSidebarCanonicalDragTarget({
        dropTarget,
        previewState: {
          direction: current.lastMainAxisDirection,
          kind: 'insideGroup',
          sourceGroupId,
          targetGroupId,
          targetGroupTabIndex,
          targetOrderIndex: dropTarget.orderIndex,
        },
        sourceGroupId,
        tabId: current.tabId,
        tabIds: draggedTabIds,
      })
      const previousPendingGroupDrop = pendingGroupDropRef.current
      const nextPendingGroupDrop = {
        ...canonicalTarget.pendingGroupDrop,
        requiresStructuralProjection: resolveSidebarPendingDropRequiresStructuralProjection({
          previousPendingGroupDrop,
          sourceGroupId,
          targetGroupId,
        }),
        targetRect,
      }
      current.lastPinnedGroupPendingDrop = nextPendingGroupDrop
      const projection = setSidebarDragProjectionFromPendingDrop(current, nextPendingGroupDrop, {
        isPinnedGroupId: (groupId) => isPreparedSidebarDragGroupPinned(dragRuntime, groupId),
      })
      if (dragDebugEnabled) {
        logSidebarDragDebug('move:pinned-group-target', {
          dropTarget,
          nextPendingGroupDrop: summarizeSidebarPendingDrop(nextPendingGroupDrop),
          pendingMembership: summarizeSidebarPendingDrop(pendingMembership),
          pointer: { x: event.clientX, y: event.clientY },
          pointerInPinnedGroupDropZoneCore,
          previousPendingGroupDrop: summarizeSidebarPendingDrop(previousPendingGroupDrop),
          preservePendingTarget: !pointerInPinnedGroupDropZoneCore,
          projectionKey: sidebarDragProjectionKey(projection),
          rawDropTarget,
          sourceGroupId,
          targetGroupId,
          targetGroupPinned: isPreparedSidebarDragGroupPinned(dragRuntime, targetGroupId),
          targetGroupTabIndex,
          tabId: current.tabId,
        })
      }
      if (!updateSidebarRuntimeReorderPreview(nextPendingGroupDrop)) {
        updatePendingGroupDrop(nextPendingGroupDrop)
      }
      if (
        previousPendingGroupDrop?.tabId !== current.tabId ||
        previousPendingGroupDrop.targetOrderIndex !== dropTarget.orderIndex ||
        previousPendingGroupDrop.targetGroupId !== targetGroupId ||
        previousPendingGroupDrop.targetGroupTabIndex !== targetGroupTabIndex
      ) {
        window.browserShell.performTearOutHapticFeedback('alignment')
      }

      const visualUpdateVersion = nextDragVisualUpdateVersion(current)
      runSidebarDragVisualFrame(context, () => {
        const activeSession = dragSessionRef.current
        if (
          !activeSession ||
          activeSession.previewSessionId !== current.previewSessionId ||
          activeSession.visualUpdateVersion !== visualUpdateVersion
        ) return
        const previewTargetRect = readDragPreviewTargetScreenRect(current.tabId) ?? targetRect
        if (!previewTargetRect) return

        const clientRect = screenRectToClientRect(previewTargetRect)
        const grabOffsetY = readRendererDragGhost()?.grabOffsetY ?? current.startY - current.tabRect.top
        setRendererDragGhost({
          entry: draggedSlotEntry,
          grabOffsetY,
          height: clientRect.height,
          left: clientRect.x,
          shape: 'grouped',
          tabId: current.tabId,
          top: event.clientY - grabOffsetY,
          width: clientRect.width,
        })
        if (!current.previewSessionId) {
          return
        }

        const targetWidth = Math.round(previewTargetRect.width)
        const shouldRefreshSnapshot =
          activeSession.previewSnapshotShape !== 'grouped' ||
          activeSession.previewSnapshotWidth !== targetWidth
        const sendPreviewUpdate = (tabSnapshotDataUrl?: string) => {
          const latestSession = dragSessionRef.current
          if (!latestSession || latestSession.previewSessionId !== current.previewSessionId) return
          const previewSessionId = current.previewSessionId
          if (!previewSessionId) return
          latestSession.previewSnapshotShape = 'grouped'
          latestSession.previewSnapshotWidth = targetWidth
          scheduleUpdatePreview(previewSessionId, screenPoint, {
            alphaOverride: 0,
            phase: 'reordering',
            tabRect: previewTargetRect,
            tabSnapshotDataUrl,
          })
        }
        if (!shouldRefreshSnapshot) {
          sendPreviewUpdate()
          return
        }
        void createSidebarDragPreviewSnapshot(current.tabId, 'grouped', previewTargetRect)
          .then((tabSnapshotDataUrl) => {
            sendPreviewUpdate(tabSnapshotDataUrl)
          })
          .catch(() => {
            sendPreviewUpdate()
          })
      })
      return
    }

    if (current.sourcePinned) {
      resetCollapsedGroupDragOpenDwell()
      const draggedSlotEntry = getDragSourceSlotEntry(current, tabSlotEntriesRef.current)
      if (!draggedSlotEntry) return

      const grabOffsetY = readRendererDragGhost()?.grabOffsetY ?? current.startY - current.tabRect.top
      const projectedDraggedTabTop = event.clientY - grabOffsetY
      const projectedDraggedTabCenter = resolvePinnedSourceNormalHitTestY({
        projectedDraggedTabHeight: SIDEBAR_TAB_GEOMETRY.normalHeight,
        projectedDraggedTabTop,
      })
      const projectedDraggedTabBottom = projectedDraggedTabTop + SIDEBAR_TAB_GEOMETRY.normalHeight
      const normalFrameTabIds = dragRuntime.normalFrameTabIds
      const pendingDwellDrop = pendingGroupDropRef.current
      const pendingMembership = pendingDwellDrop?.tabId === current.tabId
        ? pendingDwellDrop
        : null
      const effectiveCurrentInsertIndex =
        pendingMembership?.targetOrderIndex ??
        current.normalDropOrderIndex ??
        0
      const measuredPlacementSlot = computeSidebarPlacementSlot(projectedDraggedTabCenter, current.draggedTabIds, {
        allowedCollapsedGroupId: allowedCollapsedGroupDropRef.current,
        bottomExitBufferPx: TAB_GROUP_BOTTOM_EXIT_BUFFER_PX,
        bottomExitGroupId: pendingMembership ? pendingMembership.targetGroupId : null,
        draggedSlotBoundaryOffsetPx: TAB_GROUP_DRAGGED_SLOT_BOUNDARY_OFFSET_PX,
        groupTitleTopEntryInsetPx: TAB_GROUP_TOP_ENTRY_CENTER_INSET_PX,
      })
      const measuredDropTarget = measuredPlacementSlot.dropTarget
      const candidateDropTarget = resolvePinnedSourceNormalDropTarget({
        dropTarget: measuredDropTarget,
        tabGroups,
        tabOrder: normalFrameTabIds,
      })
      const acceptedTarget = resolveSidebarGroupAcceptedTargetReorder({
        acceptedClientY: current.normalDropAcceptedClientY,
        acceptedTargetIndex: current.normalDropOrderIndex,
        acceptedTargetResolveDirection: current.normalDropAcceptedTargetResolveDirection,
        candidateTargetIndex: candidateDropTarget.orderIndex,
        pointerClientY: event.clientY,
        reverseHysteresisPx: TAB_REORDER_REVERSE_HYSTERESIS_PX,
        sourceOrderIndex: null,
      })
      const acceptedDropTarget = {
        orderIndex: acceptedTarget.targetIndex,
        targetGroup: null,
      }
      const acceptedPlacementSlot = createSidebarNormalReorderHysteresisSlot(
        acceptedDropTarget.orderIndex,
      )
      const acceptedResolveDirection = current.normalDropOrderIndex === null
        ? current.lastMainAxisDirection
        : acceptedDropTarget.orderIndex < current.normalDropOrderIndex
          ? 'up'
          : acceptedDropTarget.orderIndex > current.normalDropOrderIndex
            ? 'down'
            : current.normalDropAcceptedTargetResolveDirection ?? current.lastMainAxisDirection
      const previousPendingGroupDrop = pendingGroupDropRef.current
      const resolution = resolveSidebarTabDragProjection({
        currentGroupId: null,
        currentGroupIndex: null,
        currentInsertIndex: effectiveCurrentInsertIndex,
        direction: current.lastMainAxisDirection,
        draggedTabIds: current.draggedTabIds,
        effectiveCurrentGroupId: null,
        effectiveCurrentGroupTabIndex: null,
        geometry: {
          groupBoundaries: new Map(),
          projectedDraggedTabBottom,
          projectedDraggedTabCenter,
          projectedDraggedTabTop,
        },
        isPinnedGroupId: (groupId) => isPreparedSidebarDragGroupPinned(dragRuntime, groupId),
        leadingEdgeDropTarget: acceptedDropTarget,
        leadingEdgePlacementSlot: acceptedPlacementSlot,
        lookup: dragRuntime,
        memory: {
          lastExitedGroupDirection: current.lastExitedGroupDirection,
          lastExitedGroupId: current.lastExitedGroupId,
        },
        pendingMembership,
        policy: SIDEBAR_DRAG_POLICY,
        previousPendingGroupDrop,
        rawDropTarget: acceptedDropTarget,
        rawPlacementSlot: acceptedPlacementSlot,
        sourceGroupId: null,
        sourceTabOrderIndex: null,
        tabGroups,
        tabId: current.tabId,
        tabOrder: normalFrameTabIds,
      })
      current.lastExitedGroupId = resolution.memory.lastExitedGroupId
      current.lastExitedGroupDirection = resolution.memory.lastExitedGroupDirection
      applySidebarDragBoundaryCacheWrites(current.tabId, resolution, dragBoundaryLineCacheRef.current)
      const dropTarget = resolution.dropTarget
      const targetGroupId = resolution.targetGroupId
      const targetGroupTabIndex = resolution.targetGroupTabIndex
      const targetPreviewShape = resolution.targetPreviewShape
      const groupChanged = resolution.groupChanged
      const orderChanged = resolution.orderChanged
      const insertionIndex = readSidebarDropInsertionIndex(
        dropTarget.orderIndex,
        dropTarget.targetGroup,
      ) ?? 0
      const insertionRect = readSidebarInsertionSlotScreenRect(insertionIndex, targetPreviewShape)

      const targetRect =
        readSidebarRuntimePendingDropTargetScreenRect(
          resolution.pendingGroupDrop,
          targetPreviewShape,
        ) ??
        (targetGroupId
          ? readGroupedDropSlotScreenRect(targetGroupId, targetGroupTabIndex ?? 0) ?? insertionRect
          : insertionRect ?? normalPreviewRectFromPointer(event, stripRect))
      const finalResolution = withSidebarProjectionTargetRect(resolution, targetRect)
      const nextPendingGroupDrop = finalResolution.pendingGroupDrop
      const projection = setSidebarDragProjection(current, finalResolution.projection)
      current.lastPinnedGroupPendingDrop = null
      if (!acceptedTarget.held && current.normalDropOrderIndex !== dropTarget.orderIndex) {
        current.normalDropAcceptedClientY = event.clientY
        current.normalDropAcceptedTargetResolveDirection = acceptedResolveDirection
        current.normalDropOrderIndex = dropTarget.orderIndex
      }
      if (!pendingMembership || orderChanged || groupChanged) {
        if (!updateSidebarRuntimeDragProjectionPreview(projection)) {
          updatePendingGroupDrop(nextPendingGroupDrop)
        }
      }
      if (
        previousPendingGroupDrop?.tabId !== current.tabId ||
        previousPendingGroupDrop.targetOrderIndex !== dropTarget.orderIndex ||
        previousPendingGroupDrop.targetGroupId !== targetGroupId ||
        previousPendingGroupDrop.targetGroupTabIndex !== targetGroupTabIndex
      ) {
        current.lastAlignmentHapticKey = projection.hapticKey
        window.browserShell.performTearOutHapticFeedback('alignment')
      }

      const visualUpdateVersion = nextDragVisualUpdateVersion(current)
      runSidebarDragVisualFrame(context, () => {
        const activeSession = dragSessionRef.current
        if (
          !activeSession ||
          activeSession.previewSessionId !== current.previewSessionId ||
          activeSession.visualUpdateVersion !== visualUpdateVersion
        ) return
        if (!targetRect) return

        const clientRect = screenRectToClientRect(targetRect)
        setRendererDragGhost({
          entry: draggedSlotEntry,
          grabOffsetY,
          height: clientRect.height,
          left: clientRect.x,
          shape: targetPreviewShape,
          tabId: current.tabId,
          top: event.clientY - grabOffsetY,
          width: clientRect.width,
        })
        if (!current.previewSessionId) {
          return
        }

        const targetWidth = Math.round(targetRect.width)
        const shouldRefreshSnapshot =
          activeSession.previewSnapshotShape !== targetPreviewShape ||
          activeSession.previewSnapshotWidth !== targetWidth
        const sendPreviewUpdate = (tabSnapshotDataUrl?: string) => {
          const latestSession = dragSessionRef.current
          if (!latestSession || latestSession.previewSessionId !== current.previewSessionId) return
          const previewSessionId = current.previewSessionId
          if (!previewSessionId) return
          latestSession.previewSnapshotShape = targetPreviewShape
          latestSession.previewSnapshotWidth = targetWidth
          scheduleUpdatePreview(previewSessionId, screenPoint, {
            alphaOverride: 0,
            phase: 'reordering',
            tabRect: targetRect,
            tabSnapshotDataUrl,
          })
        }
        if (!shouldRefreshSnapshot) {
          sendPreviewUpdate()
          return
        }
        const cachedNormalSnapshot =
          targetPreviewShape === 'normal' ? activeSession.normalSnapshotDataUrl : undefined
        if (cachedNormalSnapshot) {
          sendPreviewUpdate(cachedNormalSnapshot)
          return
        }
        void createSidebarDragPreviewSnapshot(current.tabId, targetPreviewShape, targetRect)
          .then((tabSnapshotDataUrl) => {
            sendPreviewUpdate(tabSnapshotDataUrl)
          })
          .catch(() => {
            sendPreviewUpdate()
          })
      })
      return
    }

    const draggedTabIds = current.draggedTabIds
    const hoveredCollapsedGroupId = findCollapsedGroupTitleAtPointer(event.clientY)
    if (!hoveredCollapsedGroupId) {
      resetCollapsedGroupDragOpenDwell()
    } else if (allowedCollapsedGroupDropRef.current !== hoveredCollapsedGroupId) {
      const existingDwell = collapsedGroupDragOpenRef.current
      if (!existingDwell || existingDwell.groupId !== hoveredCollapsedGroupId) {
        if (existingDwell) {
          window.clearTimeout(existingDwell.timeoutId)
        }
        const pointerId = current.pointerId
        const groupId = hoveredCollapsedGroupId
        const timeoutId = window.setTimeout(() => {
          const activeSession = dragSessionRef.current
          const activeDwell = collapsedGroupDragOpenRef.current
          if (
            !activeSession ||
            !activeDwell ||
            activeDwell.groupId !== groupId ||
            activeDwell.pointerId !== pointerId ||
            activeSession.pointerId !== pointerId ||
            activeSession.dragStage !== 'reordering' ||
            findCollapsedGroupTitleAtPointer(activeSession.latestClientY) !== groupId
          ) {
            if (activeDwell?.groupId === groupId && activeDwell.pointerId === pointerId) {
              collapsedGroupDragOpenRef.current = null
            }
            return
          }
          collapsedGroupDragOpenRef.current = null
          allowedCollapsedGroupDropRef.current = groupId
          // Exclude every dragged leaf (split rows drag as blocks): excluding
          // only the primary tab skews the order index for multi-leaf drags.
          const dropTarget = computeSidebarSlotDropTarget(activeSession.latestClientY, activeSession.draggedTabIds, {
            allowedCollapsedGroupId: groupId,
            bottomExitBufferPx: TAB_GROUP_BOTTOM_EXIT_BUFFER_PX,
            bottomExitGroupId: groupId,
            draggedSlotBoundaryOffsetPx: TAB_GROUP_DRAGGED_SLOT_BOUNDARY_OFFSET_PX,
            groupTitleTopEntryInsetPx: TAB_GROUP_TOP_ENTRY_CENTER_INSET_PX,
          })
          const sourceGroupId = tabGroupIdByTabIdRef.current.get(activeSession.tabId) ?? null
          const targetGroupTabIndex = dropTarget.targetGroup?.tabIndex ?? 0
          const previewState = {
            direction: activeSession.lastMainAxisDirection,
            kind: 'insideGroup' as const,
            sourceGroupId,
            targetGroupId: groupId,
            targetGroupTabIndex,
            targetOrderIndex: dropTarget.orderIndex,
          }
          const canonicalTarget = createSidebarCanonicalDragTarget({
            dropTarget: {
              orderIndex: dropTarget.orderIndex,
              targetGroup: { groupId, tabIndex: targetGroupTabIndex },
            },
            previewState,
            sourceGroupId,
            tabId: activeSession.tabId,
            tabIds: activeSession.draggedTabIds,
          })
          const nextPendingGroupDrop = {
            ...canonicalTarget.pendingGroupDrop,
            requiresStructuralProjection: resolveSidebarPendingDropRequiresStructuralProjection({
              previousPendingGroupDrop: pendingGroupDropRef.current,
              sourceGroupId,
              targetGroupId: groupId,
            }),
            targetRect: readGroupedDropSlotScreenRect(groupId, dropTarget.targetGroup?.tabIndex ?? 0),
          }
          setSidebarDragProjectionFromPendingDrop(activeSession, nextPendingGroupDrop, {
            isPinnedGroupId: (candidateGroupId) =>
              tabGroups.some((group) => group.id === candidateGroupId && group.pinned),
          })
          updatePendingGroupDrop(nextPendingGroupDrop)
          if (activeSession.previewSessionId) {
            scheduleUpdatePreview(activeSession.previewSessionId, activeSession.latestScreenPoint, {
              alphaOverride: 0,
              phase: 'reordering',
              tabRect: readGroupedDropSlotScreenRect(groupId) ?? undefined,
            })
          }
          window.browserShell.performTearOutHapticFeedback('alignment')
        }, COLLAPSED_GROUP_DRAG_OPEN_DELAY_MS)
        collapsedGroupDragOpenRef.current = { groupId, pointerId, timeoutId }
      }
    }
    const pendingDwellDrop = pendingGroupDropRef.current
    const currentGroupId = tabGroupIdByTabIdRef.current.get(current.tabId) ?? null
    const pendingMembership = pendingDwellDrop?.tabId === current.tabId
      ? pendingDwellDrop
      : null
    const effectiveCurrentGroupId = pendingMembership
      ? pendingMembership.targetGroupId
      : currentGroupId
    const pointerOffsetWithinDraggedTab = current.startY - current.tabRect.top
    const projectedDraggedTabTop = event.clientY - pointerOffsetWithinDraggedTab
    const projectedDraggedTabCenter = projectedDraggedTabTop + current.tabRect.height / 2
    const projectedDraggedTabBottom = projectedDraggedTabTop + current.tabRect.height
    const sourceGroup = current.sourceGroupId
      ? getPreparedSidebarDragGroup(dragRuntime, current.sourceGroupId)
      : null
    const normalFrameTabIds = dragRuntime.normalFrameTabIds
    const currentInsertIndex = getPreparedSidebarDragBlockInsertIndex(dragRuntime)
    if (current.normalSourceOrderIndex === null) {
      current.normalSourceOrderIndex = currentInsertIndex
    }
    const previousNormalDropOrderIndex = current.normalDropOrderIndex
    const effectiveCurrentInsertIndex = previousNormalDropOrderIndex ?? currentInsertIndex
    const rawPlacementSlot = computeSidebarPlacementSlot(projectedDraggedTabCenter, draggedTabIds, {
      allowedCollapsedGroupId: allowedCollapsedGroupDropRef.current,
      bottomExitBufferPx: TAB_GROUP_BOTTOM_EXIT_BUFFER_PX,
      bottomExitGroupId: effectiveCurrentGroupId,
      draggedSlotBoundaryOffsetPx: TAB_GROUP_DRAGGED_SLOT_BOUNDARY_OFFSET_PX,
      groupTitleTopEntryInsetPx: TAB_GROUP_TOP_ENTRY_CENTER_INSET_PX,
    })
    const rawDropTarget = rawPlacementSlot.dropTarget
    const slotMovementDirection = resolveSidebarDragIntentDirection({
      currentInsertIndex: effectiveCurrentInsertIndex,
      pendingMembership,
      pointerDirection: current.lastMainAxisDirection,
      sourceInsertIndex: current.normalSourceOrderIndex,
      targetOrderIndex: rawDropTarget.orderIndex,
    })
    const projectedLeadingEdgeY = resolveSidebarDragLeadingEdgeY({
      direction: slotMovementDirection,
      projectedDraggedTabBottom,
      projectedDraggedTabTop,
      reorderAdvancePx: TAB_REORDER_ADVANCE_PX,
      sourceArea: sourceGroup?.pinned ? 'pinned' : 'normal',
    })
    const leadingEdgePlacementSlot = computeSidebarPlacementSlot(projectedLeadingEdgeY, draggedTabIds, {
      allowedCollapsedGroupId: allowedCollapsedGroupDropRef.current,
      bottomExitBufferPx: TAB_GROUP_BOTTOM_EXIT_BUFFER_PX,
      bottomExitGroupId: effectiveCurrentGroupId,
      draggedSlotBoundaryOffsetPx: TAB_GROUP_DRAGGED_SLOT_BOUNDARY_OFFSET_PX,
      groupTitleTopEntryInsetPx: TAB_GROUP_TOP_ENTRY_CENTER_INSET_PX,
    })
    const leadingEdgeDropTarget = leadingEdgePlacementSlot.dropTarget
    const groupBoundaries = prepareSidebarDragGroupBoundaries(dragRuntime, {
      bottomEntryCenterInsetPx: TAB_GROUP_BOTTOM_ENTRY_CENTER_INSET_PX,
      dragBoundaryLineCache: dragBoundaryLineCacheRef.current,
      groupIds: [
        current.sourceGroupId,
        currentGroupId,
        effectiveCurrentGroupId,
        current.lastExitedGroupId,
        leadingEdgeDropTarget.targetGroup?.groupId,
        pendingMembership?.targetGroupId,
        rawDropTarget.targetGroup?.groupId,
      ],
      readStableGroupBottomClientY,
      readStableGroupTopClientY,
      tabId: current.tabId,
      topEntryCenterInsetPx: TAB_GROUP_TOP_ENTRY_CENTER_INSET_PX,
    })
    const currentGroup = currentGroupId
      ? getPreparedSidebarDragGroup(dragRuntime, currentGroupId)
      : null
    const currentGroupIndex = currentGroup
      ? currentGroup.tabIds.indexOf(current.tabId)
      : -1
    const pendingNormalReverseDistancePx =
      pendingMembership &&
      pendingMembership.targetGroupId === null &&
      current.normalDropAcceptedClientY !== null &&
      current.normalSourceOrderIndex !== null
        ? pendingMembership.targetOrderIndex < current.normalSourceOrderIndex
          ? event.clientY - current.normalDropAcceptedClientY
          : current.normalDropAcceptedClientY - event.clientY
        : null
    const shouldHoldNormalPendingReorder =
      pendingMembership?.targetGroupId === null &&
      rawDropTarget.targetGroup === null &&
      leadingEdgeDropTarget.targetGroup === null &&
      shouldHoldSidebarNormalPendingReorder({
        acceptedClientY: current.normalDropAcceptedClientY,
        candidateOrderIndex: leadingEdgeDropTarget.orderIndex,
        pendingTargetOrderIndex: pendingMembership.targetOrderIndex,
        pointerClientY: event.clientY,
        reverseHysteresisPx: TAB_REORDER_REVERSE_HYSTERESIS_PX,
        sourceOrderIndex: current.normalSourceOrderIndex,
      })
    const pendingDropTarget = pendingMembership
      ? {
          orderIndex: pendingMembership.targetOrderIndex,
          targetGroup: pendingMembership.targetGroupId
            ? {
                groupId: pendingMembership.targetGroupId,
                tabIndex: pendingMembership.targetGroupTabIndex ?? undefined,
              }
            : null,
        }
      : null
    const shouldHoldMembershipBoundary =
      !shouldHoldNormalPendingReorder &&
      shouldHoldSidebarMembershipBoundaryTransition({
        acceptedClientY: current.normalDropAcceptedClientY,
        candidateTarget: leadingEdgeDropTarget,
        pendingTarget: pendingDropTarget,
        pointerClientY: event.clientY,
        reverseHysteresisPx: TAB_REORDER_REVERSE_HYSTERESIS_PX,
      })
    const heldDropTarget = shouldHoldNormalPendingReorder || shouldHoldMembershipBoundary
      ? pendingDropTarget
      : null
    const effectiveLeadingEdgeDropTarget = heldDropTarget ?? leadingEdgeDropTarget
    const effectiveLeadingEdgePlacementSlot = heldDropTarget
      ? createSidebarMembershipBoundaryHysteresisSlot(
          heldDropTarget,
          (groupId) => isPreparedSidebarDragGroupPinned(dragRuntime, groupId),
        )
      : leadingEdgePlacementSlot
    const effectiveRawDropTarget = shouldHoldMembershipBoundary && heldDropTarget
      ? heldDropTarget
      : rawDropTarget
    const effectiveRawPlacementSlot = shouldHoldMembershipBoundary && heldDropTarget
      ? createSidebarMembershipBoundaryHysteresisSlot(
          heldDropTarget,
          (groupId) => isPreparedSidebarDragGroupPinned(dragRuntime, groupId),
        )
      : rawPlacementSlot
    let resolution = resolveSidebarTabDragProjection({
      currentGroupId,
      currentGroupIndex,
      currentInsertIndex: effectiveCurrentInsertIndex,
      direction: current.lastMainAxisDirection,
      draggedTabIds,
      effectiveCurrentGroupId,
      effectiveCurrentGroupTabIndex: pendingMembership
        ? pendingMembership.targetGroupTabIndex ?? -1
        : currentGroupIndex,
      geometry: {
        groupBoundaries,
        projectedDraggedTabBottom,
        projectedDraggedTabCenter,
        projectedDraggedTabTop,
      },
      holdPendingMembershipBoundary: shouldHoldMembershipBoundary,
      isPinnedGroupId: (groupId) => isPreparedSidebarDragGroupPinned(dragRuntime, groupId),
      leadingEdgeDropTarget: effectiveLeadingEdgeDropTarget,
      leadingEdgePlacementSlot: effectiveLeadingEdgePlacementSlot,
      lookup: dragRuntime,
      memory: {
        lastExitedGroupDirection: current.lastExitedGroupDirection,
        lastExitedGroupId: current.lastExitedGroupId,
      },
      pendingMembership,
      policy: SIDEBAR_DRAG_POLICY,
      previousPendingGroupDrop: pendingMembership,
      rawDropTarget: effectiveRawDropTarget,
      rawPlacementSlot: effectiveRawPlacementSlot,
      sourceGroupId: current.sourceGroupId,
      sourceTabOrderIndex: current.sourceTabOrderIndex,
      tabGroups,
      tabId: current.tabId,
      tabOrder: normalFrameTabIds,
    })
    const shouldUsePinnedGroupExitTopSlot =
      sourceGroup?.pinned === true &&
      resolution.dropTarget.targetGroup === null &&
      pinnedGroupDropZoneRect !== null &&
      projectedDraggedTabTop <=
        pinnedGroupDropZoneRect.bottom + SIDEBAR_TAB_GEOMETRY.normalHeight
    if (shouldUsePinnedGroupExitTopSlot) {
      resolution = resolveSidebarTabDragProjection({
        currentGroupId,
        currentGroupIndex,
        currentInsertIndex: effectiveCurrentInsertIndex,
        direction: current.lastMainAxisDirection,
        draggedTabIds,
        effectiveCurrentGroupId,
        effectiveCurrentGroupTabIndex: pendingMembership
          ? pendingMembership.targetGroupTabIndex ?? -1
          : currentGroupIndex,
        forceOutsideTopSlot: true,
        geometry: {
          groupBoundaries,
          projectedDraggedTabBottom,
          projectedDraggedTabCenter,
          projectedDraggedTabTop,
        },
        isPinnedGroupId: (groupId) => isPreparedSidebarDragGroupPinned(dragRuntime, groupId),
        leadingEdgeDropTarget: effectiveLeadingEdgeDropTarget,
        leadingEdgePlacementSlot: effectiveLeadingEdgePlacementSlot,
        lookup: dragRuntime,
        memory: {
          lastExitedGroupDirection: current.lastExitedGroupDirection,
          lastExitedGroupId: current.lastExitedGroupId,
        },
        pendingMembership,
        policy: SIDEBAR_DRAG_POLICY,
        previousPendingGroupDrop: pendingMembership,
        rawDropTarget,
        rawPlacementSlot,
        sourceGroupId: current.sourceGroupId,
        sourceTabOrderIndex: current.sourceTabOrderIndex,
        tabGroups,
        tabId: current.tabId,
        tabOrder: normalFrameTabIds,
      })
    }
    current.lastExitedGroupId = resolution.memory.lastExitedGroupId
    current.lastExitedGroupDirection = resolution.memory.lastExitedGroupDirection
    applySidebarDragBoundaryCacheWrites(current.tabId, resolution, dragBoundaryLineCacheRef.current)
    const dropTarget = resolution.dropTarget
    if (
      pendingDwellDrop?.tabId === current.tabId &&
      pendingDwellDrop.targetGroupId &&
      pendingDwellDrop.targetGroupId !== (dropTarget.targetGroup?.groupId ?? null)
    ) {
      current.lastPinnedGroupPendingDrop = null
      updatePendingGroupDrop(null)
      clearSidebarRuntimeReorderPreview()
    }
    const targetGroupId = resolution.targetGroupId
    const sourceGroupPlaceholderSide = resolution.sourceGroupPlaceholderSide
    const targetPreviewShape = resolution.targetPreviewShape
    const effectiveGroupTabIndex = pendingMembership
      ? pendingMembership.targetGroupTabIndex ?? -1
      : currentGroupIndex
    const targetGroupTabIndex = resolution.targetGroupTabIndex ?? -1
    const groupChanged = resolution.groupChanged
    const sourceGroupPlaceholderSideChanged = resolution.sourceGroupPlaceholderSideChanged
    const orderChanged = resolution.orderChanged
    let boundaryTransitionChanged = false
    if (dragDebugEnabled) {
      const nextBoundaryTransition = {
        decisionPlacement: resolution.decision.placement,
        decisionRegion: resolution.decision.region,
        edgeBand: resolution.edgeBand,
        groupChanged,
        heldByNormalReverseHysteresis: shouldHoldNormalPendingReorder,
        heldByMembershipBoundaryHysteresis: shouldHoldMembershipBoundary,
        leadingPlacementSlotKey: leadingEdgePlacementSlot.key,
        orderChanged,
        rawPlacementSlotKey: rawPlacementSlot.key,
        resultingOrderIndex: dropTarget.orderIndex,
        sourceGroupPlaceholderSide,
        targetGroupId,
        targetGroupTabIndex,
      }
      const signature = JSON.stringify(nextBoundaryTransition)
      const debugState = readSidebarDragBoundaryDebugState(current)
      if (signature !== debugState.signature) {
        boundaryTransitionChanged = true
        logSidebarDragDebug('move:boundary-transition', {
          current: nextBoundaryTransition,
          draggedTabIds,
          pointer: { x: event.clientX, y: event.clientY },
          pointerHitStack: captureSidebarPointerHitDebugState(event.clientX, event.clientY),
          previous: debugState.transition,
          projected: {
            bottom: roundDebugPx(projectedDraggedTabBottom),
            center: roundDebugPx(projectedDraggedTabCenter),
            leadingEdge: roundDebugPx(projectedLeadingEdgeY),
            top: roundDebugPx(projectedDraggedTabTop),
          },
          sourceGroupId: current.sourceGroupId,
          tabId: current.tabId,
          visualBeforeProjection: captureSidebarVisualDebugSnapshot(),
        })
        debugState.signature = signature
        debugState.transition = nextBoundaryTransition
      }
    }
    if (dragDebugEnabled && boundaryTransitionChanged) {
      const rawCandidateGroupId = rawDropTarget.targetGroup?.groupId ?? null
      const leadingCandidateGroupId = leadingEdgeDropTarget.targetGroup?.groupId ?? null
      const pendingCandidateGroupId = pendingMembership?.targetGroupId ?? null
      const candidateGroupIds = new Set([
        rawCandidateGroupId,
        leadingCandidateGroupId,
        pendingCandidateGroupId,
      ].filter((groupId): groupId is string => groupId !== null))
      if (candidateGroupIds.size > 1) {
        const resultingOrderIndexSource = dropTarget.orderIndex === rawDropTarget.orderIndex
          ? 'raw-center'
          : dropTarget.orderIndex === leadingEdgeDropTarget.orderIndex
            ? 'leading-edge'
            : 'derived'
        logSidebarDragDebug('move:placement-candidate-coherence', {
          effectiveLeadingEdgeDropTarget: summarizeSidebarDropTarget(effectiveLeadingEdgeDropTarget),
          effectiveRawDropTarget: summarizeSidebarDropTarget(effectiveRawDropTarget),
          leadingEdgePlacementSlot: summarizeSidebarPlacementSlot(leadingEdgePlacementSlot),
          pendingCandidateGroupId,
          pendingMembership: summarizeSidebarPendingDrop(pendingMembership),
          pointer: { x: roundDebugPx(event.clientX), y: roundDebugPx(event.clientY) },
          rawPlacementSlot: summarizeSidebarPlacementSlot(rawPlacementSlot),
          resultingDropTarget: summarizeSidebarDropTarget(dropTarget),
          resultingOrderIndexSource,
          slotMovementDirection,
          tabId: current.tabId,
        })
      }
    }
    if (dragDebugEnabled) {
      logSidebarDragDebug('move:normal-hysteresis-decision', {
        decision: {
          dropTarget: summarizeSidebarDropTarget(resolution.decision.dropTarget),
          neutralReason: resolution.decision.neutralReason,
          placement: resolution.decision.placement,
          placementSlot: summarizeSidebarPlacementSlot(resolution.decision.placementSlot),
          region: resolution.decision.region,
        },
        draggedTabIds,
        effectiveCurrentGroupId,
        groupChanged,
        indices: {
          currentInsertIndex,
          effectiveCurrentInsertIndex,
          normalDropOrderIndex: previousNormalDropOrderIndex,
          normalSourceOrderIndex: current.normalSourceOrderIndex,
          pendingTargetOrderIndex: pendingMembership?.targetOrderIndex ?? null,
          resolvedOrderIndex: dropTarget.orderIndex,
          sourceTabOrderIndex: current.sourceTabOrderIndex,
        },
        leadingEdgeDropTarget: summarizeSidebarDropTarget(leadingEdgeDropTarget),
        leadingEdgePlacementSlot: summarizeSidebarPlacementSlot(leadingEdgePlacementSlot),
        orderChanged,
        pendingMembership: summarizeSidebarPendingDrop(pendingMembership),
        pointer: {
          deltaYFromPrevious: roundDebugPx(event.clientY - previousClientY),
          previousY: roundDebugPx(previousClientY),
          x: roundDebugPx(event.clientX),
          y: roundDebugPx(event.clientY),
        },
        projected: {
          bottom: roundDebugPx(projectedDraggedTabBottom),
          center: roundDebugPx(projectedDraggedTabCenter),
          leadingEdge: roundDebugPx(projectedLeadingEdgeY),
          reorderAdvancePx: TAB_REORDER_ADVANCE_PX,
          top: roundDebugPx(projectedDraggedTabTop),
        },
        rawDropTarget: summarizeSidebarDropTarget(rawDropTarget),
        rawPlacementSlot: summarizeSidebarPlacementSlot(rawPlacementSlot),
        resultingDropTarget: summarizeSidebarDropTarget(dropTarget),
        slotMovementDirection,
        normalReorderHysteresis: {
          acceptedClientY: roundDebugPx(current.normalDropAcceptedClientY ?? Number.NaN),
          effectiveLeadingEdgeDropTarget: summarizeSidebarDropTarget(effectiveLeadingEdgeDropTarget),
          held: shouldHoldNormalPendingReorder,
          reverseDistancePx: pendingNormalReverseDistancePx === null
            ? null
            : roundDebugPx(pendingNormalReverseDistancePx),
          thresholdPx: TAB_REORDER_REVERSE_HYSTERESIS_PX,
        },
        membershipBoundaryHysteresis: {
          acceptedClientY: roundDebugPx(current.normalDropAcceptedClientY ?? Number.NaN),
          held: shouldHoldMembershipBoundary,
          pendingDropTarget: pendingDropTarget
            ? summarizeSidebarDropTarget(pendingDropTarget)
            : null,
          travelPx: current.normalDropAcceptedClientY === null
            ? null
            : roundDebugPx(Math.abs(event.clientY - current.normalDropAcceptedClientY)),
          thresholdPx: TAB_REORDER_REVERSE_HYSTERESIS_PX,
        },
        sourceGroupId: current.sourceGroupId,
        tabId: current.tabId,
        targetGroupId,
        targetGroupTabIndex,
        targetPreviewShape,
      })
    }
    const shouldLogGroupDecision = dragDebugEnabled && (
      pendingMembership !== null ||
      rawDropTarget.targetGroup !== null ||
      leadingEdgeDropTarget.targetGroup !== null ||
      dropTarget.targetGroup !== null ||
      current.sourceGroupId !== null ||
      currentGroupId !== null
    )
    if (shouldLogGroupDecision) {
      const relatedGroupIds = Array.from(new Set([
        current.sourceGroupId,
        currentGroupId,
        effectiveCurrentGroupId,
        pendingMembership?.targetGroupId ?? null,
        rawDropTarget.targetGroup?.groupId ?? null,
        leadingEdgeDropTarget.targetGroup?.groupId ?? null,
        dropTarget.targetGroup?.groupId ?? null,
      ].filter((groupId): groupId is string => Boolean(groupId))))
      logSidebarDragDebug('move:group-decision', {
        currentGroupId,
        currentGroupIndex,
        draggedTabIds,
        effectiveCurrentGroupId,
        effectiveCurrentInsertIndex,
        effectiveGroupTabIndex,
        groupChanged,
        groups: Object.fromEntries(relatedGroupIds.map((groupId) => {
          const group = tabGroups.find((candidate) => candidate.id === groupId)
          return [
            groupId,
            {
              boundary: summarizeSidebarGroupBoundary(groupBoundaries.get(groupId)),
              collapsed: group?.collapsed ?? null,
              pinned: group?.pinned ?? false,
              tabIds: group?.tabIds ?? null,
            },
          ]
        })),
        leadingEdgeDropTarget: summarizeSidebarDropTarget(leadingEdgeDropTarget),
        normalFrameTabIds,
        orderChanged,
        pendingMembership: summarizeSidebarPendingDrop(pendingMembership),
        pointer: { x: event.clientX, y: event.clientY },
        projected: {
          bottom: projectedDraggedTabBottom,
          center: projectedDraggedTabCenter,
          leadingEdge: projectedLeadingEdgeY,
          top: projectedDraggedTabTop,
        },
        rawDropTarget: summarizeSidebarDropTarget(rawDropTarget),
        resultingDropTarget: summarizeSidebarDropTarget(dropTarget),
        slotMovementDirection,
        sourceGroupId: current.sourceGroupId,
        sourceGroupPlaceholderSide,
        sourceGroupPlaceholderSideChanged,
        sourceTabOrderIndex: current.sourceTabOrderIndex,
        tabId: current.tabId,
        targetGroupId,
        targetGroupTabIndex,
      })
    }
    if (orderChanged || groupChanged || sourceGroupPlaceholderSideChanged) {
      current.normalDropAcceptedClientY = event.clientY
      current.normalDropOrderIndex = dropTarget.orderIndex
      const targetRect =
        readSidebarRuntimePendingDropTargetScreenRect(
          resolution.pendingGroupDrop,
          targetPreviewShape,
        ) ??
        (targetGroupId
          ? readGroupedDropSlotScreenRect(targetGroupId, dropTarget.targetGroup?.tabIndex ?? 0)
          : null)
      const finalResolution = withSidebarProjectionTargetRect(resolution, targetRect)
      const nextPendingGroupDrop = finalResolution.pendingGroupDrop
      current.lastPinnedGroupPendingDrop =
        nextPendingGroupDrop &&
        nextPendingGroupDrop.targetGroupId &&
        isPreparedSidebarDragGroupPinned(dragRuntime, nextPendingGroupDrop.targetGroupId)
          ? nextPendingGroupDrop
          : null
      const projection = setSidebarDragProjection(current, finalResolution.projection)
      if (dragDebugEnabled) {
        logSidebarDragDebug('move:normal-target', {
          dropTarget: summarizeSidebarDropTarget(dropTarget),
          edgeBand: resolution.edgeBand,
          effectiveCurrentGroupId,
          groupChanged,
          nextPendingGroupDrop: summarizeSidebarPendingDrop(nextPendingGroupDrop),
          orderChanged,
          pendingMembership: summarizeSidebarPendingDrop(pendingMembership),
          pointer: { x: event.clientX, y: event.clientY },
          rawDropTarget: summarizeSidebarDropTarget(rawDropTarget),
          leadingEdgeDropTarget: summarizeSidebarDropTarget(leadingEdgeDropTarget),
          projectionKey: sidebarDragProjectionKey(projection),
          placement: resolution.placement,
          sourceGroupId: current.sourceGroupId,
          sourceGroupPlaceholderSide,
          sourceGroupPlaceholderSideChanged,
          tabId: current.tabId,
        })
      }
      if (!updateSidebarRuntimeDragProjectionPreview(projection)) {
        updatePendingGroupDrop(nextPendingGroupDrop)
      }
      if (dragDebugEnabled && sourceGroupPlaceholderSideChanged) {
        logSidebarDragDebug('move:placeholder-transition', {
          nextPendingGroupDrop: summarizeSidebarPendingDrop(nextPendingGroupDrop),
          pointer: { x: event.clientX, y: event.clientY },
          sourceGroupId: current.sourceGroupId,
          sourceGroupPlaceholderSide,
          tabId: current.tabId,
          visualAfterProjection: captureSidebarVisualDebugSnapshot(),
        })
      }
      if (dragDebugEnabled && boundaryTransitionChanged) {
        const visualAfterProjection = captureSidebarVisualDebugSnapshot()
        const anomalies = Array.isArray(visualAfterProjection.anomalies)
          ? visualAfterProjection.anomalies
          : []
        logSidebarDragDebug('move:boundary-transition:projected', {
          anomalies,
          pendingGroupDrop: summarizeSidebarPendingDrop(nextPendingGroupDrop),
          projectionKey: sidebarDragProjectionKey(projection),
          tabId: current.tabId,
          visualAfterProjection,
        })
        if (anomalies.length > 0) {
          logSidebarDragDebug('move:visual-overlap-detected', {
            anomalies,
            pendingGroupDrop: summarizeSidebarPendingDrop(nextPendingGroupDrop),
            pointer: { x: event.clientX, y: event.clientY },
            tabId: current.tabId,
          })
        }
      }
      const alignmentHapticKey = projection.hapticKey
      if (current.lastAlignmentHapticKey !== alignmentHapticKey) {
        current.lastAlignmentHapticKey = alignmentHapticKey
        window.browserShell.performTearOutHapticFeedback('alignment')
      }
    }
    const visualUpdateVersion = nextDragVisualUpdateVersion(current)
    runSidebarDragVisualFrame(context, () => {
      const activeSession = dragSessionRef.current
      if (
        !activeSession ||
        activeSession.previewSessionId !== current.previewSessionId ||
        activeSession.visualUpdateVersion !== visualUpdateVersion
      ) return
      const draggedSlotRect = readDragPreviewTargetScreenRect(current.tabId)
      const clientRect = draggedSlotRect ? screenRectToClientRect(draggedSlotRect) : null
      const ghostEntry = getDragSourceSlotEntry(current, tabSlotEntriesRef.current)
      if (clientRect && ghostEntry) {
        const grabOffsetY = readRendererDragGhost()?.grabOffsetY ?? current.startY - current.tabRect.top
        setRendererDragGhost({
          entry: ghostEntry,
          grabOffsetY,
          height: clientRect.height,
          left: clientRect.x,
          shape: targetPreviewShape,
          tabId: current.tabId,
          top: event.clientY - grabOffsetY,
          width: clientRect.width,
        })
      }
      if (!current.previewSessionId) {
        return
      }
      const targetWidth = draggedSlotRect ? Math.round(draggedSlotRect.width) : null
      const shouldRefreshSnapshot =
        draggedSlotRect &&
        (activeSession.previewSnapshotShape !== targetPreviewShape ||
          activeSession.previewSnapshotWidth !== targetWidth)
      const sendPreviewUpdate = (tabSnapshotDataUrl?: string) => {
        const latestSession = dragSessionRef.current
        if (!latestSession || latestSession.previewSessionId !== current.previewSessionId) return
        const previewSessionId = current.previewSessionId
        if (!previewSessionId) return
        latestSession.previewSnapshotShape = targetPreviewShape
        latestSession.previewSnapshotWidth = targetWidth ?? latestSession.previewSnapshotWidth
        scheduleUpdatePreview(previewSessionId, screenPoint, {
          alphaOverride: 0,
          phase: 'reordering',
          tabRect: draggedSlotRect ?? undefined,
          tabSnapshotDataUrl,
        })
      }
      if (!shouldRefreshSnapshot) {
        sendPreviewUpdate()
        return
      }
      const cachedNormalSnapshot =
        targetPreviewShape === 'normal' ? activeSession.normalSnapshotDataUrl : undefined
      if (cachedNormalSnapshot) {
        sendPreviewUpdate(cachedNormalSnapshot)
        return
      }
      void createSidebarDragPreviewSnapshot(current.tabId, targetPreviewShape, draggedSlotRect)
        .then((tabSnapshotDataUrl) => {
          sendPreviewUpdate(tabSnapshotDataUrl)
        })
        .catch(() => {
          sendPreviewUpdate()
        })
    })
    return
  }

  // ----- Pressed: awaiting threshold to enter reordering or lifting ----
  if (current.dragStage !== 'pressed') {
    return
  }

  current.previewBeginInFlight = true
  const initialStage: 'reordering' | 'lifting' = intendsLift ? 'lifting' : 'reordering'
  current.dragStage = initialStage
  const draggedTabId = current.tabId
  void setActiveTab(draggedTabId)
  const initialPreviewShape: SidebarTabPreviewShape = current.sourcePinned
    ? 'pinned'
    : tabGroupIdByTabIdRef.current.get(draggedTabId)
      ? 'grouped'
      : 'normal'
  const initialTabRect = getScreenRect(current.tabRect)

  if (initialStage === 'reordering') {
    const ghostEntry = getDragSourceSlotEntry(current, tabSlotEntriesRef.current)
    if (!ghostEntry) {
      current.previewBeginInFlight = false
      return
    }
    current.previewSnapshotShape = initialPreviewShape
    current.previewSnapshotWidth = Math.round(current.tabRect.width)
    let pinnedDropIndex: number | null = null
    let usedInitialPinnedRuntimePreview = false
    if (current.sourcePinned && pointerInPinnedDropZone) {
      pinnedDropIndex = readPinnedDropInsertionIndex(
        { clientX: event.clientX, clientY: event.clientY },
        { sourcePinned: true },
      )
      current.pinnedDropIndex = pinnedDropIndex
      usedInitialPinnedRuntimePreview =
        pinnedDropIndex !== null &&
        updateSidebarPinnedRuntimePreview({
          draggedTabId,
          sourcePinned: true,
          targetIndex: pinnedDropIndex,
        })
      if (dragDebugEnabled) {
        logSidebarDragDebug('pinned-drag:initial-preview', {
          pinnedDropIndex,
          pinnedDropZoneRect: summarizeClientRect(pinnedDropZoneRect),
          pointer: { x: event.clientX, y: event.clientY },
          tabId: current.tabId,
          usedInitialPinnedRuntimePreview,
        })
      }
    }
    const initialGrabOffsetY =
      current.sourcePinned && initialPreviewShape === 'pinned'
        ? current.tabRect.height / 2
        : current.startY - current.tabRect.top
    const initialGhost = {
      entry: ghostEntry,
      grabOffsetY: initialGrabOffsetY,
      height: Math.round(current.tabRect.height),
      left:
        current.sourcePinned && initialPreviewShape === 'pinned'
          ? Math.round(event.clientX - current.tabRect.width / 2)
          : Math.round(current.tabRect.left),
      shape: initialPreviewShape,
      tabId: draggedTabId,
      top: Math.round(event.clientY - initialGrabOffsetY),
      width: Math.round(current.tabRect.width),
    }
    flushSync(() => {
      setDraggingTabId(draggedTabId)
      setReorderingTabId(draggedTabId)
      setRendererDragGhost(initialGhost)
      if (current.sourceGroupPlaceholder) {
        setDragSourceGroupPlaceholder(current.sourceGroupPlaceholder)
      }
      if (current.sourcePinned && pointerInPinnedDropZone && !usedInitialPinnedRuntimePreview) {
        setPinnedDropPreviewIndex(pinnedDropIndex)
      } else if (usedInitialPinnedRuntimePreview) {
        setPinnedDropPreviewIndex(null)
      }
    })

    current.previewBeginInFlight = false
    // Native tear-out snapshots are rich output. Keep them off the ordinary
    // reorder path and prepare them lazily only if the pointer leaves the strip.
    return
  }

  flushSync(() => {
    setDraggingTabId(draggedTabId)
    if (current.sourceGroupPlaceholder) {
      setDragSourceGroupPlaceholder(current.sourceGroupPlaceholder)
    }
  })

  void createSidebarDragPreviewSnapshot(draggedTabId, initialPreviewShape, initialTabRect)
    .catch(() => undefined)
    .then((tabSnapshotDataUrl) => (
      tabSnapshotDataUrl ??
      captureTabElementDataUrl(tabElementRefs.current.get(draggedTabId) ?? null)
    ))
    .then((tabSnapshotDataUrl) => {
      current.previewSnapshotShape = initialPreviewShape
      current.previewSnapshotWidth = Math.round(initialTabRect.width)
      if (initialPreviewShape === 'normal') {
        current.normalSnapshotDataUrl = tabSnapshotDataUrl
      }
      return beginTabTearOutPreview(draggedTabId, screenPoint, initialTabRect, {
        initialPhase: initialStage,
        orientation: 'vertical',
        tabSnapshotDataUrl,
      })
    })
    .then((result) => {
      const latest = dragSessionRef.current
      if (!latest || latest.pointerId !== current.pointerId) {
        if (result?.previewSessionId) {
          void cancelTabTearOutPreview(result.previewSessionId)
        }
        setTornOutTabId((id) => (id === draggedTabId ? null : id))
        setReorderingTabId((id) => (id === draggedTabId ? null : id))
        return
      }
      latest.previewBeginInFlight = false
      if (!result) {
        setTornOutTabId((id) => (id === draggedTabId ? null : id))
        setReorderingTabId((id) => (id === draggedTabId ? null : id))
        return
      }
      latest.previewSessionId = result.previewSessionId

      const replayPhase = latest.dragStage === 'lifting' ? 'lifting' : 'reordering'
      if (replayPhase === 'reordering') {
        latest.handoffPending = true
      }

      const hideSourceTab = () => {
        const activeSession = dragSessionRef.current
        if (
          !activeSession ||
          activeSession.pointerId !== current.pointerId ||
          activeSession.previewSessionId !== result.previewSessionId
        ) {
          return
        }
        flushSync(() => {
          if (activeSession.dragStage === 'lifting') {
            setTornOutTabId(draggedTabId)
          } else {
            setReorderingTabId(draggedTabId)
          }
        })
      }

      const replayTabRect =
        replayPhase === 'reordering'
          ? (
              pendingGroupDropRef.current?.tabId === draggedTabId
                ? readDragPreviewTargetScreenRect(draggedTabId)
                : readDraggedTabSlotScreenRect(draggedTabId)
            ) ?? undefined
          : undefined
      const replayPreviewShape: SidebarTabPreviewShape | undefined = replayPhase === 'reordering'
        ? (
            pendingGroupDropRef.current?.tabId === draggedTabId
              ? (pendingGroupDropRef.current.targetGroupId ? 'grouped' : 'normal')
              : (tabGroupIdByTabIdRef.current.get(draggedTabId) ? 'grouped' : 'normal')
          )
        : undefined
      const replayNeedsSnapshot =
        replayTabRect &&
        replayPreviewShape &&
        (latest.previewSnapshotShape !== replayPreviewShape ||
          latest.previewSnapshotWidth !== Math.round(replayTabRect.width))
      const replaySnapshotPromise = replayNeedsSnapshot
        ? (
            replayPreviewShape === 'normal' && latest.normalSnapshotDataUrl
              ? Promise.resolve(latest.normalSnapshotDataUrl)
              : createSidebarDragPreviewSnapshot(draggedTabId, replayPreviewShape, replayTabRect)
          )
        : Promise.resolve(undefined)

      if (replayPhase === 'reordering') {
        void replaySnapshotPromise
          .catch(() => undefined)
          .then((tabSnapshotDataUrl) => {
            if (replayPreviewShape && replayTabRect) {
              latest.previewSnapshotShape = replayPreviewShape
              latest.previewSnapshotWidth = Math.round(replayTabRect.width)
            }
            return updateTabTearOutPreview(result.previewSessionId, latest.latestScreenPoint, {
              phase: replayPhase,
              tabRect: replayTabRect,
              tabSnapshotDataUrl,
            })
          })
          .finally(() => {
            window.requestAnimationFrame(() => {
              hideSourceTab()
              const activeSession = dragSessionRef.current
              if (activeSession?.previewSessionId === result.previewSessionId) {
                activeSession.handoffPending = false
              }
            })
          })
      } else if (
        latest.latestScreenPoint.x !== screenPoint.x ||
        latest.latestScreenPoint.y !== screenPoint.y
      ) {
        void updateTabTearOutPreview(result.previewSessionId, latest.latestScreenPoint, {
          phase: replayPhase,
          tabRect: replayTabRect,
        }).finally(hideSourceTab)
      } else {
        hideSourceTab()
      }

      if (latest.dragStage === 'lifting') {
        void beginTabTearOutLift(result.previewSessionId).catch((error) => {
          console.error('[browser-shell] failed to begin tab tear-out lift', error)
        })
      }

      // Reordering needs an initial native follow update even when the
      // pointer has not moved again since threshold crossing; beginPreview
      // starts the docked replica at the original source row.
    })
    .catch((error) => {
      const latest = dragSessionRef.current
      if (latest && latest.pointerId === current.pointerId) {
        latest.previewBeginInFlight = false
      }
      setTornOutTabId((id) => (id === draggedTabId ? null : id))
      setReorderingTabId((id) => (id === draggedTabId ? null : id))
      console.error('[browser-shell] failed to begin tab tear-out preview', error)
    })
}

export async function handleSidebarTabPointerEnd(
  event: SidebarPointerMoveFrame,
  context: SidebarPointerGestureFlowContext,
): Promise<false | void> {
  const {
    allowedCollapsedGroupDropRef,
    cancelTabTearOutPreview,
    clearPendingGroupDrop,
    clearSidebarDragScene,
    clearSidebarDragGhostLanding,
    clearLocalHoverInsertionState,
    commitPendingGroupDrop,
    commitTabTearOut,
    computePinnedGroupSlotDropTarget,
    discardTabTearOutPrime,
    dragGestureGenerationRef,
    dragSessionRef,
    pendingGroupDropRef,
    pinnedTabSlotEntriesLength,
    holdNormalRowsForPinnedTabHandoff,
    readGroupedDropSlotScreenRect,
    readPinnedDropGeometryClientRects,
    readPinnedDropInsertionIndex,
    readSidebarListClientRect,
    resetCollapsedGroupDragOpenDwell,
    settleSidebarDragGhostToTarget,
    settleSidebarRuntimeReorderPreviewAfterCommit,
    setDragSourceGroupPlaceholder,
    setDraggingTabId,
    setPinnedDropPreviewIndex,
    setPinnedDropTargetActive,
    setRendererDragGhost,
    setReorderingTabId,
    setTabPinned,
    setTornOutTabId,
    sourceHoverActiveRef,
    splitTabWithTab,
    tabGroupIdByTabIdRef,
    tabGroups,
    tabSlotEntriesRef,
    updatePendingGroupDrop,
  } = context
  const current = dragSessionRef.current
  if (!current || event.pointerId !== current.pointerId) {
    return false
  }
  const releaseGestureGeneration = dragGestureGenerationRef.current
  const releaseStillOwnsGlobalCleanup = () => (
    dragGestureGenerationRef.current === releaseGestureGeneration
  )
  let authoritativePresentationHandoffApplied = false
  const handOffCommittedSidebarPresentation = (options: {
    clearTearOutVisuals: boolean
    preserveDragGhost?: boolean
  }) => {
    if (!releaseStillOwnsGlobalCleanup()) return
    authoritativePresentationHandoffApplied = true
    clearPendingGroupDrop()
    setDraggingTabId(null)
    setDragSourceGroupPlaceholder(null)
    setPinnedDropPreviewIndex(null)
    setPinnedDropTargetActive(false)
    clearLocalHoverInsertionState()
    if (options.clearTearOutVisuals || !current.previewSessionId) {
      setTornOutTabId(null)
      if (!options.preserveDragGhost) {
        setReorderingTabId(null)
        setRendererDragGhost(null)
      }
    }
  }
  const finishCommittedSidebarGhostLanding = async (landing: Promise<boolean>) => {
    await landing
    if (!releaseStillOwnsGlobalCleanup()) return
    logSidebarDragDebugAlways('handoff-opacity:before-reveal', {
      handoff: captureSidebarTabHandoffDebugState(current.tabId),
      tabId: current.tabId,
      visualRows: captureSidebarVisualDebugState(),
    })
    flushSync(() => {
      clearSidebarDragGhostLanding()
      setReorderingTabId(null)
      setRendererDragGhost(null)
    })
    logSidebarDragDebugAlways('handoff-opacity:after-reveal', {
      handoff: captureSidebarTabHandoffDebugState(current.tabId),
      tabId: current.tabId,
      visualRows: captureSidebarVisualDebugState(),
    })
    window.requestAnimationFrame(() => {
      if (!releaseStillOwnsGlobalCleanup()) return
      logSidebarDragDebugAlways('handoff-frame:first-frame-after-reveal', {
        handoff: captureSidebarTabHandoffDebugState(current.tabId),
        tabId: current.tabId,
        visualRows: captureSidebarVisualDebugState(),
      })
    })
  }
  const dragDebugEnabled = isSidebarDragDebugEnabled()
  const stageAtRelease = current.dragStage
  const releaseProjection = current.dragProjection
  const projectionOwnsRelease =
    releaseProjection !== null &&
    releaseProjection.placement.kind !== 'tearout' &&
    stageAtRelease !== 'pressed'
  const projectionPendingGroupDrop =
    resolveSidebarProjectionPendingGroupDrop(releaseProjection, current.tabId)
  const livePendingGroupDrop = pendingGroupDropRef.current?.tabId === current.tabId
    ? pendingGroupDropRef.current
    : null
  const releasePreviewPendingGroupDrop = projectionPendingGroupDrop ?? livePendingGroupDrop
  const releasePoint = { clientX: event.clientX, clientY: event.clientY }
  const {
    boundaryRect: releasedPinnedBoundaryRect,
    dropZoneRect: releasedPinnedDropZoneRect,
    groupDropZoneRect: releasedLivePinnedGroupDropZoneRect,
  } = readPinnedDropGeometryClientRects()
  const releasedPinnedBoundary = releasedPinnedBoundaryRect
    ? {
        left: releasedPinnedBoundaryRect.left,
        right: releasedPinnedBoundaryRect.right,
        y: releasedPinnedBoundaryRect.top,
      }
    : null
  const releaseSourcePinnedGroup =
    current.sourceGroupId
      ? tabGroups.find((group) => group.id === current.sourceGroupId)?.pinned === true
      : false
  const releasePendingTargetGroupId = releasePreviewPendingGroupDrop
    ? releasePreviewPendingGroupDrop.targetGroupId
    : current.sourceGroupId
  const releasedPinnedGroupDropZoneRect = resolveSidebarPinnedGroupInteractionDropZoneRect({
    frozenRect: current.pinnedGroupDropZoneRect,
    liveRect: releasedLivePinnedGroupDropZoneRect,
    pendingTargetGroupId: releasePendingTargetGroupId,
    sourcePinnedGroup: releaseSourcePinnedGroup,
  })
  const releasePendingPinnedGroupMembership =
    releasePreviewPendingGroupDrop &&
    releasePreviewPendingGroupDrop.targetGroupId &&
    tabGroups.some((group) =>
      group.id === releasePreviewPendingGroupDrop.targetGroupId &&
      group.pinned,
    )
      ? releasePreviewPendingGroupDrop
      : null
  const releasedPinnedGroupSourceExitActive = isSidebarPinnedGroupSourceExitActive(
    {
      clientX: event.clientX,
      direction: current.lastMainAxisDirection,
      pointerY: event.clientY,
      sourcePinnedGroup: releaseSourcePinnedGroup,
    },
    releasedPinnedGroupDropZoneRect,
  )
  const releasedInPinnedGroupDropZoneCore = isClientPointInsideSidebarPinnedDropZone(
    releasePoint,
    releasedPinnedGroupDropZoneRect,
    0,
  )
  const releasedInPinnedGroupDropZone =
    !releasedPinnedGroupSourceExitActive &&
    isClientPointInsideSidebarPinnedDropZone(
      releasePoint,
      releasedPinnedGroupDropZoneRect,
      releasePendingPinnedGroupMembership && !releaseSourcePinnedGroup
        ? SIDEBAR_PINNED_GROUP_DROP_ZONE_EXIT_SLOP_PX
        : 0,
    )
  const releasedPointerInPinnedDropZone = isClientPointInsideSidebarPinnedDropZone(
    releasePoint,
    releasedPinnedDropZoneRect,
    current.pinnedDropSurfaceLatched
      ? SIDEBAR_PINNED_DROP_ZONE_EXIT_SLOP_PX
      : undefined,
  )
  const releasedSourceGrabOffsetY = current.startY - current.tabRect.top
  const releasedProjectedSourceTop = event.clientY - releasedSourceGrabOffsetY
  const releasedProjectedSourceCenterY = releasedProjectedSourceTop + current.tabRect.height / 2
  const releasedSourcePinnedBoundaryExitSlopPx = resolvePinnedSourceBoundaryExitSlopPx({
    pinnedTabSlotEntriesLength,
    sourcePinned: current.sourcePinned,
  })
  const releasedLeadingEdgeInPinnedDropZone = isSidebarPinnedDropLeadingEdgeActive(
    {
      clientX: event.clientX,
      direction: current.lastMainAxisDirection,
      leadingEdgeY: releasedProjectedSourceTop,
    },
    releasedPinnedDropZoneRect,
    current.pinnedDropSurfaceLatched
      ? SIDEBAR_PINNED_DROP_ZONE_EXIT_SLOP_PX
      : undefined,
  )
  const releasedInPinnedBoundary = isSidebarPinnedBoundaryActive(
    {
      clientX: event.clientX,
      leadingEdgeY: releasedProjectedSourceTop,
      pointerY: event.clientY,
      sourcePinned: current.sourcePinned,
    },
    releasedPinnedBoundary,
    current.pinnedDropSurfaceLatched
      ? releasedSourcePinnedBoundaryExitSlopPx
      : undefined,
  )
  const releasedInPinnedDropZone =
    !releasedInPinnedGroupDropZone &&
    (releasedPinnedBoundary
      ? releasedInPinnedBoundary
      : (
          releasedPointerInPinnedDropZone ||
          (!current.sourcePinned && releasedLeadingEdgeInPinnedDropZone)
        ))
  const releasedPinnedDropIndex = releasedInPinnedDropZone
    ? readPinnedDropInsertionIndex(
        { clientX: event.clientX, clientY: event.clientY },
        { sourcePinned: current.sourcePinned },
      )
    : null
  const projectionPinnedDropIndex = releaseProjection?.placement.kind === 'pinned-tab'
    ? releaseProjection.placement.index
    : null
  const projectionPinnedDropActive =
    releaseProjection?.placement.kind === 'pinned-tab' &&
    stageAtRelease !== 'pressed' &&
    projectionPinnedDropIndex !== null
  const effectiveReleasedInPinnedDropZone =
    projectionOwnsRelease
      ? projectionPinnedDropActive
      : shouldUseSidebarPinnedDropZoneRelease({
          pendingGroupDrop: releasePreviewPendingGroupDrop,
          releasedInPinnedDropZone,
          tabGroups,
          tabId: current.tabId,
        }) || projectionPinnedDropActive
  const finalPinnedDropIndex = effectiveReleasedInPinnedDropZone
    ? projectionPinnedDropIndex ?? current.pinnedDropIndex ?? releasedPinnedDropIndex
    : null
  resetCollapsedGroupDragOpenDwell()
  if (dragDebugEnabled) {
    logSidebarDragDebug('release:start', {
      cachedPinnedGroupDrop: summarizeSidebarPendingDrop(current.lastPinnedGroupPendingDrop),
      effectiveReleasedInPinnedDropZone,
      finalPinnedDropIndex,
      pendingGroupDrop: summarizeSidebarPendingDrop(pendingGroupDropRef.current),
      projectedPendingGroupDrop: summarizeSidebarPendingDrop(projectionPendingGroupDrop),
      projectionPlacement: releaseProjection?.placement ?? null,
      pointer: { x: event.clientX, y: event.clientY },
      releasePendingPinnedGroupMembership: summarizeSidebarPendingDrop(releasePendingPinnedGroupMembership),
      releasedInPinnedBoundary,
      releasedInPinnedDropZone,
      releasedInPinnedGroupDropZone,
      releasedInPinnedGroupDropZoneCore,
      releasedLeadingEdgeInPinnedDropZone,
      releasedPinnedBoundary,
      releasedPinnedBoundaryRect: summarizeClientRect(releasedPinnedBoundaryRect),
      releasedPinnedDropZoneRect: summarizeClientRect(releasedPinnedDropZoneRect),
      releasedPinnedDropIndex,
      releasedPinnedGroupSourceExitActive,
      releasedPointerInPinnedDropZone,
      releasedProjectedSourceCenterY,
      releasedProjectedSourceTop,
      releasedSourceGrabOffsetY,
      releasedSourcePinnedBoundaryExitSlopPx,
      releaseSourcePinnedGroup,
      sourceGroupId: current.sourceGroupId,
      sourcePinned: current.sourcePinned,
      stageAtRelease,
      tabId: current.tabId,
    })
  }
  if (
    releasedInPinnedGroupDropZone &&
    stageAtRelease !== 'pressed' &&
    !projectionOwnsRelease
  ) {
    const draggedTabIds = current.draggedTabIds
    const pendingMembership = pendingGroupDropRef.current?.tabId === current.tabId
      ? pendingGroupDropRef.current
      : null
    const currentGroupId = tabGroupIdByTabIdRef.current.get(current.tabId) ?? null
    const effectiveCurrentGroupId = pendingMembership
      ? pendingMembership.targetGroupId
      : currentGroupId
    const rawDropTarget = computePinnedGroupSlotDropTarget(event.clientY, draggedTabIds, {
      allowedCollapsedGroupId: allowedCollapsedGroupDropRef.current,
      bottomExitBufferPx: TAB_GROUP_BOTTOM_EXIT_BUFFER_PX,
      bottomExitGroupId: effectiveCurrentGroupId,
      draggedSlotBoundaryOffsetPx: TAB_GROUP_DRAGGED_SLOT_BOUNDARY_OFFSET_PX,
      groupTitleTopEntryInsetPx: TAB_GROUP_TOP_ENTRY_CENTER_INSET_PX,
    })
    let dropTarget = resolveSidebarPinnedGroupBottomDropTarget({
      dropTarget: rawDropTarget,
      pinnedGroupDropZoneRect: releasedPinnedGroupDropZoneRect,
      preferBottomDropTarget: shouldPreferSidebarPinnedGroupBottomDropTarget({
        direction: current.lastMainAxisDirection,
        pendingTargetGroupId: pendingMembership?.targetGroupId ?? null,
        sourcePinned: current.sourcePinned,
        sourcePinnedGroup: releaseSourcePinnedGroup,
      }),
      pointerClientY: event.clientY,
      tabGroups,
    })
    dropTarget = stabilizeSidebarPinnedGroupDropTarget({
      direction: current.lastMainAxisDirection,
      dropTarget,
      isPinnedGroupId: (groupId) =>
        tabGroups.some((group) => group.id === groupId && group.pinned),
      pendingMembership,
      pointerClientY: event.clientY,
      preservePendingTarget: !releasedInPinnedGroupDropZoneCore,
      readGroupedDropSlotClientRect: (groupId, tabIndex) => {
        const rect = readGroupedDropSlotScreenRect(groupId, tabIndex)
        return rect ? screenRectToClientRect(rect) : null
      },
    })
    const targetGroupId = dropTarget.targetGroup?.groupId ?? null
    const targetGroup = targetGroupId
      ? tabGroups.find((group) => group.id === targetGroupId) ?? null
      : null
    if (targetGroupId && targetGroup?.pinned) {
      const targetGroupTabIndex = dropTarget.targetGroup?.tabIndex ?? 0
      const sourceGroupId = current.sourcePinned ? null : current.sourceGroupId
      const canonicalTarget = createSidebarCanonicalDragTarget({
        dropTarget,
        previewState: {
          direction: current.lastMainAxisDirection,
          kind: 'insideGroup',
          sourceGroupId,
          targetGroupId,
          targetGroupTabIndex,
          targetOrderIndex: dropTarget.orderIndex,
        },
        sourceGroupId,
        tabId: current.tabId,
        tabIds: draggedTabIds,
      })
      const nextPendingGroupDrop = {
        ...canonicalTarget.pendingGroupDrop,
        requiresStructuralProjection: resolveSidebarPendingDropRequiresStructuralProjection({
          previousPendingGroupDrop: pendingMembership,
          sourceGroupId,
          targetGroupId,
        }),
        targetRect: readGroupedDropSlotScreenRect(targetGroupId, targetGroupTabIndex),
      }
      current.lastPinnedGroupPendingDrop = nextPendingGroupDrop
      setSidebarDragProjectionFromPendingDrop(current, nextPendingGroupDrop, {
        isPinnedGroupId: (groupId) => tabGroups.some((group) => group.id === groupId && group.pinned),
      })
      if (dragDebugEnabled) {
        logSidebarDragDebug('release:pinned-group-target', {
          dropTarget,
          nextPendingGroupDrop: summarizeSidebarPendingDrop(nextPendingGroupDrop),
          pendingMembership: summarizeSidebarPendingDrop(pendingMembership),
          pointer: { x: event.clientX, y: event.clientY },
          rawDropTarget,
          targetGroupId,
          targetGroupTabIndex,
          tabId: current.tabId,
        })
      }
      updatePendingGroupDrop(nextPendingGroupDrop)
    } else if (dragDebugEnabled) {
      logSidebarDragDebug('release:pinned-group-target:null', {
        dropTarget,
        pendingMembership: summarizeSidebarPendingDrop(pendingMembership),
        pointer: { x: event.clientX, y: event.clientY },
        rawDropTarget,
        targetGroupId,
        targetGroupPinned: targetGroup?.pinned ?? null,
        tabId: current.tabId,
      })
    }
  }

  const releasePinnedGroupPendingDrop =
    releaseProjection?.placement.kind === 'pinned-group'
      ? projectionPendingGroupDrop
      : projectionOwnsRelease
        ? null
      : resolveSidebarPinnedGroupReleasePendingDrop({
          fallbackPendingGroupDrop: current.lastPinnedGroupPendingDrop,
          pendingGroupDrop: pendingGroupDropRef.current,
          tabGroups,
          tabId: current.tabId,
        })
  const shouldReorderPinnedTab = shouldCommitPinnedTabReorderOnRelease({
    finalPinnedDropIndex,
    releasedInPinnedDropZone: effectiveReleasedInPinnedDropZone,
    sourcePinned: current.sourcePinned,
    stageAtRelease,
  })
  const releasePlan = resolveSidebarDragReleasePlan({
    effectiveReleasedInPinnedDropZone,
    finalPinnedDropIndex,
    projection: releaseProjection,
    releasePinnedGroupPendingDrop,
    shouldReorderPinnedTab,
    sourcePinned: current.sourcePinned,
    stageAtRelease,
    tabId: current.tabId,
    visitedPinnedDropSurface: current.visitedPinnedDropSurface,
  })
  if (dragDebugEnabled) {
    logSidebarDragDebug('release:commit-decision', {
      cachedPinnedGroupDrop: summarizeSidebarPendingDrop(current.lastPinnedGroupPendingDrop),
      pendingGroupDrop: summarizeSidebarPendingDrop(pendingGroupDropRef.current),
      releasePlanKind: releasePlan.kind,
      releasePinnedGroupPendingDrop: summarizeSidebarPendingDrop(releasePinnedGroupPendingDrop),
      shouldUnpinSourcePinnedTab:
        releasePlan.kind === 'sidebar-slot'
          ? releasePlan.shouldUnpinSourcePinnedTab
          : false,
      stageAtRelease,
      tabId: current.tabId,
    })
  }
  // Split-drop release must win before the sidebar placement commit below.
  // Otherwise a stale pending group/drop projection can briefly move the tab
  // as a normal row before the split layout replaces it.
  if (current.previewSessionId) {
    const stripRect = readSidebarListClientRect()
    const releasedOutsideStripBand = stripRect
      ? event.clientX < stripRect.left - TAB_TEAR_OUT_DISTANCE_PX ||
        event.clientX > stripRect.right + TAB_TEAR_OUT_DISTANCE_PX
      : false
    const crossWindowHoverActive = sourceHoverActiveRef.current
    const shouldCommit = crossWindowHoverActive || releasedOutsideStripBand
    const previewSessionId = current.previewSessionId
    if (stageAtRelease === 'lifting' && shouldCommit && !crossWindowHoverActive) {
      const splitDropDirection = await (window.browserShell as typeof window.browserShell & {
        getTabTearOutSplitIntent: (request: { previewSessionId: string }) => Promise<'left' | 'right' | null>
      }).getTabTearOutSplitIntent({ previewSessionId })
      if (splitDropDirection) {
        const targetClientPoint = { x: event.clientX, y: event.clientY }
        dragSessionRef.current = null
        sourceHoverActiveRef.current = false
        updatePendingGroupDrop(null)
        setDraggingTabId(null)
        setDragSourceGroupPlaceholder(null)
        setPinnedDropPreviewIndex(null)
        setPinnedDropTargetActive(false)
        clearLocalHoverInsertionState()
        setReorderingTabId(null)
        setRendererDragGhost(null)
        settleSidebarRuntimeReorderPreviewAfterCommit()
        clearSidebarDragScene()
        void (async () => {
          try {
            await cancelTabTearOutPreview(previewSessionId, { mode: 'discard' })
            await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()))
            await splitTabWithTab(current.tabId, splitDropDirection, {
              createNewTabForSameSplitDrop: true,
              createNewTabOnSelfDrop: true,
              targetClientPoint,
            })
          } finally {
            setTornOutTabId(null)
          }
        })().catch((error) => {
          console.error('[browser-shell] failed to split tab from tear-out drop', error)
        })
        return
      }
    }
  }

  if (releasePlan.kind === 'pinned-group') {
    dragSessionRef.current = null
    updatePendingGroupDrop(releasePlan.pendingGroupDrop)
    const ghostLanding = settleSidebarDragGhostToTarget(
      releasePlan.pendingGroupDrop.targetRect ?? releaseProjection?.targetRect ?? null,
    )
    const committed = await commitPendingGroupDrop(current.tabId, {
      onBeforeAuthoritativeSnapshotFold: () => {
        handOffCommittedSidebarPresentation({
          clearTearOutVisuals: true,
          preserveDragGhost: true,
        })
      },
    })
    if (!committed) clearSidebarDragGhostLanding()
    if (releaseStillOwnsGlobalCleanup()) {
      if (!authoritativePresentationHandoffApplied) {
        flushSync(() => {
          handOffCommittedSidebarPresentation({
            clearTearOutVisuals: true,
            preserveDragGhost: committed,
          })
        })
      }
      // The pre-fold callback only queues presentation state into the native
      // transaction's flushSync. Clear neighbor transforms after that flush
      // has physically reordered the keyed rows, otherwise a transformed
      // neighbor can snap back over the hidden source for one paint.
      settleSidebarRuntimeReorderPreviewAfterCommit()
      clearSidebarDragScene()
      sourceHoverActiveRef.current = false
    }
    await finishCommittedSidebarGhostLanding(ghostLanding)
    if (current.previewSessionId) {
      void cancelTabTearOutPreview(current.previewSessionId, { mode: 'discard' })
    }
    return
  }

  if (releasePlan.kind === 'pinned-tab') {
    const pinnedDropOrder =
      releasePlan.shouldPinTab || releasePlan.shouldReorderPinnedTab
        ? buildPinnedDropOrder(
            tabSlotEntriesRef.current.filter((entry) => entry.tab.pinned),
            current.draggedTabIds,
            releasePlan.targetIndex ?? Number.MAX_SAFE_INTEGER,
          )
        : undefined
    const tracePinnedCommit = isSidebarDragDebugAlwaysEnabled()
    const pinnedLayoutBeforeCommit = tracePinnedCommit
      ? captureSidebarPinnedLayoutDebugState()
      : null
    if (tracePinnedCommit) {
      logSidebarDragDebugAlways('pinned-drag:release:before-native-commit', {
        draggedTabIds: current.draggedTabIds,
        gestureGeneration: releaseGestureGeneration,
        layout: pinnedLayoutBeforeCommit,
        pinnedDropOrder: pinnedDropOrder ?? null,
        pointerId: current.pointerId,
        shouldPinTab: releasePlan.shouldPinTab,
        shouldReorderPinnedTab: releasePlan.shouldReorderPinnedTab,
        sourcePinned: current.sourcePinned,
        tabId: current.tabId,
        targetIndex: releasePlan.targetIndex,
      })
    }
    dragSessionRef.current = null
    if (releasePlan.shouldPinTab || releasePlan.shouldReorderPinnedTab) {
      holdNormalRowsForPinnedTabHandoff()
    }
    await commitPendingGroupDrop(current.tabId)
    flushSync(() => {
      recordSidebarDragPerformanceCounter('commitWrites')
      const targetPinned = releasePlan.shouldPinTab || releasePlan.shouldReorderPinnedTab
      setTabPinned(current.tabId, targetPinned, {
        index: targetPinned ? releasePlan.targetIndex : null,
        order: pinnedDropOrder,
      })
      setDraggingTabId(null)
      setDragSourceGroupPlaceholder(null)
      setPinnedDropPreviewIndex(null)
      setPinnedDropTargetActive(false)
      clearLocalHoverInsertionState()
      setTornOutTabId(null)
      setReorderingTabId(null)
      setRendererDragGhost(null)
    })
    const pinnedLayoutAfterAuthoritativeFlush = tracePinnedCommit
      ? captureSidebarPinnedLayoutDebugState()
      : null
    if (tracePinnedCommit && pinnedLayoutAfterAuthoritativeFlush) {
      logSidebarDragDebugAlways('pinned-drag:release:after-authoritative-flush', {
        gestureGeneration: releaseGestureGeneration,
        layout: pinnedLayoutAfterAuthoritativeFlush,
        layoutDelta: diffSidebarPinnedLayoutDebugState(
          pinnedLayoutBeforeCommit,
          pinnedLayoutAfterAuthoritativeFlush,
        ),
        pinnedDropOrder: pinnedDropOrder ?? null,
        pointerId: current.pointerId,
        tabId: current.tabId,
        targetIndex: releasePlan.targetIndex,
      })
    }
    settleSidebarRuntimeReorderPreviewAfterCommit()
    if (tracePinnedCommit) {
      const pinnedLayoutAfterRuntimeSettle = captureSidebarPinnedLayoutDebugState()
      logSidebarDragDebugAlways('pinned-drag:release:after-runtime-settle', {
        gestureGeneration: releaseGestureGeneration,
        layout: pinnedLayoutAfterRuntimeSettle,
        layoutDeltaFromAuthoritativeFlush: diffSidebarPinnedLayoutDebugState(
          pinnedLayoutAfterAuthoritativeFlush,
          pinnedLayoutAfterRuntimeSettle,
        ),
        layoutDeltaFromBeforeCommit: diffSidebarPinnedLayoutDebugState(
          pinnedLayoutBeforeCommit,
          pinnedLayoutAfterRuntimeSettle,
        ),
        pointerId: current.pointerId,
        tabId: current.tabId,
        targetIndex: releasePlan.targetIndex,
      })
    }
    clearSidebarDragScene()
    sourceHoverActiveRef.current = false
    if (current.previewSessionId) {
      void cancelTabTearOutPreview(current.previewSessionId, { mode: 'discard' })
    }
    return
  }

  if (releasePlan.holdNormalRowsForPinnedHandoff) {
    holdNormalRowsForPinnedTabHandoff()
  }

  dragSessionRef.current = null
  if (releasePlan.pendingGroupDrop) {
    updatePendingGroupDrop(releasePlan.pendingGroupDrop)
  }
  if (releasePlan.shouldUnpinSourcePinnedTab) {
    const normalFrameTabIds = current.preparedDragRuntime?.normalFrameTabIds ?? []
    const targetOrderIndex = releasePlan.pendingGroupDrop?.targetOrderIndex ?? 0
    const clampedTargetOrderIndex = Math.max(
      0,
      Math.min(normalFrameTabIds.length, Math.floor(targetOrderIndex)),
    )
    const beforeAnchorTabId = normalFrameTabIds[clampedTargetOrderIndex]
    const afterAnchorTabId = normalFrameTabIds[normalFrameTabIds.length - 1]
    clearPendingGroupDrop()
    setTabPinned(current.tabId, false, {
      ...(beforeAnchorTabId !== undefined
        ? { anchorPosition: 'before' as const, anchorTabId: beforeAnchorTabId }
        : afterAnchorTabId !== undefined
          ? { anchorPosition: 'after' as const, anchorTabId: afterAnchorTabId }
          : {}),
      index: targetOrderIndex,
    })
    if (!authoritativePresentationHandoffApplied) {
      flushSync(() => {
        handOffCommittedSidebarPresentation({ clearTearOutVisuals: false })
      })
    }
    if (releaseStillOwnsGlobalCleanup()) {
      settleSidebarRuntimeReorderPreviewAfterCommit()
    }
    clearSidebarDragScene()
  } else {
    const ghostLanding = settleSidebarDragGhostToTarget(
      releasePlan.pendingGroupDrop?.targetRect ?? releaseProjection?.targetRect ?? null,
    )
    const committed = await commitPendingGroupDrop(current.tabId, {
      onBeforeAuthoritativeSnapshotFold: () => {
        handOffCommittedSidebarPresentation({
          clearTearOutVisuals: false,
          preserveDragGhost: true,
        })
      },
    })
    if (!committed) clearSidebarDragGhostLanding()
    if (!authoritativePresentationHandoffApplied) {
      flushSync(() => {
        handOffCommittedSidebarPresentation({
          clearTearOutVisuals: false,
          preserveDragGhost: committed,
        })
      })
    }
    if (releaseStillOwnsGlobalCleanup()) {
      settleSidebarRuntimeReorderPreviewAfterCommit()
    }
    clearSidebarDragScene()
    await finishCommittedSidebarGhostLanding(ghostLanding)
  }

  if (!current.previewSessionId) {
    sourceHoverActiveRef.current = false
    if (stageAtRelease === 'pressed') {
      void discardTabTearOutPrime()
    }
    return
  }

  const stripRect = readSidebarListClientRect()
  const releasedOutsideStripBand = stripRect
    ? event.clientX < stripRect.left - TAB_TEAR_OUT_DISTANCE_PX ||
      event.clientX > stripRect.right + TAB_TEAR_OUT_DISTANCE_PX
    : false
  const crossWindowHoverActive = sourceHoverActiveRef.current
  const shouldCommit = crossWindowHoverActive || releasedOutsideStripBand

  const previewSessionId = current.previewSessionId
  sourceHoverActiveRef.current = false
  if (stageAtRelease === 'lifting' && shouldCommit) {
    const splitDropDirection = crossWindowHoverActive
      ? null
      : await (window.browserShell as typeof window.browserShell & {
          getTabTearOutSplitIntent: (request: { previewSessionId: string }) => Promise<'left' | 'right' | null>
        }).getTabTearOutSplitIntent({ previewSessionId })
    setReorderingTabId(null)
    setRendererDragGhost(null)
    if (splitDropDirection) {
      const targetClientPoint = { x: event.clientX, y: event.clientY }
      void (async () => {
        try {
          await cancelTabTearOutPreview(previewSessionId, { mode: 'discard' })
          await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()))
          await splitTabWithTab(current.tabId, splitDropDirection, {
            createNewTabForSameSplitDrop: true,
            createNewTabOnSelfDrop: true,
            targetClientPoint,
          })
        } finally {
          setTornOutTabId(null)
        }
      })().catch((error) => {
        console.error('[browser-shell] failed to split tab from tear-out drop', error)
      })
      return
    }
    setTornOutTabId(null)
    void commitTabTearOut(previewSessionId, current.tabId).catch((error) => {
      console.error('[browser-shell] failed to commit tab tear-out', error)
      void cancelTabTearOutPreview(previewSessionId)
    })
    return
  }

  setTornOutTabId(null)
  setReorderingTabId(null)
  setRendererDragGhost(null)
  if (stageAtRelease === 'reordering') {
    void cancelTabTearOutPreview(previewSessionId, { mode: 'discard' })
    return
  }

  void cancelTabTearOutPreview(previewSessionId)
}
