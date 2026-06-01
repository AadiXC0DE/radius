import { flushSync } from 'react-dom'

import {
  decideSidebarTabDrag,
  resolveSidebarDragIntentDirection,
  resolveSidebarDragLeadingEdgeY,
  resolveSidebarSourceGroupPlaceholderSide,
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
  TAB_TEAR_OUT_DISTANCE_PX,
} from '@renderer/features/tabs/lib/sidebar-drag-constants'
import { captureTabElementDataUrl } from '@renderer/features/tabs/lib/sidebar-preview-renderer'
import {
  getScreenPointFromPointer,
  getScreenRect,
  screenRectToClientRect,
} from '@renderer/features/tabs/lib/sidebar-screen-geometry'
import { isSidebarDragDebugEnabled, logSidebarDragDebug } from '@renderer/features/tabs/lib/sidebar-drag-debug-log'
import {
  SIDEBAR_PINNED_BOUNDARY_EXIT_SLOP_PX,
  SIDEBAR_PINNED_BOUNDARY_NORMAL_TAB_EXIT_SLOP_PX,
  SIDEBAR_PINNED_DROP_ZONE_EXIT_SLOP_PX,
  SIDEBAR_PINNED_GROUP_DROP_ZONE_EXIT_SLOP_PX,
  isClientPointInsideSidebarPinnedDropZone,
  isSidebarPinnedBoundaryActive,
  isSidebarPinnedDropLeadingEdgeActive,
  isSidebarPinnedGroupSourceExitActive,
  resolveSidebarPinnedGroupReleasePendingDrop,
  resolveSidebarPinnedGroupBottomDropTarget,
  shouldCommitSidebarPinnedGroupDropOnRelease,
  stabilizeSidebarPinnedGroupDropTarget,
} from '@renderer/features/tabs/lib/sidebar-pinned-section-layout'
import { shouldCommitPinnedTabReorderOnRelease } from '@renderer/features/tabs/groups/tab-groups'
import type { SidebarPointerGestureFlowContext } from '@renderer/features/tabs/hooks/sidebar-pointer-gesture-types'
import type { TabSlotEntry } from '@renderer/features/tabs/lib/sidebar-tab-slot-entries'

function summarizeSidebarPendingDrop(
  pending: {
    previewState?: { kind: string } | null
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

function summarizeSidebarGroupBoundary(boundary: SidebarGroupBoundary | undefined) {
  return boundary
    ? {
        bottom: boundary.bottom,
        top: boundary.top,
      }
    : null
}

function normalPreviewRectFromPointer(event: PointerEvent, stripRect: DOMRect | null) {
  if (!stripRect) return null
  const width = Math.max(
    1,
    stripRect.width - SIDEBAR_TAB_GEOMETRY.groupListPaddingX * 2,
  )
  const height = SIDEBAR_TAB_GEOMETRY.normalHeight
  return {
    x: Math.round(window.screenX + stripRect.left + SIDEBAR_TAB_GEOMETRY.groupListPaddingX),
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

function getNormalFrameTabIds(
  tabs: readonly { tabId: number }[],
  tabGroups: readonly { pinned?: boolean; tabIds: readonly number[] }[],
): number[] {
  const pinnedGroupTabIds = new Set<number>()
  for (const group of tabGroups) {
    if (!group.pinned) continue
    for (const tabId of group.tabIds) pinnedGroupTabIds.add(tabId)
  }
  const normalFrameTabIds: number[] = []
  for (const tab of tabs) {
    if (!pinnedGroupTabIds.has(tab.tabId)) {
      normalFrameTabIds.push(tab.tabId)
    }
  }
  return normalFrameTabIds
}

function getBlockInsertIndex(
  tabIds: readonly number[],
  draggedTabIds: ReadonlySet<number>,
): number {
  let index = 0
  for (const tabId of tabIds) {
    if (draggedTabIds.has(tabId)) return index
    index += 1
  }
  return 0
}

function buildPinnedDropOrder(
  pinnedEntries: readonly TabSlotEntry[],
  tabId: number,
  insertionIndex: number,
): number[] {
  const pinnedTabIdsWithoutDragged = pinnedEntries
    .filter((entry) => !entry.leaves.some((leaf) => leaf.tabId === tabId))
    .map((entry) => entry.tab.tabId)
  const targetIndex = Math.max(
    0,
    Math.min(pinnedTabIdsWithoutDragged.length, Math.floor(insertionIndex)),
  )
  return [
    ...pinnedTabIdsWithoutDragged.slice(0, targetIndex),
    tabId,
    ...pinnedTabIdsWithoutDragged.slice(targetIndex),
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

export function handleSidebarTabPointerMove(
  event: PointerEvent,
  context: SidebarPointerGestureFlowContext,
): false | void {
  const dragDebugEnabled = isSidebarDragDebugEnabled()
  const {
    allowedCollapsedGroupDropRef,
    beginTabTearOutLift,
    beginTabTearOutPreview,
    cancelTabTearOutPreview,
    clearLocalHoverInsertionState,
    collapsedGroupDragOpenRef,
    computePinnedGroupSlotDropTarget,
    computeSidebarSlotDropTarget,
    createSidebarDragPreviewSnapshot,
    dragBoundaryLineCacheRef,
    dragSessionRef,
    findCollapsedGroupTitleAtPointer,
    pendingGroupDropRef,
    readPinnedDropGeometryClientRects,
    readPinnedDropInsertionIndex,
    readPinnedPreviewLayout,
    readSidebarDropInsertionIndex,
    readSidebarInsertionSlotScreenRect,
    readDragPreviewTargetScreenRect,
    readDraggedTabSlotScreenRect,
    readGroupedDropSlotScreenRect,
    readStableGroupBottomClientY,
    readStableGroupTopClientY,
    rendererDragGhost,
    reorderTabBlock,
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
    stripRef,
    tabElementRefs,
    tabGroupIdByTabIdRef,
    tabGroups,
    tabs,
    tabSlotEntriesRef,
    updatePendingGroupDrop,
    updateTabTearOutPreview,
  } = context
  const buildGroupBoundaries = (
    groupIds: readonly (string | null | undefined)[],
    draggedTabIdSet: ReadonlySet<number>,
    tabId: number,
  ) => {
    const groupBoundaries = new Map<string, SidebarGroupBoundary>()
    for (const groupId of new Set(groupIds.filter((id): id is string => Boolean(id)))) {
      if (!tabGroups.some((group) => group.id === groupId)) continue
      let top = readStableGroupTopClientY(groupId)
      let bottom = readStableGroupBottomClientY(groupId, draggedTabIdSet)
      const cachedTop = dragBoundaryLineCacheRef.current.get(`${tabId}:${groupId}:top`)
      const cachedBottom = dragBoundaryLineCacheRef.current.get(`${tabId}:${groupId}:bottom`)
      if (cachedTop !== undefined) top = cachedTop - TAB_GROUP_TOP_ENTRY_CENTER_INSET_PX
      if (cachedBottom !== undefined) bottom = cachedBottom + TAB_GROUP_BOTTOM_ENTRY_CENTER_INSET_PX
      groupBoundaries.set(groupId, { bottom, top })
    }
    return groupBoundaries
  }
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
  const strip = stripRef.current
  const stripRect = strip ? strip.getBoundingClientRect() : null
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
  const pinnedGroupDropZoneRect = current.pinnedGroupDropZoneRect
  const pointer = { clientX: event.clientX, clientY: event.clientY }
  const pendingPinnedGroupMembership =
    pendingGroupDropRef.current?.tabId === current.tabId &&
    pendingGroupDropRef.current.targetGroupId &&
    tabGroups.some((group) =>
      group.id === pendingGroupDropRef.current?.targetGroupId &&
      group.pinned,
    )
      ? pendingGroupDropRef.current
      : null
  const sourcePinnedGroup =
    current.sourceGroupId
      ? tabGroups.find((group) => group.id === current.sourceGroupId)?.pinned === true
      : false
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
            SIDEBAR_PINNED_BOUNDARY_EXIT_SLOP_PX,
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
  if (pinnedDropSurfaceActive !== wasPinnedDropSurfaceActive) {
    setPinnedDropTargetActive(pinnedDropSurfaceActive)
  }
  if (dragDebugEnabled) {
    logSidebarDragDebug('move:zones', {
      cachedPinnedGroupDrop: summarizeSidebarPendingDrop(current.lastPinnedGroupPendingDrop),
      direction: current.lastMainAxisDirection,
      dragStage: current.dragStage,
      leftStripBand,
      pendingGroupDrop: summarizeSidebarPendingDrop(pendingGroupDropRef.current),
      pinnedDropSurfaceActive,
      pinnedDropSurfaceEntered,
      pinnedDropSurfaceRetained,
      pointer: { x: event.clientX, y: event.clientY },
      pointerInPinnedDropZone,
      pointerInPinnedGroupDropZone,
      pointerInPinnedGroupDropZoneCore,
      sourceGroupId: current.sourceGroupId,
      sourcePinned: current.sourcePinned,
      tabId: current.tabId,
    })
  }
  if (!pinnedDropSurfaceActive) {
    if (current.pinnedDropIndex !== null) {
      setPinnedDropPreviewIndex(null)
    }
    current.pinnedDropIndex = null
    current.sourceOrderRestoredForPinnedPreview = false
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
      clearLocalHoverInsertionState()
      updatePendingGroupDrop(null)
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
        const ghost = rendererDragGhost
        const liftRect = ghost
          ? getScreenRect(new DOMRect(ghost.left, ghost.top, ghost.width, ghost.height))
          : getScreenRect(current.tabRect)
        void createSidebarDragPreviewSnapshot(current.tabId, rendererDragGhost?.shape ?? 'normal', liftRect)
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
      resetCollapsedGroupDragOpenDwell()
      clearLocalHoverInsertionState()
      current.visitedPinnedDropSurface = true
      current.normalDropOrderIndex = null
      current.lastPinnedGroupPendingDrop = null
      updatePendingGroupDrop(null)
      if (
        !current.sourcePinned &&
        current.sourceTabOrderIndex !== null &&
        !current.sourceOrderRestoredForPinnedPreview
      ) {
        reorderTabBlock([current.tabId], current.sourceTabOrderIndex)
        current.normalDropOrderIndex = current.sourceTabOrderIndex
        current.sourceOrderRestoredForPinnedPreview = true
      }
      const targetPreviewShape: SidebarTabPreviewShape = 'pinned'
      const pinnedPreviewLayout = readPinnedPreviewLayout(
        { clientX: event.clientX, clientY: event.clientY },
        { sourcePinned: current.sourcePinned, zoneRect: pinnedDropZoneRect },
      )
      const pinnedDropIndex = pinnedPreviewLayout?.index ?? null
      if (current.pinnedDropIndex !== pinnedDropIndex) {
        setPinnedDropPreviewIndex(pinnedDropIndex)
      }
      current.pinnedDropIndex = pinnedDropIndex
      const targetRect = pinnedPreviewLayout?.rect ?? null
      const visualUpdateVersion = nextDragVisualUpdateVersion(current)
      window.requestAnimationFrame(() => {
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
              : rendererDragGhost?.grabOffsetY ?? current.startY - current.tabRect.top
          const ghostLeft =
            current.sourcePinned && targetPreviewShape === 'pinned'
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
      resetCollapsedGroupDragOpenDwell()
      clearLocalHoverInsertionState()
      current.normalDropOrderIndex = null
      current.pinnedDropIndex = null
      setPinnedDropPreviewIndex(null)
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
      const rawDropTarget = computePinnedGroupSlotDropTarget(event.clientY, draggedTabIds, {
        allowedCollapsedGroupId: allowedCollapsedGroupDropRef.current,
        bottomExitBufferPx: TAB_GROUP_BOTTOM_EXIT_BUFFER_PX,
        bottomExitGroupId: effectiveCurrentGroupId,
        draggedSlotBoundaryOffsetPx: TAB_GROUP_DRAGGED_SLOT_BOUNDARY_OFFSET_PX,
        groupTitleTopEntryInsetPx: TAB_GROUP_TOP_ENTRY_CENTER_INSET_PX,
      })
      let dropTarget = resolveSidebarPinnedGroupBottomDropTarget({
        dropTarget: rawDropTarget,
        pinnedGroupDropZoneRect,
        preferBottomDropTarget:
          !pendingMembership &&
          !current.sourcePinned &&
          !sourcePinnedGroup &&
          current.lastMainAxisDirection === 'up',
        pointerClientY: event.clientY,
        tabGroups,
      })
      dropTarget = stabilizeSidebarPinnedGroupDropTarget({
        dropTarget,
        isPinnedGroupId: (groupId) =>
          tabGroups.some((group) => group.id === groupId && group.pinned),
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
        updatePendingGroupDrop(null)
        return
      }

      const targetGroupTabIndex = dropTarget.targetGroup?.tabIndex ?? 0
      const sourceGroupId = current.sourcePinned ? null : current.sourceGroupId
      const targetRect =
        readGroupedDropSlotScreenRect(targetGroupId, targetGroupTabIndex) ??
        readSidebarInsertionSlotScreenRect(0, 'grouped') ??
        normalPreviewRectFromPointer(event, stripRect)
      const nextPendingGroupDrop = {
        previewState: {
          direction: current.lastMainAxisDirection,
          kind: 'insideGroup' as const,
          sourceGroupId,
          targetGroupId,
          targetGroupTabIndex,
          targetOrderIndex: dropTarget.orderIndex,
        },
        sourceGroupId,
        tabId: current.tabId,
        tabIds: draggedTabIds,
        targetGroupTabIndex,
        targetGroupId,
        targetOrderIndex: dropTarget.orderIndex,
        targetRect,
      }
      const previousPendingGroupDrop = pendingGroupDropRef.current
      current.lastPinnedGroupPendingDrop = nextPendingGroupDrop
      if (dragDebugEnabled) {
        logSidebarDragDebug('move:pinned-group-target', {
          dropTarget,
          nextPendingGroupDrop: summarizeSidebarPendingDrop(nextPendingGroupDrop),
          pendingMembership: summarizeSidebarPendingDrop(pendingMembership),
          pointer: { x: event.clientX, y: event.clientY },
          pointerInPinnedGroupDropZoneCore,
          previousPendingGroupDrop: summarizeSidebarPendingDrop(previousPendingGroupDrop),
          preservePendingTarget: !pointerInPinnedGroupDropZoneCore,
          rawDropTarget,
          sourceGroupId,
          targetGroupId,
          targetGroupPinned: tabGroups.some((group) => group.id === targetGroupId && group.pinned),
          targetGroupTabIndex,
          tabId: current.tabId,
        })
      }
      updatePendingGroupDrop(nextPendingGroupDrop)
      if (
        previousPendingGroupDrop?.tabId !== current.tabId ||
        previousPendingGroupDrop.targetOrderIndex !== dropTarget.orderIndex ||
        previousPendingGroupDrop.targetGroupId !== targetGroupId ||
        previousPendingGroupDrop.targetGroupTabIndex !== targetGroupTabIndex
      ) {
        window.browserShell.performTearOutHapticFeedback('alignment')
      }

      const visualUpdateVersion = nextDragVisualUpdateVersion(current)
      window.requestAnimationFrame(() => {
        const activeSession = dragSessionRef.current
        if (
          !activeSession ||
          activeSession.previewSessionId !== current.previewSessionId ||
          activeSession.visualUpdateVersion !== visualUpdateVersion
        ) return
        const previewTargetRect = readDragPreviewTargetScreenRect(current.tabId) ?? targetRect
        if (!previewTargetRect) return

        const clientRect = screenRectToClientRect(previewTargetRect)
        const grabOffsetY = rendererDragGhost?.grabOffsetY ?? current.startY - current.tabRect.top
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

      const grabOffsetY = rendererDragGhost?.grabOffsetY ?? current.startY - current.tabRect.top
      const projectedDraggedTabTop = event.clientY - grabOffsetY
      const projectedDraggedTabCenter = projectedDraggedTabTop + SIDEBAR_TAB_GEOMETRY.normalHeight / 2
      const projectedDraggedTabBottom = projectedDraggedTabTop + SIDEBAR_TAB_GEOMETRY.normalHeight
      const normalFrameTabIds = getNormalFrameTabIds(tabs, tabGroups)
      const pendingDwellDrop = pendingGroupDropRef.current
      const pendingMembership = pendingDwellDrop?.tabId === current.tabId
        ? pendingDwellDrop
        : null
      const effectiveCurrentInsertIndex =
        pendingMembership?.targetOrderIndex ??
        current.normalDropOrderIndex ??
        0
      const rawDropTarget = computeSidebarSlotDropTarget(projectedDraggedTabCenter, [current.tabId], {
        allowedCollapsedGroupId: allowedCollapsedGroupDropRef.current,
        bottomExitBufferPx: TAB_GROUP_BOTTOM_EXIT_BUFFER_PX,
        bottomExitGroupId: pendingMembership ? pendingMembership.targetGroupId : null,
        draggedSlotBoundaryOffsetPx: TAB_GROUP_DRAGGED_SLOT_BOUNDARY_OFFSET_PX,
        groupTitleTopEntryInsetPx: TAB_GROUP_TOP_ENTRY_CENTER_INSET_PX,
      })
      const slotMovementDirection = resolveSidebarDragIntentDirection({
        currentInsertIndex: effectiveCurrentInsertIndex,
        pendingMembership,
        pointerDirection: current.lastMainAxisDirection,
        sourceInsertIndex: null,
        targetOrderIndex: rawDropTarget.orderIndex,
      })
      const projectedLeadingEdgeY = resolveSidebarDragLeadingEdgeY({
        direction: slotMovementDirection,
        projectedDraggedTabBottom,
        projectedDraggedTabTop,
        reorderAdvancePx: pendingMembership ? TAB_REORDER_ADVANCE_PX : 0,
        sourceArea: pendingMembership ? 'normal' : 'pinned',
      })
      const effectiveCurrentGroupId = pendingMembership
        ? pendingMembership.targetGroupId
        : null
      const leadingEdgeDropTarget = computeSidebarSlotDropTarget(projectedLeadingEdgeY, [current.tabId], {
        allowedCollapsedGroupId: allowedCollapsedGroupDropRef.current,
        bottomExitBufferPx: TAB_GROUP_BOTTOM_EXIT_BUFFER_PX,
        bottomExitGroupId: effectiveCurrentGroupId,
        draggedSlotBoundaryOffsetPx: TAB_GROUP_DRAGGED_SLOT_BOUNDARY_OFFSET_PX,
        groupTitleTopEntryInsetPx: TAB_GROUP_TOP_ENTRY_CENTER_INSET_PX,
      })
      const draggedTabIdSet = new Set([current.tabId])
      const groupBoundaries = buildGroupBoundaries([
        effectiveCurrentGroupId,
        current.lastExitedGroupId,
        leadingEdgeDropTarget.targetGroup?.groupId,
        pendingMembership?.targetGroupId,
        rawDropTarget.targetGroup?.groupId,
      ], draggedTabIdSet, current.tabId)
      const decision = decideSidebarTabDrag({
        currentGroupId: null,
        direction: current.lastMainAxisDirection,
        draggedTabIds: [current.tabId],
        geometry: {
          groupBoundaries,
          projectedDraggedTabBottom,
          projectedDraggedTabCenter,
          projectedDraggedTabTop,
        },
        leadingEdgeDropTarget,
        memory: {
          lastExitedGroupDirection: current.lastExitedGroupDirection,
          lastExitedGroupId: current.lastExitedGroupId,
        },
        pendingMembership,
        policy: SIDEBAR_DRAG_POLICY,
        rawDropTarget,
        sourceGroupId: null,
        tabGroups,
        tabOrder: normalFrameTabIds,
      })
      current.lastExitedGroupId = decision.memory.lastExitedGroupId
      current.lastExitedGroupDirection = decision.memory.lastExitedGroupDirection
      const dropTarget = {
        orderIndex: decision.orderIndex,
        targetGroup: decision.targetGroup,
      }
      if (dropTarget.targetGroup) {
        const boundary = groupBoundaries.get(dropTarget.targetGroup.groupId)
        const targetGroup = tabGroups.find((group) => group.id === dropTarget.targetGroup?.groupId) ?? null
        if ((dropTarget.targetGroup.tabIndex ?? -1) <= 0 && boundary?.top !== null && boundary?.top !== undefined) {
          dragBoundaryLineCacheRef.current.set(
            `${current.tabId}:${dropTarget.targetGroup.groupId}:top`,
            boundary.top + TAB_GROUP_TOP_ENTRY_CENTER_INSET_PX,
          )
        }
        if (
          targetGroup &&
          (dropTarget.targetGroup.tabIndex ?? -1) >= targetGroup.tabIds.length &&
          boundary?.bottom !== null &&
          boundary?.bottom !== undefined
        ) {
          dragBoundaryLineCacheRef.current.set(
            `${current.tabId}:${dropTarget.targetGroup.groupId}:bottom`,
            boundary.bottom - TAB_GROUP_BOTTOM_ENTRY_CENTER_INSET_PX,
          )
        }
      }
      const targetGroupId = dropTarget.targetGroup?.groupId ?? null
      const targetGroupTabIndex = dropTarget.targetGroup?.tabIndex ?? null
      const targetPreviewShape: SidebarTabPreviewShape =
        decision.previewState.kind === 'insideGroup' ? 'grouped' : 'normal'
      const effectiveGroupTabIndex = pendingMembership
        ? pendingMembership.targetGroupTabIndex
        : null
      const groupChanged =
        targetGroupId !== effectiveCurrentGroupId ||
        targetGroupTabIndex !== effectiveGroupTabIndex
      const orderChanged = dropTarget.orderIndex !== effectiveCurrentInsertIndex
      const insertionIndex = readSidebarDropInsertionIndex(
        dropTarget.orderIndex,
        dropTarget.targetGroup,
      ) ?? 0
      const insertionRect = readSidebarInsertionSlotScreenRect(insertionIndex, targetPreviewShape)
      const targetRect = targetGroupId
        ? readGroupedDropSlotScreenRect(targetGroupId, targetGroupTabIndex ?? 0) ?? insertionRect
        : insertionRect ?? normalPreviewRectFromPointer(event, stripRect)

      const nextPendingGroupDrop = {
        previewState: decision.previewState,
        sourceGroupId: null,
        tabId: current.tabId,
        tabIds: [current.tabId],
        targetGroupTabIndex,
        targetGroupId,
        targetOrderIndex: dropTarget.orderIndex,
        targetRect,
      }
      const previousPendingGroupDrop = pendingGroupDropRef.current
      current.lastPinnedGroupPendingDrop = null
      if (!pendingMembership || orderChanged || groupChanged) {
        current.normalDropOrderIndex = dropTarget.orderIndex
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
      window.requestAnimationFrame(() => {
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
          const dropTarget = computeSidebarSlotDropTarget(activeSession.latestClientY, [activeSession.tabId], {
            allowedCollapsedGroupId: groupId,
            bottomExitBufferPx: TAB_GROUP_BOTTOM_EXIT_BUFFER_PX,
            bottomExitGroupId: groupId,
            draggedSlotBoundaryOffsetPx: TAB_GROUP_DRAGGED_SLOT_BOUNDARY_OFFSET_PX,
            groupTitleTopEntryInsetPx: TAB_GROUP_TOP_ENTRY_CENTER_INSET_PX,
          })
          updatePendingGroupDrop({
            previewState: {
              direction: activeSession.lastMainAxisDirection,
              kind: 'insideGroup',
              sourceGroupId: tabGroupIdByTabIdRef.current.get(activeSession.tabId) ?? null,
              targetGroupId: groupId,
              targetGroupTabIndex: dropTarget.targetGroup?.tabIndex ?? 0,
              targetOrderIndex: dropTarget.orderIndex,
            },
            sourceGroupId: tabGroupIdByTabIdRef.current.get(activeSession.tabId) ?? null,
            tabId: activeSession.tabId,
            tabIds: activeSession.draggedTabIds,
            targetGroupTabIndex: dropTarget.targetGroup?.tabIndex ?? 0,
            targetGroupId: groupId,
            targetOrderIndex: dropTarget.orderIndex,
            targetRect: readGroupedDropSlotScreenRect(groupId, dropTarget.targetGroup?.tabIndex ?? 0),
          })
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
      ? tabGroups.find((group) => group.id === current.sourceGroupId) ?? null
      : null
    const blockTabIdSet = new Set(draggedTabIds)
    const normalFrameTabIds = getNormalFrameTabIds(tabs, tabGroups)
    const currentInsertIndex = getBlockInsertIndex(normalFrameTabIds, blockTabIdSet)
    if (current.normalSourceOrderIndex === null) {
      current.normalSourceOrderIndex = currentInsertIndex
    }
    const effectiveCurrentInsertIndex = current.normalDropOrderIndex ?? currentInsertIndex
    const rawDropTarget = computeSidebarSlotDropTarget(projectedDraggedTabCenter, draggedTabIds, {
      allowedCollapsedGroupId: allowedCollapsedGroupDropRef.current,
      bottomExitBufferPx: TAB_GROUP_BOTTOM_EXIT_BUFFER_PX,
      bottomExitGroupId: effectiveCurrentGroupId,
      draggedSlotBoundaryOffsetPx: TAB_GROUP_DRAGGED_SLOT_BOUNDARY_OFFSET_PX,
      groupTitleTopEntryInsetPx: TAB_GROUP_TOP_ENTRY_CENTER_INSET_PX,
    })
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
    const leadingEdgeDropTarget = computeSidebarSlotDropTarget(projectedLeadingEdgeY, draggedTabIds, {
      allowedCollapsedGroupId: allowedCollapsedGroupDropRef.current,
      bottomExitBufferPx: TAB_GROUP_BOTTOM_EXIT_BUFFER_PX,
      bottomExitGroupId: effectiveCurrentGroupId,
      draggedSlotBoundaryOffsetPx: TAB_GROUP_DRAGGED_SLOT_BOUNDARY_OFFSET_PX,
      groupTitleTopEntryInsetPx: TAB_GROUP_TOP_ENTRY_CENTER_INSET_PX,
    })
    const draggedTabIdSet = blockTabIdSet
    const groupBoundaries = buildGroupBoundaries([
      current.sourceGroupId,
      currentGroupId,
      effectiveCurrentGroupId,
      current.lastExitedGroupId,
      leadingEdgeDropTarget.targetGroup?.groupId,
      pendingMembership?.targetGroupId,
      rawDropTarget.targetGroup?.groupId,
    ], draggedTabIdSet, current.tabId)
    const decision = decideSidebarTabDrag({
      currentGroupId,
      direction: current.lastMainAxisDirection,
      draggedTabIds,
      geometry: {
        groupBoundaries,
        projectedDraggedTabBottom,
        projectedDraggedTabCenter,
        projectedDraggedTabTop,
      },
      leadingEdgeDropTarget,
      memory: {
        lastExitedGroupDirection: current.lastExitedGroupDirection,
        lastExitedGroupId: current.lastExitedGroupId,
      },
      pendingMembership,
      policy: SIDEBAR_DRAG_POLICY,
      rawDropTarget,
      sourceGroupId: current.sourceGroupId,
      tabGroups,
      tabOrder: normalFrameTabIds,
    })
    current.lastExitedGroupId = decision.memory.lastExitedGroupId
    current.lastExitedGroupDirection = decision.memory.lastExitedGroupDirection
    let dropTarget = {
      orderIndex: decision.orderIndex,
      targetGroup: decision.targetGroup,
    }
    let previewState = decision.previewState
    const shouldUsePinnedGroupExitTopSlot =
      sourceGroup?.pinned === true &&
      dropTarget.targetGroup === null &&
      pinnedGroupDropZoneRect !== null &&
      projectedDraggedTabTop <=
        pinnedGroupDropZoneRect.bottom + SIDEBAR_TAB_GEOMETRY.normalHeight
    if (shouldUsePinnedGroupExitTopSlot) {
      dropTarget = {
        orderIndex: 0,
        targetGroup: null,
      }
      previewState = {
        direction: current.lastMainAxisDirection,
        kind: 'outside',
        sourceGroupId: current.sourceGroupId,
        targetGroupId: null,
        targetGroupTabIndex: null,
        targetOrderIndex: 0,
      }
    }
    if (dropTarget.targetGroup) {
      const boundary = groupBoundaries.get(dropTarget.targetGroup.groupId)
      const targetGroup = tabGroups.find((group) => group.id === dropTarget.targetGroup?.groupId) ?? null
      if ((dropTarget.targetGroup.tabIndex ?? -1) <= 0 && boundary?.top !== null && boundary?.top !== undefined) {
        dragBoundaryLineCacheRef.current.set(
          `${current.tabId}:${dropTarget.targetGroup.groupId}:top`,
          boundary.top + TAB_GROUP_TOP_ENTRY_CENTER_INSET_PX,
        )
      }
      if (
        targetGroup &&
        (dropTarget.targetGroup.tabIndex ?? -1) >= targetGroup.tabIds.length &&
        boundary?.bottom !== null &&
        boundary?.bottom !== undefined
      ) {
        dragBoundaryLineCacheRef.current.set(
          `${current.tabId}:${dropTarget.targetGroup.groupId}:bottom`,
          boundary.bottom - TAB_GROUP_BOTTOM_ENTRY_CENTER_INSET_PX,
        )
      }
    }
    const targetPreviewShape: SidebarTabPreviewShape =
      previewState.kind === 'insideGroup' ? 'grouped' : 'normal'
    if (
      pendingDwellDrop?.tabId === current.tabId &&
      pendingDwellDrop.targetGroupId &&
      pendingDwellDrop.targetGroupId !== (dropTarget.targetGroup?.groupId ?? null)
    ) {
      current.lastPinnedGroupPendingDrop = null
      updatePendingGroupDrop(null)
    }
    const currentGroup = currentGroupId
      ? tabGroups.find((group) => group.id === currentGroupId)
      : null
    const currentGroupIndex = currentGroup
      ? currentGroup.tabIds.indexOf(current.tabId)
      : -1
    const targetGroupId = dropTarget.targetGroup?.groupId ?? null
    const sourceGroupPlaceholderSide = resolveSidebarSourceGroupPlaceholderSide({
      direction: current.lastMainAxisDirection,
      previousSide: pendingMembership?.sourceGroupPlaceholderSide ?? null,
      sourceGroupId: current.sourceGroupId,
      sourceTabOrderIndex: current.sourceTabOrderIndex,
      targetGroupId,
      targetOrderIndex: dropTarget.orderIndex,
    })
    const effectiveGroupTabIndex = pendingMembership
      ? pendingMembership.targetGroupTabIndex ?? -1
      : currentGroupIndex
    const targetGroupTabIndex = dropTarget.targetGroup?.tabIndex ?? -1
    const groupChanged =
      targetGroupId !== effectiveCurrentGroupId ||
      targetGroupTabIndex !== effectiveGroupTabIndex
    const sourceGroupPlaceholderSideChanged =
      Boolean(pendingMembership) &&
      (pendingMembership?.sourceGroupPlaceholderSide ?? null) !== sourceGroupPlaceholderSide
    const orderChanged = dropTarget.orderIndex !== effectiveCurrentInsertIndex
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
      reorderTabBlock(draggedTabIds, dropTarget.orderIndex)
      current.normalDropOrderIndex = dropTarget.orderIndex
      const nextPendingGroupDrop =
        targetGroupId !== current.sourceGroupId || targetGroupId !== null
          ? {
              previewState,
              sourceGroupPlaceholderSide,
              sourceGroupId: current.sourceGroupId,
              tabId: current.tabId,
              tabIds: draggedTabIds,
              targetGroupTabIndex: dropTarget.targetGroup?.tabIndex ?? null,
              targetGroupId,
              targetOrderIndex: dropTarget.orderIndex,
              targetRect: targetGroupId
                ? readGroupedDropSlotScreenRect(targetGroupId, dropTarget.targetGroup?.tabIndex ?? 0)
                : null,
            }
          : null
      current.lastPinnedGroupPendingDrop =
        nextPendingGroupDrop &&
        nextPendingGroupDrop.targetGroupId &&
        tabGroups.some((group) => group.id === nextPendingGroupDrop.targetGroupId && group.pinned)
          ? nextPendingGroupDrop
          : null
      if (dragDebugEnabled) {
        logSidebarDragDebug('move:normal-target', {
          decisionPreviewKind: previewState.kind,
          dropTarget: summarizeSidebarDropTarget(dropTarget),
          effectiveCurrentGroupId,
          groupChanged,
          nextPendingGroupDrop: summarizeSidebarPendingDrop(nextPendingGroupDrop),
          orderChanged,
          pendingMembership: summarizeSidebarPendingDrop(pendingMembership),
          pointer: { x: event.clientX, y: event.clientY },
          rawDropTarget: summarizeSidebarDropTarget(rawDropTarget),
          leadingEdgeDropTarget: summarizeSidebarDropTarget(leadingEdgeDropTarget),
          sourceGroupId: current.sourceGroupId,
          sourceGroupPlaceholderSide,
          sourceGroupPlaceholderSideChanged,
          tabId: current.tabId,
        })
      }
      updatePendingGroupDrop(nextPendingGroupDrop)
      const alignmentHapticKey = [
        'normal',
        previewState.kind,
        targetGroupId ?? 'ungrouped',
        dropTarget.targetGroup?.tabIndex ?? 'none',
        dropTarget.orderIndex,
        sourceGroupPlaceholderSide ?? 'none',
      ].join(':')
      if (current.lastAlignmentHapticKey !== alignmentHapticKey) {
        current.lastAlignmentHapticKey = alignmentHapticKey
        window.browserShell.performTearOutHapticFeedback('alignment')
      }
    }
    const visualUpdateVersion = nextDragVisualUpdateVersion(current)
    window.requestAnimationFrame(() => {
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
        const grabOffsetY = rendererDragGhost?.grabOffsetY ?? current.startY - current.tabRect.top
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
    if (current.sourcePinned && pointerInPinnedDropZone) {
      pinnedDropIndex = readPinnedDropInsertionIndex(
        { clientX: event.clientX, clientY: event.clientY },
        { sourcePinned: true },
      )
      current.pinnedDropIndex = pinnedDropIndex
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
      if (current.sourcePinned && pointerInPinnedDropZone) {
        setPinnedDropPreviewIndex(pinnedDropIndex)
      }
    })

    // Keep the React ghost as the visible tab; native starts hidden only
    // so its compact split-drop panels are available during reorders.
    void createSidebarDragPreviewSnapshot(draggedTabId, initialPreviewShape, initialTabRect)
      .catch(() => undefined)
      .then((tabSnapshotDataUrl) => (
        tabSnapshotDataUrl ??
        captureTabElementDataUrl(tabElementRefs.current.get(draggedTabId) ?? null, initialTabRect)
      ))
      .then((tabSnapshotDataUrl) => {
        current.previewSnapshotShape = initialPreviewShape
        current.previewSnapshotWidth = Math.round(initialTabRect.width)
        if (initialPreviewShape === 'normal') {
          current.normalSnapshotDataUrl = tabSnapshotDataUrl
        }
        return beginTabTearOutPreview(draggedTabId, screenPoint, initialTabRect, {
          alphaOverride: 0,
          initialPhase: 'reordering',
          orientation: 'vertical',
          tabSnapshotDataUrl,
        })
      })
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

        if (latest.dragStage === 'lifting') {
          setRendererDragGhost(null)
          setReorderingTabId(null)
          setTornOutTabId(draggedTabId)
          void beginTabTearOutLift(result.previewSessionId).catch((error) => {
            console.error('[browser-shell] failed to begin tab tear-out lift', error)
          })
          scheduleUpdatePreview(result.previewSessionId, latest.latestScreenPoint, {
            alphaOverride: 1,
            phase: 'lifting',
          })
          return
        }

        const pendingGroupDrop =
          pendingGroupDropRef.current?.tabId === draggedTabId
            ? pendingGroupDropRef.current
            : null
        const replayTabRect =
          pendingGroupDrop
            ? readDragPreviewTargetScreenRect(draggedTabId)
            : readDraggedTabSlotScreenRect(draggedTabId)
        const replayPreviewShape: SidebarTabPreviewShape =
          pendingGroupDrop
            ? (pendingGroupDrop.targetGroupId ? 'grouped' : 'normal')
            : (tabGroupIdByTabIdRef.current.get(draggedTabId) ? 'grouped' : 'normal')
        const replayNeedsSnapshot =
          replayTabRect &&
          (latest.previewSnapshotShape !== replayPreviewShape ||
            latest.previewSnapshotWidth !== Math.round(replayTabRect.width))
        const replaySnapshotPromise = replayNeedsSnapshot
          ? (
              replayPreviewShape === 'normal' && latest.normalSnapshotDataUrl
                ? Promise.resolve(latest.normalSnapshotDataUrl)
                : createSidebarDragPreviewSnapshot(draggedTabId, replayPreviewShape, replayTabRect)
            )
          : Promise.resolve(undefined)

        void replaySnapshotPromise
          .catch(() => undefined)
          .then((tabSnapshotDataUrl) => {
            const activeSession = dragSessionRef.current
            if (!activeSession || activeSession.previewSessionId !== result.previewSessionId) return
            if (activeSession.dragStage !== 'reordering') return
            if (replayTabRect) {
              activeSession.previewSnapshotShape = replayPreviewShape
              activeSession.previewSnapshotWidth = Math.round(replayTabRect.width)
            }
            scheduleUpdatePreview(result.previewSessionId, activeSession.latestScreenPoint, {
              alphaOverride: 0,
              phase: 'reordering',
              tabRect: replayTabRect ?? undefined,
              tabSnapshotDataUrl,
            })
          })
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
  event: PointerEvent,
  context: SidebarPointerGestureFlowContext,
): Promise<false | void> {
  const {
    allowedCollapsedGroupDropRef,
    cancelTabTearOutPreview,
    clearLocalHoverInsertionState,
    commitPendingGroupDrop,
    commitTabTearOut,
    computePinnedGroupSlotDropTarget,
    discardTabTearOutPrime,
    dragSessionRef,
    pendingGroupDropRef,
    holdNormalRowsForPinnedTabHandoff,
    readGroupedDropSlotScreenRect,
    readPinnedDropGeometryClientRects,
    readPinnedDropInsertionIndex,
    resetCollapsedGroupDragOpenDwell,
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
    stripRef,
    tabGroupIdByTabIdRef,
    tabGroups,
    tabSlotEntriesRef,
    updatePendingGroupDrop,
  } = context
  const current = dragSessionRef.current
  if (!current || event.pointerId !== current.pointerId) {
    return false
  }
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
  const releasedPinnedGroupDropZoneRect =
    current.pinnedGroupDropZoneRect ?? cloneDropZoneRect(releasedLivePinnedGroupDropZoneRect)
  const releasePendingPinnedGroupMembership =
    pendingGroupDropRef.current?.tabId === current.tabId &&
    pendingGroupDropRef.current.targetGroupId &&
    tabGroups.some((group) =>
      group.id === pendingGroupDropRef.current?.targetGroupId &&
      group.pinned,
    )
      ? pendingGroupDropRef.current
      : null
  const releaseSourcePinnedGroup =
    current.sourceGroupId
      ? tabGroups.find((group) => group.id === current.sourceGroupId)?.pinned === true
      : false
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
  const releasedLeadingEdgeInPinnedDropZone = isSidebarPinnedDropLeadingEdgeActive(
    {
      clientX: event.clientX,
      direction: current.lastMainAxisDirection,
      leadingEdgeY: event.clientY - releasedSourceGrabOffsetY,
    },
    releasedPinnedDropZoneRect,
    current.pinnedDropSurfaceLatched
      ? SIDEBAR_PINNED_DROP_ZONE_EXIT_SLOP_PX
      : undefined,
  )
  const releasedInPinnedBoundary = isSidebarPinnedBoundaryActive(
    {
      clientX: event.clientX,
      leadingEdgeY: event.clientY - releasedSourceGrabOffsetY,
      pointerY: event.clientY,
      sourcePinned: current.sourcePinned,
    },
    releasedPinnedBoundary,
    current.pinnedDropSurfaceLatched
      ? SIDEBAR_PINNED_BOUNDARY_EXIT_SLOP_PX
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
  const finalPinnedDropIndex = current.pinnedDropIndex ?? releasedPinnedDropIndex
  resetCollapsedGroupDragOpenDwell()
  const stageAtRelease = current.dragStage
  logSidebarDragDebug('release:start', {
    cachedPinnedGroupDrop: summarizeSidebarPendingDrop(current.lastPinnedGroupPendingDrop),
    finalPinnedDropIndex,
    pendingGroupDrop: summarizeSidebarPendingDrop(pendingGroupDropRef.current),
    pointer: { x: event.clientX, y: event.clientY },
    releasePendingPinnedGroupMembership: summarizeSidebarPendingDrop(releasePendingPinnedGroupMembership),
    releasedInPinnedBoundary,
    releasedInPinnedDropZone,
    releasedInPinnedGroupDropZone,
    releasedInPinnedGroupDropZoneCore,
    releasedPinnedDropIndex,
    releasedPinnedGroupSourceExitActive,
    releasedPointerInPinnedDropZone,
    releaseSourcePinnedGroup,
    sourceGroupId: current.sourceGroupId,
    sourcePinned: current.sourcePinned,
    stageAtRelease,
    tabId: current.tabId,
  })
  if (releasedInPinnedGroupDropZone && stageAtRelease !== 'pressed') {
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
      preferBottomDropTarget:
        !pendingMembership &&
        !current.sourcePinned &&
        !releaseSourcePinnedGroup &&
        current.lastMainAxisDirection === 'up',
      pointerClientY: event.clientY,
      tabGroups,
    })
    dropTarget = stabilizeSidebarPinnedGroupDropTarget({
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
      const nextPendingGroupDrop = {
        previewState: {
          direction: current.lastMainAxisDirection,
          kind: 'insideGroup' as const,
          sourceGroupId,
          targetGroupId,
          targetGroupTabIndex,
          targetOrderIndex: dropTarget.orderIndex,
        },
        sourceGroupId,
        tabId: current.tabId,
        tabIds: draggedTabIds,
        targetGroupTabIndex,
        targetGroupId,
        targetOrderIndex: dropTarget.orderIndex,
        targetRect: readGroupedDropSlotScreenRect(targetGroupId, targetGroupTabIndex),
      }
      current.lastPinnedGroupPendingDrop = nextPendingGroupDrop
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
      updatePendingGroupDrop(nextPendingGroupDrop)
    } else {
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

  const releasePinnedGroupPendingDrop = resolveSidebarPinnedGroupReleasePendingDrop({
    fallbackPendingGroupDrop: current.lastPinnedGroupPendingDrop,
    pendingGroupDrop: pendingGroupDropRef.current,
    tabGroups,
    tabId: current.tabId,
  })
  logSidebarDragDebug('release:commit-decision', {
    cachedPinnedGroupDrop: summarizeSidebarPendingDrop(current.lastPinnedGroupPendingDrop),
    pendingGroupDrop: summarizeSidebarPendingDrop(pendingGroupDropRef.current),
    releasePinnedGroupPendingDrop: summarizeSidebarPendingDrop(releasePinnedGroupPendingDrop),
    shouldCommit: shouldCommitSidebarPinnedGroupDropOnRelease({
      pendingGroupDrop: releasePinnedGroupPendingDrop,
      stageAtRelease,
      tabGroups,
      tabId: current.tabId,
    }),
    stageAtRelease,
    tabId: current.tabId,
  })
  if (
    shouldCommitSidebarPinnedGroupDropOnRelease({
      pendingGroupDrop: releasePinnedGroupPendingDrop,
      stageAtRelease,
      tabGroups,
      tabId: current.tabId,
    })
  ) {
    dragSessionRef.current = null
    flushSync(() => {
      updatePendingGroupDrop(releasePinnedGroupPendingDrop)
      commitPendingGroupDrop(current.tabId)
      setDraggingTabId(null)
      setDragSourceGroupPlaceholder(null)
      setPinnedDropPreviewIndex(null)
      setPinnedDropTargetActive(false)
      clearLocalHoverInsertionState()
      setTornOutTabId(null)
      setReorderingTabId(null)
      setRendererDragGhost(null)
    })
    sourceHoverActiveRef.current = false
    if (current.previewSessionId) {
      void cancelTabTearOutPreview(current.previewSessionId, { mode: 'discard' })
    }
    return
  }

  const shouldPinTab =
    !current.sourcePinned &&
    stageAtRelease !== 'pressed' &&
    releasedInPinnedDropZone
  const shouldUnpinTab =
    current.sourcePinned &&
    stageAtRelease !== 'pressed' &&
    !releasedInPinnedDropZone
  const shouldReorderPinnedTab =
    shouldCommitPinnedTabReorderOnRelease({
      finalPinnedDropIndex,
      releasedInPinnedDropZone,
      sourcePinned: current.sourcePinned,
      stageAtRelease,
    })
  if (shouldPinTab || shouldUnpinTab || shouldReorderPinnedTab) {
    const pinnedDropOrder =
      shouldPinTab || shouldReorderPinnedTab
        ? buildPinnedDropOrder(
            tabSlotEntriesRef.current.filter((entry) => entry.tab.pinned),
            current.tabId,
            finalPinnedDropIndex ?? Number.MAX_SAFE_INTEGER,
        )
        : undefined
    dragSessionRef.current = null
    if (shouldPinTab || shouldReorderPinnedTab) {
      holdNormalRowsForPinnedTabHandoff()
    }
    flushSync(() => {
      commitPendingGroupDrop(current.tabId)
      setTabPinned(current.tabId, shouldPinTab || shouldReorderPinnedTab, {
        index: shouldPinTab || shouldReorderPinnedTab ? finalPinnedDropIndex : null,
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
    sourceHoverActiveRef.current = false
    if (current.previewSessionId) {
      void cancelTabTearOutPreview(current.previewSessionId, { mode: 'discard' })
    }
    return
  }

  if (current.visitedPinnedDropSurface && stageAtRelease !== 'pressed') {
    holdNormalRowsForPinnedTabHandoff()
  }

  commitPendingGroupDrop(current.tabId)
  dragSessionRef.current = null
  setDraggingTabId(null)
  setDragSourceGroupPlaceholder(null)
  setPinnedDropPreviewIndex(null)
  setPinnedDropTargetActive(false)
  clearLocalHoverInsertionState()

  if (!current.previewSessionId) {
    setTornOutTabId(null)
    setReorderingTabId(null)
    setRendererDragGhost(null)
    sourceHoverActiveRef.current = false
    if (stageAtRelease === 'pressed') {
      void discardTabTearOutPrime()
    }
    return
  }

  const strip = stripRef.current
  const stripRect = strip ? strip.getBoundingClientRect() : null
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
    setTornOutTabId(null)
    setReorderingTabId(null)
    setRendererDragGhost(null)
    if (splitDropDirection) {
      void (async () => {
        await cancelTabTearOutPreview(previewSessionId, { mode: 'discard' })
        await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()))
        await splitTabWithTab(current.tabId, splitDropDirection)
      })().catch((error) => {
        console.error('[browser-shell] failed to split tab from tear-out drop', error)
      })
      return
    }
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
