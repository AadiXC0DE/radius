import { flushSync } from 'react-dom'

import {
  SIDEBAR_TAB_GEOMETRY,
  TAB_REORDER_DISTANCE_PX,
  TAB_REORDER_REVERSE_HYSTERESIS_PX,
  TAB_TEAR_OUT_DISTANCE_PX,
} from '@renderer/features/tabs/lib/sidebar-drag-constants'
import {
  resolveSidebarGroupSourceBandCrossing,
  resolveSidebarGroupSourceBandReorder,
  resolveSidebarGroupTargetBandReverseDirection,
} from '@renderer/features/tabs/lib/sidebar-drag-model'
import {
  resolveSidebarPinnedGroupReorderTargetIndex,
  shouldPrioritizePinnedGroupReorderInPinnedArea,
} from '@renderer/features/tabs/lib/sidebar-pinned-section-layout'
import {
  shouldEnterSidebarPinnedGroupSectionByDirectionalEdge,
  shouldExitSidebarPinnedGroupSectionByDirectionalEdge,
} from '@renderer/features/tabs/lib/sidebar-sections'
import { createSidebarGroupPreviewDataUrl } from '@renderer/features/tabs/lib/sidebar-preview-renderer'
import {
  getScreenPointFromPointer,
  getScreenRect,
} from '@renderer/features/tabs/lib/sidebar-screen-geometry'
import {
  logSidebarDragDebug,
  logSidebarDragDebugAlways,
  // #region DEBUG
  logSidebarEmptyGroupReorderDebug,
  // #endregion DEBUG
} from '@renderer/features/tabs/lib/sidebar-drag-debug-log'
import { recordSidebarDragPerformanceCounter } from '@renderer/features/tabs/lib/sidebar-drag-performance'
import type {
  SidebarPointerGestureFlowContext,
  SidebarPointerMoveFrame,
} from '@renderer/features/tabs/hooks/sidebar-pointer-gesture-types'
import type {
  SidebarGroupDragSession,
  SidebarGroupPlacementProjection,
} from '@renderer/features/tabs/lib/sidebar-drag-sessions'

function debugRect(rect: DOMRect | null | undefined) {
  return rect
    ? {
        bottom: rect.bottom,
        height: rect.height,
        left: rect.left,
        right: rect.right,
        top: rect.top,
        width: rect.width,
      }
    : null
}

function resolveGroupBlockTargetDirection(input: {
  dragDirection: 'down' | 'up'
  lastTargetIndex: number | null
  sourceOrderIndex: number | null
}): 'down' | 'up' {
  if (input.lastTargetIndex === null || input.sourceOrderIndex === null) {
    return input.dragDirection
  }
  if (input.lastTargetIndex < input.sourceOrderIndex) return 'up'
  if (input.lastTargetIndex > input.sourceOrderIndex) return 'down'
  return input.dragDirection
}

function summarizePinnedGroupTargets(input: {
  draggedGroupId: string
  readGroupClientRect: (groupId: string) => DOMRect | null
  tabGroups: readonly { id: string; pinned?: boolean }[]
}) {
  return input.tabGroups
    .filter((group) => group.pinned)
    .map((group, index) => {
      const rect = input.readGroupClientRect(group.id)
      return {
        id: group.id,
        isDragged: group.id === input.draggedGroupId,
        midpointY: rect ? rect.top + rect.height / 2 : null,
        pinnedIndex: index,
        rect: debugRect(rect),
      }
    })
}

function roundSidebarDebugNumber(value: number): number {
  return Math.round(value * 100) / 100
}

function readGroupPlacementProjectionTargetIndex(
  projection: SidebarGroupPlacementProjection | null,
): number | null {
  if (!projection) return null
  return projection.section === 'normal'
    ? projection.targetOrderIndex
    : projection.targetGroupIndex
}

function clearGroupNormalSourceBandHysteresis(session: SidebarGroupDragSession) {
  session.normalSourceBandAcceptedClientY = null
  session.normalSourceBandOriginTargetIndex = null
}

function updateGroupPlacementProjection(
  session: SidebarGroupDragSession,
  projection: SidebarGroupPlacementProjection | null,
) {
  session.placementProjection = projection
  session.lastTargetIndex = readGroupPlacementProjectionTargetIndex(projection)
  if (!projection) {
    clearGroupNormalSourceBandHysteresis(session)
    return
  }
  if (projection.section === 'normal') {
    session.lastNormalTargetIndex = projection.targetOrderIndex
  } else {
    clearGroupNormalSourceBandHysteresis(session)
    session.lastPinnedGroupTargetIndex = projection.targetGroupIndex
  }
}

function summarizePinnedGroupSectionBoundaryEdges(input: {
  active: boolean
  baseBoundaryClientY: number | null
  currentBoundaryClientY: number | null
  dragDirection: 'down' | 'up'
  draggedBounds: { bottom: number; top: number }
}) {
  return {
    active: input.active,
    baseBoundaryClientY: input.baseBoundaryClientY,
    currentBoundaryClientY: input.currentBoundaryClientY,
    dragDirection: input.dragDirection,
    draggedBottomDistanceFromBaseBoundary: input.baseBoundaryClientY !== null
      ? roundSidebarDebugNumber(input.draggedBounds.bottom - input.baseBoundaryClientY)
      : null,
    draggedBottomDistanceFromCurrentBoundary: input.currentBoundaryClientY !== null
      ? roundSidebarDebugNumber(input.draggedBounds.bottom - input.currentBoundaryClientY)
      : null,
    draggedTopDistanceFromBaseBoundary: input.baseBoundaryClientY !== null
      ? roundSidebarDebugNumber(input.draggedBounds.top - input.baseBoundaryClientY)
      : null,
    enterEligible: shouldEnterSidebarPinnedGroupSectionByDirectionalEdge(
      input,
      input.baseBoundaryClientY,
    ),
    exitEligible: shouldExitSidebarPinnedGroupSectionByDirectionalEdge(
      input,
      input.currentBoundaryClientY,
    ),
  }
}

type PinnedGroupCrossingDecision =
  | 'normal-reorder'
  | 'pin-preview'
  | 'pin-preview-exiting'
  | 'pinned-reorder'
  | 'pinned-zone-idle'
  | 'unpin-preview'
  | 'unpin-preview-exiting'

function resolvePinnedGroupCrossingDecision(input: {
  groupPinned: boolean
  normalGroupPreviewActive: boolean
  pinnedGroupPreviewActive: boolean
  pointerExitedPinnedGroupZone: boolean
  pointerInPinnedGroupPinZone: boolean
  shouldPrioritizePinnedGroupReorder: boolean
}): PinnedGroupCrossingDecision {
  if (input.groupPinned) {
    // The divider crossing outranks in-zone reorder priority: the unpin
    // preview must begin the instant the dragged bottom edge passes the
    // line, even while the pointer is still inside the pinned zone rect.
    if (input.pointerExitedPinnedGroupZone) return 'unpin-preview'
    if (input.shouldPrioritizePinnedGroupReorder) return 'pinned-reorder'
    if (input.normalGroupPreviewActive) return 'unpin-preview-exiting'
    return 'pinned-zone-idle'
  }

  if (input.pointerInPinnedGroupPinZone) return 'pin-preview'
  if (input.pinnedGroupPreviewActive) return 'pin-preview-exiting'
  return 'normal-reorder'
}

export function handleSidebarGroupPointerMove(
  event: SidebarPointerMoveFrame,
  context: SidebarPointerGestureFlowContext,
): false | void {
  const {
    beginTabGroupTearOutPreview,
    beginTabTearOutLift,
    cancelTabTearOutPreview,
    clearSidebarBlockReorderPreview,
    clearSidebarRuntimeReorderPreview,
    computeSidebarBlockTargetIndex,
    groupDragSessionRef,
    readPinnedDropGeometryClientRects,
    readPinnedGroupSectionBoundaryModelClientYs,
    readSidebarListClientRect,
    readGroupClientRect,
    returnTabTearOutToDockedReplica,
    scheduleUpdatePreview,
    setDraggingGroupVisual,
    setNormalGroupDragPreviewGroupId,
    setPinnedGroupDragPreviewGroupId,
    setPinnedGroupReorderPreview,
    setTornOutGroupId,
    suppressNextGroupHeaderClick,
    tabGroups,
    updateSidebarRuntimeBlockReorderPreview,
    updateSidebarBlockReorderPreview,
  } = context
  const groupDrag = groupDragSessionRef.current
  if (groupDrag && event.pointerId === groupDrag.pointerId) {
    const group = tabGroups.find((candidate) => candidate.id === groupDrag.groupId)
    if (!group) {
      logSidebarDragDebug('group-drag:move:missing-group', {
        groupId: groupDrag.groupId,
        pointerId: event.pointerId,
        tabGroups: tabGroups.map((candidate) => ({
          id: candidate.id,
          pinned: candidate.pinned ?? false,
          tabIds: candidate.tabIds,
        })),
      })
      return
    }
    const screenPoint = getScreenPointFromPointer(event)
    groupDrag.latestScreenPoint = screenPoint
    const dragDirection = event.clientY >= groupDrag.lastClientY ? 'down' : 'up'
    groupDrag.lastClientY = event.clientY
    const stripRect = readSidebarListClientRect() ?? groupDrag.groupRect
    const leftStripBand =
      event.clientX < stripRect.left - TAB_TEAR_OUT_DISTANCE_PX ||
      event.clientX > stripRect.right + TAB_TEAR_OUT_DISTANCE_PX
    const mainAxisDelta = event.clientY - groupDrag.startY
    if (groupDrag.dragStage === 'lifting') {
      if (!leftStripBand) {
        logSidebarDragDebug('group-drag:stage:lifting-to-reordering', {
          groupId: groupDrag.groupId,
          pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
          previewSessionId: groupDrag.previewSessionId,
          screenPoint,
          stripRect: debugRect(stripRect),
        })
        groupDrag.dragStage = 'reordering'
        suppressNextGroupHeaderClick(groupDrag.groupId)
        setTornOutGroupId((groupId) => (groupId === groupDrag.groupId ? null : groupId))
        if (groupDrag.previewSessionId) {
          void returnTabTearOutToDockedReplica(groupDrag.previewSessionId, screenPoint)
        }
        return
      }
      if (groupDrag.previewSessionId) {
        scheduleUpdatePreview(groupDrag.previewSessionId, screenPoint, { phase: 'lifting' })
      }
      return
    }
    if (groupDrag.dragStage === 'pressed' && Math.abs(mainAxisDelta) >= TAB_REORDER_DISTANCE_PX) {
      logSidebarDragDebug('group-drag:stage:pressed-to-reordering', {
        groupId: groupDrag.groupId,
        mainAxisDelta,
        pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
        reorderThreshold: TAB_REORDER_DISTANCE_PX,
        sourceOrderIndex: groupDrag.sourceOrderIndex,
      })
      groupDrag.dragStage = 'reordering'
      suppressNextGroupHeaderClick(groupDrag.groupId)
    }
    if (groupDrag.dragStage === 'pressed' && leftStripBand && !groupDrag.previewBeginInFlight) {
      logSidebarDragDebug('group-drag:stage:pressed-to-lifting', {
        groupId: groupDrag.groupId,
        mainAxisDelta,
        pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
        screenPoint,
        stripRect: debugRect(stripRect),
        tearOutDistance: TAB_TEAR_OUT_DISTANCE_PX,
      })
      groupDrag.lastNormalTargetIndex = null
      groupDrag.lastPinnedGroupTargetIndex = null
      updateGroupPlacementProjection(groupDrag, null)
      clearSidebarBlockReorderPreview()
      clearSidebarRuntimeReorderPreview()
      groupDrag.dragStage = 'lifting'
      suppressNextGroupHeaderClick(groupDrag.groupId)
      groupDrag.previewBeginInFlight = true
      void beginTabGroupTearOutPreview(groupDrag.groupId, screenPoint, getScreenRect(groupDrag.groupRect), {
        initialPhase: 'lifting',
        orientation: 'vertical',
        tabSnapshotDataUrl: createSidebarGroupPreviewDataUrl(group),
      })
        .then((result) => {
          const latest = groupDragSessionRef.current
          if (!latest || latest.pointerId !== groupDrag.pointerId) {
            logSidebarDragDebug('group-drag:preview:discard-stale', {
              groupId: groupDrag.groupId,
              hasLatest: Boolean(latest),
              pointerId: groupDrag.pointerId,
              resultPreviewSessionId: result?.previewSessionId ?? null,
            })
            if (result?.previewSessionId) void cancelTabTearOutPreview(result.previewSessionId, { mode: 'discard' })
            return
          }
          latest.previewBeginInFlight = false
          if (!result) {
            logSidebarDragDebug('group-drag:preview:begin-null', {
              groupId: latest.groupId,
              pointerId: latest.pointerId,
            })
            latest.dragStage = 'pressed'
            return
          }
          if (latest.dragStage !== 'lifting') {
            logSidebarDragDebug('group-drag:preview:discard-stage-changed', {
              dragStage: latest.dragStage,
              groupId: latest.groupId,
              previewSessionId: result.previewSessionId,
            })
            void cancelTabTearOutPreview(result.previewSessionId, { mode: 'discard' })
            return
          }
          latest.previewSessionId = result.previewSessionId
          logSidebarDragDebug('group-drag:preview:begin-ok', {
            groupId: latest.groupId,
            previewSessionId: result.previewSessionId,
          })
          flushSync(() => {
            setTornOutGroupId(latest.groupId)
            setDraggingGroupVisual(null)
          })
          void beginTabTearOutLift(result.previewSessionId)
        })
        .catch((error) => {
          const latest = groupDragSessionRef.current
          if (latest && latest.pointerId === groupDrag.pointerId) {
            latest.dragStage = 'pressed'
            latest.previewBeginInFlight = false
          }
          setTornOutGroupId((groupId) => (groupId === groupDrag.groupId ? null : groupId))
          logSidebarDragDebug('group-drag:preview:begin-error', {
            error: error instanceof Error ? error.message : String(error),
            groupId: groupDrag.groupId,
          })
          console.error('[browser-shell] failed to begin tab group tear-out preview', error)
        })
      return
    }
    if (groupDrag.dragStage !== 'reordering') return
    groupDrag.dragStage = 'reordering'
    const groupRect = readGroupClientRect(groupDrag.groupId) ?? groupDrag.groupRect
    const pinnedDropGeometry = readPinnedDropGeometryClientRects()
    const pinnedGroupSectionBoundaryYs = readPinnedGroupSectionBoundaryModelClientYs()
    const draggedGroupTopY = event.clientY - groupDrag.grabOffsetY
    const draggedGroupBottomY = draggedGroupTopY + groupDrag.groupRect.height
    const draggedGroupBounds = group.collapsed
      ? {
          bottom: draggedGroupTopY + SIDEBAR_TAB_GEOMETRY.normalHeight,
          top: draggedGroupTopY,
        }
      : {
          bottom: draggedGroupBottomY,
          top: draggedGroupTopY,
        }
    const sourcePinnedGroupIndex = tabGroups
      .filter((candidate) => candidate.pinned)
      .findIndex((candidate) => candidate.id === groupDrag.groupId)
    const pinnedGroupTargetResolveDirection = group.pinned
      ? dragDirection
      : resolveGroupBlockTargetDirection({
          dragDirection,
          lastTargetIndex: groupDrag.lastPinnedGroupTargetIndex,
          sourceOrderIndex: sourcePinnedGroupIndex >= 0 ? sourcePinnedGroupIndex : null,
        })
    const pinnedGroupTargetIndex = !group.pinned
      ? resolveSidebarPinnedGroupReorderTargetIndex({
          direction: pinnedGroupTargetResolveDirection,
          draggedBounds: draggedGroupBounds,
          draggedGroupId: groupDrag.groupId,
          readGroupClientRect,
          tabGroups,
        })
      : null
    // Section residency for the directional-edge model: a pinned-source
    // group occupies the pinned section unless its unpin preview is active;
    // a normal-source group occupies it only while its pin preview is active.
    const draggedGroupInPinnedSection = group.pinned
      ? !groupDrag.normalGroupPreviewActive
      : groupDrag.pinnedGroupPreviewActive
    const shouldEnterPinnedGroupSectionByDirectionalEdge =
      !group.pinned &&
      !leftStripBand &&
      shouldEnterSidebarPinnedGroupSectionByDirectionalEdge(
        {
          active: draggedGroupInPinnedSection,
          direction: dragDirection,
          draggedBounds: draggedGroupBounds,
        },
        pinnedGroupSectionBoundaryYs.baseY,
      )
    const shouldExitPinnedGroupPreviewByDirectionalEdge =
      !group.pinned &&
      shouldExitSidebarPinnedGroupSectionByDirectionalEdge(
        {
          active: draggedGroupInPinnedSection,
          direction: dragDirection,
          draggedBounds: draggedGroupBounds,
        },
        pinnedGroupSectionBoundaryYs.currentY,
      )
    const pointerInPinnedGroupPinZone = groupDrag.pinnedGroupPreviewActive
      ? !group.pinned &&
        !leftStripBand &&
        !shouldExitPinnedGroupPreviewByDirectionalEdge
      : shouldEnterPinnedGroupSectionByDirectionalEdge
    // Pinned-source crossings act exactly at the divider line: the unpin
    // preview begins when the dragged group's bottom edge moves down past
    // the current divider, and re-pins when it moves back up past the moved
    // divider. Hysteresis is the divider's own displacement.
    const shouldUnpinByDirectionalEdge =
      Boolean(group.pinned) &&
      shouldExitSidebarPinnedGroupSectionByDirectionalEdge(
        {
          active: draggedGroupInPinnedSection,
          direction: dragDirection,
          draggedBounds: draggedGroupBounds,
        },
        pinnedGroupSectionBoundaryYs.currentY,
      )
    const shouldRepinByDirectionalEdge =
      Boolean(group.pinned) &&
      shouldEnterSidebarPinnedGroupSectionByDirectionalEdge(
        {
          active: draggedGroupInPinnedSection,
          direction: dragDirection,
          draggedBounds: draggedGroupBounds,
        },
        pinnedGroupSectionBoundaryYs.currentY,
      )
    const pinnedGroupPinZoneEdgeMetrics = summarizePinnedGroupSectionBoundaryEdges({
      active: draggedGroupInPinnedSection,
      baseBoundaryClientY: pinnedGroupSectionBoundaryYs.baseY,
      currentBoundaryClientY: pinnedGroupSectionBoundaryYs.currentY,
      dragDirection,
      draggedBounds: draggedGroupBounds,
    })
    const pointerExitedPinnedGroupZone =
      Boolean(group.pinned) &&
      !leftStripBand &&
      (groupDrag.normalGroupPreviewActive
        ? !shouldRepinByDirectionalEdge
        : shouldUnpinByDirectionalEdge)
    const shouldPrioritizePinnedGroupReorder =
      shouldPrioritizePinnedGroupReorderInPinnedArea({
        groupDropZoneRect: pinnedDropGeometry.groupDropZoneRect,
        groupPinned: group.pinned ?? false,
        pointer: { clientX: event.clientX, clientY: event.clientY },
        slopPx: 4,
      })
    const pinnedGroupCrossingDecision = resolvePinnedGroupCrossingDecision({
      groupPinned: group.pinned ?? false,
      normalGroupPreviewActive: groupDrag.normalGroupPreviewActive,
      pinnedGroupPreviewActive: groupDrag.pinnedGroupPreviewActive,
      pointerExitedPinnedGroupZone,
      pointerInPinnedGroupPinZone,
      shouldPrioritizePinnedGroupReorder,
    })
    const pinnedGroupCrossingLogKey = [
      group.pinned ? 'source-pinned' : 'source-normal',
      pinnedGroupCrossingDecision,
      groupDrag.normalGroupPreviewActive ? 'normal-active' : 'normal-idle',
      groupDrag.pinnedGroupPreviewActive ? 'pin-active' : 'pin-idle',
      `last:${groupDrag.lastTargetIndex ?? 'none'}`,
      `pinTarget:${pinnedGroupTargetIndex ?? 'none'}`,
      `normal:${pointerExitedPinnedGroupZone ? 'enter' : 'exit'}`,
      shouldPrioritizePinnedGroupReorder ? 'priority' : 'no-priority',
      pointerInPinnedGroupPinZone ? 'in-pin-zone' : 'out-pin-zone',
      shouldEnterPinnedGroupSectionByDirectionalEdge ? 'directional-enter' : 'directional-no-enter',
      shouldExitPinnedGroupPreviewByDirectionalEdge ? 'directional-exit' : 'directional-stay',
      shouldUnpinByDirectionalEdge ? 'directional-unpin' : 'directional-no-unpin',
      shouldRepinByDirectionalEdge ? 'directional-repin' : 'directional-no-repin',
    ].join('|')
    if (groupDrag.lastPinnedCrossingLogKey !== pinnedGroupCrossingLogKey) {
      groupDrag.lastPinnedCrossingLogKey = pinnedGroupCrossingLogKey
      logSidebarDragDebugAlways('group-drag:pinned-crossing:decision', {
        decision: pinnedGroupCrossingDecision,
        dragDirection,
        draggedGroupBounds,
        draggedGroupBottomY,
        draggedGroupTopY,
        groupCollapsed: group.collapsed,
        groupId: groupDrag.groupId,
        groupPinned: group.pinned ?? false,
        lastTargetIndex: groupDrag.lastTargetIndex,
        leftStripBand,
        normalGroupPreviewActive: groupDrag.normalGroupPreviewActive,
        pinnedGroupPreviewActive: groupDrag.pinnedGroupPreviewActive,
        pinnedGroupTargetIndex,
        pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
        pointerExitedPinnedGroupZone,
        pointerInPinnedGroupPinZone,
        pinnedGroupPinZoneEdgeMetrics,
        pinnedGroupSectionBoundaryYs,
        shouldEnterPinnedGroupSectionByDirectionalEdge,
        shouldExitPinnedGroupPreviewByDirectionalEdge,
        shouldPrioritizePinnedGroupReorder,
        shouldRepinByDirectionalEdge,
        shouldUnpinByDirectionalEdge,
        sourceOrderIndex: groupDrag.sourceOrderIndex,
        sourcePinnedGroupIndex,
        targetResolveDirection: pinnedGroupTargetResolveDirection,
      })
    }
    if (group.pinned) {
      logSidebarDragDebugAlways('group-drag:normal-preview:threshold', {
        boundaryRect: debugRect(pinnedDropGeometry.boundaryRect),
        draggedGroupBottomY,
        draggedGroupHeight: groupDrag.groupRect.height,
        draggedGroupTopY,
        dropZoneRect: debugRect(pinnedDropGeometry.dropZoneRect),
        groupDropZoneRect: debugRect(pinnedDropGeometry.groupDropZoneRect),
        groupId: groupDrag.groupId,
        leftStripBand,
        pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
        previousActive: groupDrag.normalGroupPreviewActive,
        pinnedGroupPinZoneEdgeMetrics,
        pinnedGroupSectionBoundaryYs,
        pointerExitedPinnedGroupZone,
        shouldPrioritizePinnedGroupReorder,
        shouldRepinByDirectionalEdge,
        shouldUnpinByDirectionalEdge,
      })
    } else {
      logSidebarDragDebugAlways('group-drag:pinned-preview:threshold', {
        dropZoneRect: debugRect(pinnedDropGeometry.dropZoneRect),
        groupDropZoneRect: debugRect(pinnedDropGeometry.groupDropZoneRect),
        groupId: groupDrag.groupId,
        leftStripBand,
        pinnedGroupPreviewActive: groupDrag.pinnedGroupPreviewActive,
        pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
        pointerInPinnedGroupPinZone,
        pinnedGroupPinZoneEdgeMetrics,
        pinnedGroupSectionBoundaryYs,
        shouldEnterPinnedGroupSectionByDirectionalEdge,
        shouldExitPinnedGroupPreviewByDirectionalEdge,
        pinnedGroups: summarizePinnedGroupTargets({
          draggedGroupId: groupDrag.groupId,
          readGroupClientRect,
          tabGroups,
        }),
        targetResolveDirection: pinnedGroupTargetResolveDirection,
        targetGroupIndex: pinnedGroupTargetIndex,
      })
    }
    // The dragged group visual is owned by a fixed overlay for the whole
    // gesture. Keep its transform relative to the drag-start rect rather than
    // whichever hidden layout row currently represents the source/target
    // section, or crossing the pinned-group boundary retargets the overlay for
    // a frame.
    const visualOriginTop = groupDrag.groupRect.top
    const nextVisualOffsetY = event.clientY - groupDrag.grabOffsetY - visualOriginTop
    if (Math.abs(nextVisualOffsetY - groupDrag.visualOffsetY) > 120) {
      logSidebarDragDebug('group-drag:visual-offset-large-step', {
        groupId: groupDrag.groupId,
        pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
        previousVisualOffsetY: groupDrag.visualOffsetY,
        nextVisualOffsetY,
        preparedGroupRect: debugRect(groupRect),
        startGroupRect: debugRect(groupDrag.groupRect),
      })
    }
    groupDrag.visualOffsetY = nextVisualOffsetY
    setDraggingGroupVisual({ groupId: groupDrag.groupId, offsetY: groupDrag.visualOffsetY })

    if (group.pinned && shouldPrioritizePinnedGroupReorder && !pointerExitedPinnedGroupZone) {
      const enteringPinnedReorder =
        groupDrag.normalGroupPreviewActive || groupDrag.placementProjection?.section !== 'pinned'
      if (groupDrag.normalGroupPreviewActive || groupDrag.placementProjection?.section === 'normal') {
        clearSidebarBlockReorderPreview()
        updateSidebarRuntimeBlockReorderPreview(null)
      }
      const targetGroupIndex = resolveSidebarPinnedGroupReorderTargetIndex({
        direction: pinnedGroupTargetResolveDirection,
        draggedBounds: draggedGroupBounds,
        draggedGroupId: groupDrag.groupId,
        readGroupClientRect,
        tabGroups,
      })
      if (groupDrag.normalGroupPreviewActive) {
        groupDrag.normalGroupPreviewActive = false
        setNormalGroupDragPreviewGroupId(null)
      }
      const pinnedTargetChanged = groupDrag.lastPinnedGroupTargetIndex !== targetGroupIndex
      if (pinnedTargetChanged || enteringPinnedReorder) {
        updateGroupPlacementProjection(groupDrag, { section: 'pinned', targetGroupIndex })
        if (targetGroupIndex === null) {
          setPinnedGroupReorderPreview(null)
        } else {
          setPinnedGroupReorderPreview({
            groupId: groupDrag.groupId,
            targetGroupIndex,
          })
        }
        logSidebarDragDebug('group-drag:pinned-reorder:target-change', {
          groupDropZoneRect: debugRect(pinnedDropGeometry.groupDropZoneRect),
          groupId: groupDrag.groupId,
          pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
          preparedGroupRect: debugRect(groupRect),
          sourcePinnedGroupIndex,
          startGroupRect: debugRect(groupDrag.groupRect),
          dragDirection,
          forcePreviewUpdate: enteringPinnedReorder,
          targetResolveDirection: pinnedGroupTargetResolveDirection,
          targetGroupIndex,
          visualOriginTop,
          visualOffsetY: groupDrag.visualOffsetY,
        })
        if (pinnedTargetChanged) {
          window.browserShell.performTearOutHapticFeedback('alignment')
        }
      }
      return
    }

    const updateNormalGroupBlockReorderTarget = (
      eventName: string,
      options: { forcePreviewUpdate?: boolean; forceStructuralPreview?: boolean } = {},
    ) => {
      const draggedTop = event.clientY - groupDrag.grabOffsetY
      const draggedBounds = group.collapsed
        ? {
            bottom: draggedTop + SIDEBAR_TAB_GEOMETRY.normalHeight,
            top: draggedTop,
          }
        : {
            bottom: draggedTop + groupDrag.groupRect.height,
            top: draggedTop,
      }
      const draggedItemId = `group:${groupDrag.groupId}`
      const sourceBandMode = groupDrag.lastNormalTargetIndex === null ? 'source' : 'target'
      const sourceBandCrossing = sourceBandMode === 'source'
        ? resolveSidebarGroupSourceBandCrossing({
            originTargetIndex: groupDrag.normalSourceBandOriginTargetIndex,
            sourceOrderIndex: groupDrag.sourceOrderIndex,
          })
        : null
      if (
        sourceBandCrossing &&
        dragDirection !== sourceBandCrossing.crossingPointerDirection
      ) {
        clearGroupNormalSourceBandHysteresis(groupDrag)
      }
      const activeSourceBandCrossing = sourceBandMode === 'source'
        ? resolveSidebarGroupSourceBandCrossing({
            originTargetIndex: groupDrag.normalSourceBandOriginTargetIndex,
            sourceOrderIndex: groupDrag.sourceOrderIndex,
          })
        : null
      const sourceBandTargetReverseDirection = sourceBandMode === 'target'
        ? resolveSidebarGroupTargetBandReverseDirection({
            dragDirection,
            originTargetIndex: groupDrag.normalSourceBandOriginTargetIndex,
            sourceOrderIndex: groupDrag.sourceOrderIndex,
          })
        : null
      const targetResolveDirection = activeSourceBandCrossing?.targetResolveDirection
        ?? sourceBandTargetReverseDirection
        ?? resolveGroupBlockTargetDirection({
          dragDirection,
          lastTargetIndex: groupDrag.lastNormalTargetIndex,
          sourceOrderIndex: groupDrag.sourceOrderIndex,
        })
      const blockTargetResolution = computeSidebarBlockTargetIndex(
        draggedBounds,
        draggedItemId,
        targetResolveDirection,
        {
          id: draggedItemId,
          kind: groupDrag.draggedOrderItemKind,
          orderSize: groupDrag.draggedOrderSize,
          reverseReleaseMode: groupDrag.draggedReverseReleaseMode,
          tabIds: groupDrag.draggedTabIds,
        },
      )
      const rawTargetIndex = blockTargetResolution.targetIndex
      const rawPreviewTargetIndex = rawTargetIndex === groupDrag.sourceOrderIndex ? null : rawTargetIndex
      const sourceBandHysteresis = resolveSidebarGroupSourceBandReorder({
        acceptedClientY: groupDrag.normalSourceBandAcceptedClientY,
        draggedTabCount: groupDrag.draggedOrderSize,
        maxTargetOrderIndex: groupDrag.normalBlockMaxTargetOrderIndex,
        mode: sourceBandMode,
        originTargetIndex: groupDrag.normalSourceBandOriginTargetIndex,
        // Group reverse hysteresis follows the same edge/order coordinate
        // that resolved the target, independent of where the header was grabbed.
        pointerClientY: blockTargetResolution.draggedComparisonClientY,
        rawPreviewTargetIndex,
        reverseReleaseMode: groupDrag.draggedReverseReleaseMode,
        reverseHysteresisPx: TAB_REORDER_REVERSE_HYSTERESIS_PX,
        sourceOrderIndex: groupDrag.sourceOrderIndex,
      })
      const previewTargetIndex = sourceBandHysteresis.previewTargetIndex
      const targetIndex = previewTargetIndex ?? groupDrag.sourceOrderIndex ?? rawTargetIndex
      const targetChanged = groupDrag.lastNormalTargetIndex !== previewTargetIndex
      // #region DEBUG
      if (groupDrag.draggedOrderItemKind === 'empty-folder-group') {
        logSidebarEmptyGroupReorderDebug('H2', 'group-drag:normal-target:empty-group', {
          dragDirection,
          draggedBounds,
          draggedItemId,
          draggedOrderItemKind: groupDrag.draggedOrderItemKind,
          draggedOrderSize: groupDrag.draggedOrderSize,
          draggedReverseReleaseMode: groupDrag.draggedReverseReleaseMode,
          draggedTabIds: groupDrag.draggedTabIds,
          eventName,
          group: {
            collapsed: group.collapsed,
            id: group.id,
            kind: group.kind ?? null,
            managed: group.managed ?? false,
            name: group.name,
            pinned: group.pinned ?? false,
            projectId: group.projectId ?? null,
            tabIds: group.tabIds,
          },
          lastNormalTargetIndex: groupDrag.lastNormalTargetIndex,
          lastTargetIndex: groupDrag.lastTargetIndex,
          normalGroupPreviewActive: groupDrag.normalGroupPreviewActive,
          options,
          placementProjection: groupDrag.placementProjection,
          pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
          previewTargetIndex,
          sourceOrderIndex: groupDrag.sourceOrderIndex,
          targetChanged,
          targetIndex,
          targetResolveDirection,
          visualOffsetY: groupDrag.visualOffsetY,
        })
      }
      // #endregion DEBUG
      if (targetChanged || options.forcePreviewUpdate) {
        let usedRuntimePreview: boolean | null = null
        const previousNormalTargetIndex = groupDrag.lastNormalTargetIndex
        const logGroupTargetChange = groupDrag.pinnedGroupPreviewActive || groupDrag.normalGroupPreviewActive
          ? logSidebarDragDebugAlways
          : logSidebarDragDebug
        logGroupTargetChange(eventName, {
          dragDirection,
          draggedBounds,
          draggedItemId,
          draggedOrderSize: groupDrag.draggedOrderSize,
          draggedTabIds: groupDrag.draggedTabIds,
          groupCollapsed: group.collapsed,
          groupId: groupDrag.groupId,
          groupPinned: group.pinned ?? false,
          lastNormalTargetIndex: groupDrag.lastNormalTargetIndex,
          lastTargetIndex: groupDrag.lastTargetIndex,
          normalGroupPreviewActive: groupDrag.normalGroupPreviewActive,
          pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
          previewTargetIndex,
          rawPreviewTargetIndex,
          rawTargetIndex,
          sourceOrderIndex: groupDrag.sourceOrderIndex,
          sourceBandHysteresis: {
            acceptedClientY: groupDrag.normalSourceBandAcceptedClientY,
            crossingPointerDirection: activeSourceBandCrossing?.crossingPointerDirection ?? null,
            currentComparisonClientY: roundSidebarDebugNumber(blockTargetResolution.draggedComparisonClientY),
            currentLeadingEdgeClientY: roundSidebarDebugNumber(blockTargetResolution.draggedLeadingEdgeClientY),
            currentOrderMidpointClientY: roundSidebarDebugNumber(blockTargetResolution.draggedOrderMidpointClientY),
            draggedUsesOrderMidpoint: blockTargetResolution.draggedUsesOrderMidpoint,
            maxTargetOrderIndex: groupDrag.normalBlockMaxTargetOrderIndex,
            held: sourceBandHysteresis.held,
            mode: sourceBandMode,
            originTargetIndex: groupDrag.normalSourceBandOriginTargetIndex,
            reverseReleaseMode: groupDrag.draggedReverseReleaseMode,
            reverseDistancePx: sourceBandHysteresis.reverseDistancePx === null
              ? null
              : roundSidebarDebugNumber(sourceBandHysteresis.reverseDistancePx),
            targetReverseDirection: sourceBandTargetReverseDirection,
            targetResolveDirection: activeSourceBandCrossing?.targetResolveDirection ?? null,
            thresholdPx: TAB_REORDER_REVERSE_HYSTERESIS_PX,
          },
          targetResolveDirection,
          targetIndex,
          visualOffsetY: groupDrag.visualOffsetY,
        })
        if (
          targetChanged &&
          previewTargetIndex === null &&
          previousNormalTargetIndex !== null &&
          groupDrag.sourceOrderIndex !== null
        ) {
          groupDrag.normalSourceBandAcceptedClientY = blockTargetResolution.draggedComparisonClientY
          groupDrag.normalSourceBandOriginTargetIndex = previousNormalTargetIndex
        } else if (targetChanged && previewTargetIndex !== null) {
          groupDrag.normalSourceBandAcceptedClientY = blockTargetResolution.draggedComparisonClientY
          groupDrag.normalSourceBandOriginTargetIndex = previewTargetIndex
        }
        updateGroupPlacementProjection(groupDrag, { section: 'normal', targetOrderIndex: previewTargetIndex })
        if (previewTargetIndex === null) {
          clearSidebarBlockReorderPreview()
          clearSidebarRuntimeReorderPreview()
        } else {
          const nextPreview = {
            draggedItemId,
            draggedItemKind: groupDrag.draggedOrderItemKind,
            draggedTabIds: groupDrag.draggedTabIds,
            targetOrderIndex: previewTargetIndex,
          }
          usedRuntimePreview = options.forceStructuralPreview
            ? false
            : updateSidebarRuntimeBlockReorderPreview(nextPreview)
          logGroupTargetChange('group-drag:preview:update', {
            forceStructuralPreview: options.forceStructuralPreview ?? false,
            groupId: groupDrag.groupId,
            nextPreview,
            usedRuntimePreview,
          })
          if (!usedRuntimePreview) {
            if (options.forceStructuralPreview) {
              clearSidebarRuntimeReorderPreview()
            }
            updateSidebarBlockReorderPreview(nextPreview)
          }
        }
        logGroupTargetChange('group-drag:haptic:alignment', {
          eventName,
          groupId: groupDrag.groupId,
          previewTargetIndex,
          targetIndex,
          usedRuntimePreview,
        })
        if (targetChanged) {
          window.browserShell.performTearOutHapticFeedback('alignment')
        }
      }
    }

    const enterNormalGroupPlacementPreview = (
      reason: 'fallthrough-normal-reorder' | 'pinned-preview-exit' | 'pinned-zone-exit',
      options: { haptic?: boolean } = {},
    ) => {
      if (groupDrag.normalGroupPreviewActive) return false
      clearGroupNormalSourceBandHysteresis(groupDrag)
      groupDrag.normalGroupPreviewActive = true
      groupDrag.pinnedGroupPreviewActive = false
      logSidebarDragDebug('group-drag:normal-preview:enter', {
        boundaryRect: debugRect(pinnedDropGeometry.boundaryRect),
        draggedGroupBottomY,
        draggedGroupTopY,
        dropZoneRect: debugRect(pinnedDropGeometry.dropZoneRect),
        groupDropZoneRect: debugRect(pinnedDropGeometry.groupDropZoneRect),
        groupId: groupDrag.groupId,
        groupPinned: group.pinned ?? false,
        pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
        preparedGroupRect: debugRect(groupRect),
        reason,
        startGroupRect: debugRect(groupDrag.groupRect),
        visualOffsetY: groupDrag.visualOffsetY,
      })
      setPinnedGroupDragPreviewGroupId(null)
      setPinnedGroupReorderPreview(null)
      setNormalGroupDragPreviewGroupId(groupDrag.groupId)
      if (options.haptic ?? true) {
        window.browserShell.performTearOutHapticFeedback('alignment')
      }
      return true
    }

    const exitNormalGroupPlacementPreview = (
      reason: 'idle-zone-reentry' | 'pin-preview-entry',
      options: { clearProjection?: boolean; haptic?: boolean } = {},
    ) => {
      if (!groupDrag.normalGroupPreviewActive) return false
      clearGroupNormalSourceBandHysteresis(groupDrag)
      groupDrag.normalGroupPreviewActive = false
      if (options.clearProjection ?? true) {
        updateGroupPlacementProjection(groupDrag, null)
      }
      logSidebarDragDebug('group-drag:normal-preview:exit', {
        boundaryRect: debugRect(pinnedDropGeometry.boundaryRect),
        draggedGroupBottomY,
        draggedGroupTopY,
        dropZoneRect: debugRect(pinnedDropGeometry.dropZoneRect),
        groupDropZoneRect: debugRect(pinnedDropGeometry.groupDropZoneRect),
        groupId: groupDrag.groupId,
        groupPinned: group.pinned ?? false,
        pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
        preparedGroupRect: debugRect(groupRect),
        reason,
        shouldExitPinnedGroupPreviewByDirectionalEdge,
        visualOffsetY: groupDrag.visualOffsetY,
      })
      setNormalGroupDragPreviewGroupId(null)
      clearSidebarBlockReorderPreview()
      updateSidebarRuntimeBlockReorderPreview(null)
      if (options.haptic ?? true) {
        window.browserShell.performTearOutHapticFeedback('alignment')
      }
      return true
    }

    if (pointerExitedPinnedGroupZone) {
      enterNormalGroupPlacementPreview('pinned-zone-exit')
      updateNormalGroupBlockReorderTarget('group-drag:normal-preview:target-change', {
        forcePreviewUpdate: true,
        forceStructuralPreview: true,
      })
      return
    }

    if (pointerInPinnedGroupPinZone) {
      const targetGroupIndex = pinnedGroupTargetIndex
      exitNormalGroupPlacementPreview('pin-preview-entry', {
        clearProjection: false,
        haptic: false,
      })
      if (!groupDrag.pinnedGroupPreviewActive) {
        groupDrag.pinnedGroupPreviewActive = true
        groupDrag.normalGroupPreviewActive = false
        clearSidebarBlockReorderPreview()
        updateSidebarRuntimeBlockReorderPreview(null)
        logSidebarDragDebugAlways('group-drag:pinned-preview:enter', {
          dropZoneRect: debugRect(pinnedDropGeometry.dropZoneRect),
          groupDropZoneRect: debugRect(pinnedDropGeometry.groupDropZoneRect),
          groupId: groupDrag.groupId,
          pinnedGroupPinZoneEdgeMetrics,
          pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
          preparedGroupRect: debugRect(groupRect),
          startGroupRect: debugRect(groupDrag.groupRect),
          targetGroupIndex,
          visualOffsetY: groupDrag.visualOffsetY,
        })
        setNormalGroupDragPreviewGroupId(null)
        setPinnedGroupDragPreviewGroupId(groupDrag.groupId)
        window.browserShell.performTearOutHapticFeedback('alignment')
      }
      const forcePinnedPreviewUpdate = groupDrag.placementProjection?.section !== 'pinned'
      const pinnedPreviewTargetChanged = groupDrag.lastPinnedGroupTargetIndex !== targetGroupIndex
      if (pinnedPreviewTargetChanged || forcePinnedPreviewUpdate) {
        updateGroupPlacementProjection(groupDrag, { section: 'pinned', targetGroupIndex })
        if (targetGroupIndex === null) {
          setPinnedGroupReorderPreview(null)
        } else {
          setPinnedGroupReorderPreview({
            groupId: groupDrag.groupId,
            targetGroupIndex,
          })
        }
        logSidebarDragDebugAlways('group-drag:pinned-preview:target-change', {
          forcePreviewUpdate: forcePinnedPreviewUpdate,
          groupId: groupDrag.groupId,
          pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
          targetGroupIndex,
          visualOffsetY: groupDrag.visualOffsetY,
        })
        if (pinnedPreviewTargetChanged) {
          window.browserShell.performTearOutHapticFeedback('alignment')
        }
      }
      return
    }

    if (groupDrag.normalGroupPreviewActive) {
      if (group.pinned) {
        exitNormalGroupPlacementPreview('idle-zone-reentry')
        return
      }
      updateNormalGroupBlockReorderTarget('group-drag:normal-preview:target-change', {
        forcePreviewUpdate: true,
        forceStructuralPreview: true,
      })
      return
    }

    if (groupDrag.pinnedGroupPreviewActive) {
      groupDrag.pinnedGroupPreviewActive = false
      logSidebarDragDebug('group-drag:pinned-preview:exit', {
        dropZoneRect: debugRect(pinnedDropGeometry.dropZoneRect),
        groupDropZoneRect: debugRect(pinnedDropGeometry.groupDropZoneRect),
        groupId: groupDrag.groupId,
        pinnedGroupPinZoneEdgeMetrics,
        pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
        preparedGroupRect: debugRect(groupRect),
        visualOffsetY: groupDrag.visualOffsetY,
      })
      setPinnedGroupDragPreviewGroupId(null)
      setPinnedGroupReorderPreview(null)
      // Re-enter the normal list at the pointer-aligned index in this same
      // commit. Without this, the crossing commit re-inserts the group at its
      // source index and the runtime preview corrects to the pointer a frame
      // later with its own 200ms transition — superimposed out of phase with
      // the section collapse, every tab visibly travels away and back even
      // though its net displacement is ~0.
      enterNormalGroupPlacementPreview('pinned-preview-exit', { haptic: false })
      updateNormalGroupBlockReorderTarget('group-drag:pinned-preview:exit-target', {
        forcePreviewUpdate: true,
        forceStructuralPreview: true,
      })
      return
    }

    if (!group.pinned) {
      logSidebarDragDebugAlways('group-drag:pinned-preview:fallthrough-normal-reorder', {
        draggedGroupBottomY,
        draggedGroupTopY,
        dropZoneRect: debugRect(pinnedDropGeometry.dropZoneRect),
        groupDropZoneRect: debugRect(pinnedDropGeometry.groupDropZoneRect),
        groupId: groupDrag.groupId,
        leftStripBand,
        pinnedGroupPreviewActive: groupDrag.pinnedGroupPreviewActive,
        pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
        pointerInPinnedGroupPinZone,
        pinnedGroupPinZoneEdgeMetrics,
        pinnedGroupSectionBoundaryYs,
        shouldEnterPinnedGroupSectionByDirectionalEdge,
        shouldExitPinnedGroupPreviewByDirectionalEdge,
        targetGroupIndex: pinnedGroupTargetIndex,
      })
      enterNormalGroupPlacementPreview('fallthrough-normal-reorder', { haptic: false })
      updateNormalGroupBlockReorderTarget('group-drag:normal-preview:target-change', {
        forcePreviewUpdate: true,
        forceStructuralPreview: true,
      })
      return
    }

    updateNormalGroupBlockReorderTarget('group-drag:target-change')
    return
  }
  return false
}

export function handleSidebarGroupPointerEnd(
  event: SidebarPointerMoveFrame,
  context: SidebarPointerGestureFlowContext,
): false | void {
  const {
    cancelTabTearOutPreview,
    clearSidebarBlockReorderPreview,
    clearSidebarDragScene,
    clearSidebarRuntimeReorderPreview,
    commitTabGroupTearOut,
    groupDragSessionRef,
    resetCollapsedGroupDragOpenDwell,
    reorderTabGroup,
    reorderPinnedTabGroup,
    setNormalGroupDragPreviewGroupId,
    setPinnedGroupDragPreviewGroupId,
    setPinnedGroupReorderPreview,
    setTabGroupPinned,
    settleSidebarRuntimeReorderPreviewAfterCommit,
    setDraggingGroupVisual,
    setTornOutGroupId,
    sourceHoverActiveRef,
    readSidebarListClientRect,
  } = context
  const groupDrag = groupDragSessionRef.current
  if (groupDrag && event.pointerId === groupDrag.pointerId) {
    const releaseStage = groupDrag.dragStage
    const targetIndex = readGroupPlacementProjectionTargetIndex(groupDrag.placementProjection)
    const draggedTabIds = groupDrag.draggedTabIds
    const draggedGroupAtRelease = context.tabGroups.find((group) => group.id === groupDrag.groupId)
    const isEmptyFolderGroupDrag = groupDrag.draggedOrderItemKind === 'empty-folder-group'
    // #region DEBUG
    if (isEmptyFolderGroupDrag) {
      logSidebarEmptyGroupReorderDebug('H2', 'group-drag:release:empty-group-start', {
        draggedGroupAtRelease: draggedGroupAtRelease
          ? {
              collapsed: draggedGroupAtRelease.collapsed,
              id: draggedGroupAtRelease.id,
              kind: draggedGroupAtRelease.kind ?? null,
              managed: draggedGroupAtRelease.managed ?? false,
              name: draggedGroupAtRelease.name,
              pinned: draggedGroupAtRelease.pinned ?? false,
              projectId: draggedGroupAtRelease.projectId ?? null,
              tabIds: draggedGroupAtRelease.tabIds,
            }
          : null,
        draggedTabIds,
        draggedOrderItemKind: groupDrag.draggedOrderItemKind,
        draggedOrderSize: groupDrag.draggedOrderSize,
        draggedReverseReleaseMode: groupDrag.draggedReverseReleaseMode,
        groupId: groupDrag.groupId,
        lastNormalTargetIndex: groupDrag.lastNormalTargetIndex,
        lastPinnedGroupTargetIndex: groupDrag.lastPinnedGroupTargetIndex,
        normalGroupPreviewActive: groupDrag.normalGroupPreviewActive,
        pinnedGroupPreviewActive: groupDrag.pinnedGroupPreviewActive,
        placementProjection: groupDrag.placementProjection,
        pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
        releaseStage,
        targetIndex,
      })
    }
    // #endregion DEBUG
    logSidebarDragDebugAlways('group-drag:release:start', {
      draggedOrderItemKind: groupDrag.draggedOrderItemKind,
      draggedOrderSize: groupDrag.draggedOrderSize,
      draggedReverseReleaseMode: groupDrag.draggedReverseReleaseMode,
      draggedTabIds,
      groupId: groupDrag.groupId,
      lastNormalTargetIndex: groupDrag.lastNormalTargetIndex,
      lastPinnedGroupTargetIndex: groupDrag.lastPinnedGroupTargetIndex,
      pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
      placementProjection: groupDrag.placementProjection,
      previewBeginInFlight: groupDrag.previewBeginInFlight,
      previewSessionId: groupDrag.previewSessionId,
      releaseStage,
      targetIndex,
      normalGroupPreviewActive: groupDrag.normalGroupPreviewActive,
      pinnedGroupPreviewActive: groupDrag.pinnedGroupPreviewActive,
    })
    resetCollapsedGroupDragOpenDwell()
    const shouldDeferPinnedGroupReorderPreviewClear =
      releaseStage === 'reordering' &&
      targetIndex !== null &&
      Boolean(draggedGroupAtRelease?.pinned) &&
      !groupDrag.normalGroupPreviewActive &&
      !groupDrag.pinnedGroupPreviewActive
    const clearPinnedGroupReorderPreview = () => {
      if (!shouldDeferPinnedGroupReorderPreviewClear) {
        setPinnedGroupReorderPreview(null)
        return
      }
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          setPinnedGroupReorderPreview((preview) => {
            if (groupDragSessionRef.current?.groupId === groupDrag.groupId) return preview
            if (preview?.groupId !== groupDrag.groupId) return preview
            logSidebarDragDebugAlways('group-drag:release:clear-deferred-pinned-reorder-preview', {
              groupId: groupDrag.groupId,
              targetIndex,
            })
            return null
          })
        })
      })
    }
    groupDragSessionRef.current = null
    setDraggingGroupVisual(null)
    setNormalGroupDragPreviewGroupId(null)
    setPinnedGroupDragPreviewGroupId(null)
    clearPinnedGroupReorderPreview()
    setTornOutGroupId((groupId) => (groupId === groupDrag.groupId ? null : groupId))
    clearSidebarBlockReorderPreview()
    if (releaseStage === 'reordering' && groupDrag.pinnedGroupPreviewActive) {
      recordSidebarDragPerformanceCounter('commitWrites')
      logSidebarDragDebugAlways('group-drag:release:commit-pin-group', {
        draggedTabIds,
        groupId: groupDrag.groupId,
        targetIndex,
      })
      setTabGroupPinned(groupDrag.groupId, true)
      if (targetIndex !== null) {
        reorderPinnedTabGroup(groupDrag.groupId, targetIndex)
      }
      clearSidebarRuntimeReorderPreview()
    } else if (releaseStage === 'reordering' && groupDrag.normalGroupPreviewActive) {
      if (draggedGroupAtRelease?.pinned) {
        recordSidebarDragPerformanceCounter('commitWrites')
        logSidebarDragDebugAlways('group-drag:release:commit-unpin-group', {
          draggedTabIds,
          groupId: groupDrag.groupId,
          targetIndex,
        })
        setTabGroupPinned(groupDrag.groupId, false)
        if (targetIndex !== null) {
          reorderTabGroup(groupDrag.groupId, draggedTabIds, targetIndex)
          settleSidebarRuntimeReorderPreviewAfterCommit()
        } else {
          clearSidebarRuntimeReorderPreview()
        }
      } else if (targetIndex !== null) {
        recordSidebarDragPerformanceCounter('commitWrites')
        // #region DEBUG
        if (isEmptyFolderGroupDrag) {
          logSidebarEmptyGroupReorderDebug('H3', 'group-drag:release:commit-reorder-empty-group', {
            draggedGroupAtRelease: draggedGroupAtRelease
              ? {
                  collapsed: draggedGroupAtRelease.collapsed,
                  id: draggedGroupAtRelease.id,
                  kind: draggedGroupAtRelease.kind ?? null,
                  managed: draggedGroupAtRelease.managed ?? false,
                  name: draggedGroupAtRelease.name,
                  pinned: draggedGroupAtRelease.pinned ?? false,
                  projectId: draggedGroupAtRelease.projectId ?? null,
                  tabIds: draggedGroupAtRelease.tabIds,
                }
              : null,
            draggedTabIds,
            draggedOrderItemKind: groupDrag.draggedOrderItemKind,
            draggedOrderSize: groupDrag.draggedOrderSize,
            draggedReverseReleaseMode: groupDrag.draggedReverseReleaseMode,
            groupId: groupDrag.groupId,
            targetIndex,
          })
        }
        // #endregion DEBUG
        logSidebarDragDebugAlways('group-drag:release:commit-reorder', {
          draggedTabIds,
          groupId: groupDrag.groupId,
          targetIndex,
        })
        reorderTabGroup(groupDrag.groupId, draggedTabIds, targetIndex)
        settleSidebarRuntimeReorderPreviewAfterCommit()
      } else {
        // #region DEBUG
        if (isEmptyFolderGroupDrag) {
          logSidebarEmptyGroupReorderDebug('H3', 'group-drag:release:empty-group-no-target', {
            draggedGroupAtRelease: draggedGroupAtRelease
              ? {
                  collapsed: draggedGroupAtRelease.collapsed,
                  id: draggedGroupAtRelease.id,
                  kind: draggedGroupAtRelease.kind ?? null,
                  managed: draggedGroupAtRelease.managed ?? false,
                  name: draggedGroupAtRelease.name,
                  pinned: draggedGroupAtRelease.pinned ?? false,
                  projectId: draggedGroupAtRelease.projectId ?? null,
                  tabIds: draggedGroupAtRelease.tabIds,
                }
              : null,
            draggedTabIds,
            draggedOrderItemKind: groupDrag.draggedOrderItemKind,
            draggedOrderSize: groupDrag.draggedOrderSize,
            draggedReverseReleaseMode: groupDrag.draggedReverseReleaseMode,
            groupId: groupDrag.groupId,
            releaseStage,
            targetIndex,
          })
        }
        // #endregion DEBUG
        logSidebarDragDebugAlways('group-drag:release:clear-reorder-preview', {
          groupId: groupDrag.groupId,
          releaseStage,
          targetIndex,
        })
        clearSidebarRuntimeReorderPreview()
      }
    } else if (releaseStage === 'reordering' && targetIndex !== null) {
      if (draggedGroupAtRelease?.pinned) {
        recordSidebarDragPerformanceCounter('commitWrites')
        logSidebarDragDebugAlways('group-drag:release:commit-pinned-reorder', {
          draggedTabIds,
          groupId: groupDrag.groupId,
          targetIndex,
        })
        reorderPinnedTabGroup(groupDrag.groupId, targetIndex)
        clearSidebarRuntimeReorderPreview()
      } else {
        recordSidebarDragPerformanceCounter('commitWrites')
        // #region DEBUG
        if (isEmptyFolderGroupDrag) {
          logSidebarEmptyGroupReorderDebug('H3', 'group-drag:release:commit-reorder-empty-group', {
            draggedGroupAtRelease: draggedGroupAtRelease
              ? {
                  collapsed: draggedGroupAtRelease.collapsed,
                  id: draggedGroupAtRelease.id,
                  kind: draggedGroupAtRelease.kind ?? null,
                  managed: draggedGroupAtRelease.managed ?? false,
                  name: draggedGroupAtRelease.name,
                  pinned: draggedGroupAtRelease.pinned ?? false,
                  projectId: draggedGroupAtRelease.projectId ?? null,
                  tabIds: draggedGroupAtRelease.tabIds,
                }
              : null,
            draggedTabIds,
            draggedOrderItemKind: groupDrag.draggedOrderItemKind,
            draggedOrderSize: groupDrag.draggedOrderSize,
            draggedReverseReleaseMode: groupDrag.draggedReverseReleaseMode,
            groupId: groupDrag.groupId,
            targetIndex,
          })
        }
        // #endregion DEBUG
        logSidebarDragDebugAlways('group-drag:release:commit-reorder', {
          draggedTabIds,
          groupId: groupDrag.groupId,
          targetIndex,
        })
        reorderTabGroup(groupDrag.groupId, draggedTabIds, targetIndex)
        settleSidebarRuntimeReorderPreviewAfterCommit()
      }
    } else {
      // #region DEBUG
      if (isEmptyFolderGroupDrag) {
        logSidebarEmptyGroupReorderDebug('H3', 'group-drag:release:empty-group-no-commit', {
          draggedGroupAtRelease: draggedGroupAtRelease
            ? {
                collapsed: draggedGroupAtRelease.collapsed,
                emptyGroupOrderIndex: draggedGroupAtRelease.emptyGroupOrderIndex ?? null,
                id: draggedGroupAtRelease.id,
                kind: draggedGroupAtRelease.kind ?? null,
                managed: draggedGroupAtRelease.managed ?? false,
                name: draggedGroupAtRelease.name,
                pinned: draggedGroupAtRelease.pinned ?? false,
                projectId: draggedGroupAtRelease.projectId ?? null,
                tabIds: draggedGroupAtRelease.tabIds,
              }
            : null,
          draggedTabIds,
          draggedOrderItemKind: groupDrag.draggedOrderItemKind,
          draggedOrderSize: groupDrag.draggedOrderSize,
          draggedReverseReleaseMode: groupDrag.draggedReverseReleaseMode,
          groupId: groupDrag.groupId,
          normalGroupPreviewActive: groupDrag.normalGroupPreviewActive,
          pinnedGroupPreviewActive: groupDrag.pinnedGroupPreviewActive,
          placementProjection: groupDrag.placementProjection,
          releaseStage,
          targetIndex,
        })
      }
      // #endregion DEBUG
      logSidebarDragDebugAlways('group-drag:release:clear-reorder-preview', {
        groupId: groupDrag.groupId,
        releaseStage,
        targetIndex,
      })
      clearSidebarRuntimeReorderPreview()
    }
    clearSidebarDragScene()
    if (groupDrag.previewSessionId) {
      const previewSessionId = groupDrag.previewSessionId
      const stripRect = readSidebarListClientRect() ?? groupDrag.groupRect
      const releasedOutsideStripBand =
        event.clientX < stripRect.left - TAB_TEAR_OUT_DISTANCE_PX ||
        event.clientX > stripRect.right + TAB_TEAR_OUT_DISTANCE_PX
      const crossWindowHoverActive = sourceHoverActiveRef.current
      sourceHoverActiveRef.current = false
      logSidebarDragDebug('group-drag:release:preview-session', {
        crossWindowHoverActive,
        groupId: groupDrag.groupId,
        previewSessionId,
        releaseStage: groupDrag.dragStage,
        releasedOutsideStripBand,
        stripRect: debugRect(stripRect),
      })
      if (groupDrag.dragStage === 'lifting' && (releasedOutsideStripBand || crossWindowHoverActive)) {
        void commitTabGroupTearOut(previewSessionId, groupDrag.groupId).catch((error) => {
          logSidebarDragDebug('group-drag:release:commit-tearout-error', {
            error: error instanceof Error ? error.message : String(error),
            groupId: groupDrag.groupId,
            previewSessionId,
          })
          console.error('[browser-shell] failed to commit tab group tear-out', error)
          void cancelTabTearOutPreview(previewSessionId)
        })
      } else {
        void cancelTabTearOutPreview(previewSessionId)
      }
    }
    return
  }
  return false
}
