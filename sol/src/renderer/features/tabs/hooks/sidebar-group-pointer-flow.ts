import { flushSync } from 'react-dom'

import {
  SIDEBAR_TAB_GEOMETRY,
  TAB_REORDER_DISTANCE_PX,
  TAB_TEAR_OUT_DISTANCE_PX,
} from '@renderer/features/tabs/lib/sidebar-drag-constants'
import {
  SIDEBAR_PINNED_GROUP_DROP_ZONE_EXIT_SLOP_PX,
  isClientPointInsideSidebarPinnedDropZone,
  resolveSidebarPinnedGroupReorderTargetIndex,
  resolveSidebarPinnedGroupSourceExitBoundaryClientY,
  shouldPrioritizePinnedGroupReorderInPinnedArea,
} from '@renderer/features/tabs/lib/sidebar-pinned-section-layout'
import { createSidebarGroupPreviewDataUrl } from '@renderer/features/tabs/lib/sidebar-preview-renderer'
import {
  getScreenPointFromPointer,
  getScreenRect,
} from '@renderer/features/tabs/lib/sidebar-screen-geometry'
import {
  logSidebarDragDebug,
  logSidebarDragDebugAlways,
} from '@renderer/features/tabs/lib/sidebar-drag-debug-log'
import { recordSidebarDragPerformanceCounter } from '@renderer/features/tabs/lib/sidebar-drag-performance'
import type {
  SidebarPointerGestureFlowContext,
  SidebarPointerMoveFrame,
} from '@renderer/features/tabs/hooks/sidebar-pointer-gesture-types'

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

const PINNED_GROUP_UNPIN_ENTER_SLOP_PX = 20
const PINNED_GROUP_UNPIN_RETAIN_SLOP_PX = 14

type PinnedGroupNormalPreviewThreshold = {
  active: boolean
  boundaryY: number | null
  distanceBottomPastBoundary: number | null
  enterSlopPx: number
  nextActive: boolean
  reason: 'inside-threshold' | 'outside-x' | 'missing-boundary' | 'missing-rect'
  retainSlopPx: number
  thresholdY: number | null
}

function calculatePinnedGroupNormalPreviewThreshold(input: {
  active: boolean
  boundaryYOverride: number | null
  clientX: number
  draggedBottomY: number
  rect: DOMRect | null
}): PinnedGroupNormalPreviewThreshold {
  const { rect } = input
  const base = {
    active: input.active,
    boundaryY: null,
    distanceBottomPastBoundary: null,
    enterSlopPx: PINNED_GROUP_UNPIN_ENTER_SLOP_PX,
    retainSlopPx: PINNED_GROUP_UNPIN_RETAIN_SLOP_PX,
    thresholdY: null,
  }
  if (!rect) {
    return { ...base, nextActive: false, reason: 'missing-rect' }
  }
  if (input.clientX < rect.left || input.clientX > rect.right) {
    return { ...base, nextActive: false, reason: 'outside-x' }
  }

  const boundaryY =
    input.boundaryYOverride ??
    resolveSidebarPinnedGroupSourceExitBoundaryClientY(rect)
  if (boundaryY === null) {
    return { ...base, nextActive: false, reason: 'missing-boundary' }
  }
  const thresholdY = input.active
    ? boundaryY - PINNED_GROUP_UNPIN_RETAIN_SLOP_PX
    : boundaryY + PINNED_GROUP_UNPIN_ENTER_SLOP_PX
  return {
    ...base,
    boundaryY,
    distanceBottomPastBoundary: input.draggedBottomY - boundaryY,
    nextActive: input.draggedBottomY >= thresholdY,
    reason: 'inside-threshold',
    thresholdY,
  }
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
      groupDrag.lastTargetIndex = null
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
    const pinnedGroupExitRect =
      pinnedDropGeometry.groupDropZoneRect ??
      pinnedDropGeometry.boundaryRect ??
      pinnedDropGeometry.dropZoneRect
    const pinnedGroupPinZoneRect =
      pinnedDropGeometry.groupDropZoneRect ??
      pinnedDropGeometry.dropZoneRect
    const pinnedGroupPinZoneHitSlop = groupDrag.pinnedGroupPreviewActive
      ? SIDEBAR_PINNED_GROUP_DROP_ZONE_EXIT_SLOP_PX
      : 0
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
          lastTargetIndex: groupDrag.lastTargetIndex,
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
    const pointerInPinnedGroupPinZone =
      !group.pinned &&
      !leftStripBand &&
      isClientPointInsideSidebarPinnedDropZone(
        { clientX: event.clientX, clientY: event.clientY },
        pinnedGroupPinZoneRect,
        pinnedGroupPinZoneHitSlop,
      )
    const pinnedGroupNormalPreviewThreshold = group.pinned
      ? calculatePinnedGroupNormalPreviewThreshold({
          active: groupDrag.normalGroupPreviewActive,
          boundaryYOverride: groupDrag.normalGroupPreviewBoundaryY,
          clientX: event.clientX,
          draggedBottomY: draggedGroupBottomY,
          rect: pinnedGroupExitRect,
        })
      : null
    const pointerExitedPinnedGroupZone =
      Boolean(pinnedGroupNormalPreviewThreshold?.nextActive) &&
      !leftStripBand
    const shouldPrioritizePinnedGroupReorder =
      shouldPrioritizePinnedGroupReorderInPinnedArea({
        groupDropZoneRect: pinnedDropGeometry.groupDropZoneRect,
        groupPinned: group.pinned ?? false,
        pointer: { clientX: event.clientX, clientY: event.clientY },
        slopPx: 4,
      })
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
        shouldPrioritizePinnedGroupReorder,
        threshold: pinnedGroupNormalPreviewThreshold,
      })
    } else {
      logSidebarDragDebugAlways('group-drag:pinned-preview:threshold', {
        dropZoneRect: debugRect(pinnedDropGeometry.dropZoneRect),
        groupDropZoneRect: debugRect(pinnedDropGeometry.groupDropZoneRect),
        groupId: groupDrag.groupId,
        hitSlop: pinnedGroupPinZoneHitSlop,
        leftStripBand,
        pinZoneRect: debugRect(pinnedGroupPinZoneRect),
        pinnedGroupPreviewActive: groupDrag.pinnedGroupPreviewActive,
        pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
        pointerInPinnedGroupPinZone,
        pinnedGroups: summarizePinnedGroupTargets({
          draggedGroupId: groupDrag.groupId,
          readGroupClientRect,
          tabGroups,
        }),
        targetResolveDirection: pinnedGroupTargetResolveDirection,
        targetGroupIndex: pinnedGroupTargetIndex,
      })
    }
    const visualOriginTop = group.pinned
      || groupDrag.pinnedGroupPreviewActive
      || groupDrag.normalGroupPreviewActive
      ? groupRect.top
      : groupDrag.groupRect.top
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

    if (group.pinned && shouldPrioritizePinnedGroupReorder) {
      clearSidebarBlockReorderPreview()
      updateSidebarRuntimeBlockReorderPreview(null)
      const targetGroupIndex = resolveSidebarPinnedGroupReorderTargetIndex({
        direction: pinnedGroupTargetResolveDirection,
        draggedBounds: draggedGroupBounds,
        draggedGroupId: groupDrag.groupId,
        readGroupClientRect,
        tabGroups,
      })
      if (groupDrag.normalGroupPreviewActive) {
        groupDrag.normalGroupPreviewActive = false
        groupDrag.normalGroupPreviewBoundaryY = null
        setNormalGroupDragPreviewGroupId(null)
      }
      if (groupDrag.lastTargetIndex !== targetGroupIndex) {
        groupDrag.lastTargetIndex = targetGroupIndex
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
          targetResolveDirection: pinnedGroupTargetResolveDirection,
          targetGroupIndex,
          visualOriginTop,
          visualOffsetY: groupDrag.visualOffsetY,
        })
        window.browserShell.performTearOutHapticFeedback('alignment')
      }
      return
    }

    const updateNormalGroupBlockReorderTarget = (
      eventName: string,
      options: { forceStructuralPreview?: boolean } = {},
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
      const targetResolveDirection = resolveGroupBlockTargetDirection({
        dragDirection,
        lastTargetIndex: groupDrag.lastTargetIndex,
        sourceOrderIndex: groupDrag.sourceOrderIndex,
      })
      const targetIndex = computeSidebarBlockTargetIndex(
        draggedBounds,
        draggedItemId,
        targetResolveDirection,
      )
      const previewTargetIndex = targetIndex === groupDrag.sourceOrderIndex ? null : targetIndex
      if (groupDrag.lastTargetIndex !== previewTargetIndex) {
        let usedRuntimePreview: boolean | null = null
        const logGroupTargetChange = groupDrag.pinnedGroupPreviewActive || groupDrag.normalGroupPreviewActive
          ? logSidebarDragDebugAlways
          : logSidebarDragDebug
        logGroupTargetChange(eventName, {
          dragDirection,
          draggedBounds,
          draggedItemId,
          draggedTabIds: groupDrag.draggedTabIds,
          groupCollapsed: group.collapsed,
          groupId: groupDrag.groupId,
          groupPinned: group.pinned ?? false,
          lastTargetIndex: groupDrag.lastTargetIndex,
          normalGroupPreviewActive: groupDrag.normalGroupPreviewActive,
          pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
          previewTargetIndex,
          sourceOrderIndex: groupDrag.sourceOrderIndex,
          targetResolveDirection,
          targetIndex,
          visualOffsetY: groupDrag.visualOffsetY,
        })
        groupDrag.lastTargetIndex = previewTargetIndex
        if (previewTargetIndex === null) {
          clearSidebarBlockReorderPreview()
          clearSidebarRuntimeReorderPreview()
        } else {
          const nextPreview = {
            draggedItemId,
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
        window.browserShell.performTearOutHapticFeedback('alignment')
      }
    }

    if (pointerExitedPinnedGroupZone) {
      if (!groupDrag.normalGroupPreviewActive) {
        groupDrag.normalGroupPreviewActive = true
        groupDrag.normalGroupPreviewBoundaryY = pinnedGroupNormalPreviewThreshold?.boundaryY ?? null
        groupDrag.pinnedGroupPreviewActive = false
        groupDrag.lastTargetIndex = null
        logSidebarDragDebug('group-drag:normal-preview:enter', {
          boundaryRect: debugRect(pinnedDropGeometry.boundaryRect),
          dropZoneRect: debugRect(pinnedDropGeometry.dropZoneRect),
          groupDropZoneRect: debugRect(pinnedDropGeometry.groupDropZoneRect),
          groupId: groupDrag.groupId,
          draggedGroupBottomY,
          draggedGroupTopY,
          pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
          preparedGroupRect: debugRect(groupRect),
          startGroupRect: debugRect(groupDrag.groupRect),
          visualOffsetY: groupDrag.visualOffsetY,
        })
        setPinnedGroupDragPreviewGroupId(null)
        setPinnedGroupReorderPreview(null)
        setNormalGroupDragPreviewGroupId(groupDrag.groupId)
        window.browserShell.performTearOutHapticFeedback('alignment')
      }
      updateNormalGroupBlockReorderTarget('group-drag:normal-preview:target-change', {
        forceStructuralPreview: true,
      })
      return
    }

    if (groupDrag.normalGroupPreviewActive) {
      groupDrag.normalGroupPreviewActive = false
      groupDrag.normalGroupPreviewBoundaryY = null
      groupDrag.lastTargetIndex = null
      logSidebarDragDebug('group-drag:normal-preview:exit', {
        boundaryRect: debugRect(pinnedDropGeometry.boundaryRect),
        dropZoneRect: debugRect(pinnedDropGeometry.dropZoneRect),
        groupDropZoneRect: debugRect(pinnedDropGeometry.groupDropZoneRect),
        groupId: groupDrag.groupId,
        draggedGroupBottomY,
        draggedGroupTopY,
        pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
        preparedGroupRect: debugRect(groupRect),
        visualOffsetY: groupDrag.visualOffsetY,
      })
      setNormalGroupDragPreviewGroupId(null)
      clearSidebarBlockReorderPreview()
      updateSidebarRuntimeBlockReorderPreview(null)
      window.browserShell.performTearOutHapticFeedback('alignment')
      return
    }

    if (pointerInPinnedGroupPinZone) {
      clearSidebarBlockReorderPreview()
      updateSidebarRuntimeBlockReorderPreview(null)
      const targetGroupIndex = pinnedGroupTargetIndex
      if (!groupDrag.pinnedGroupPreviewActive) {
        groupDrag.pinnedGroupPreviewActive = true
        groupDrag.normalGroupPreviewActive = false
        groupDrag.normalGroupPreviewBoundaryY = null
        logSidebarDragDebugAlways('group-drag:pinned-preview:enter', {
          dropZoneRect: debugRect(pinnedDropGeometry.dropZoneRect),
          groupDropZoneRect: debugRect(pinnedDropGeometry.groupDropZoneRect),
          groupId: groupDrag.groupId,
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
      if (groupDrag.lastTargetIndex !== targetGroupIndex) {
        groupDrag.lastTargetIndex = targetGroupIndex
        if (targetGroupIndex === null) {
          setPinnedGroupReorderPreview(null)
        } else {
          setPinnedGroupReorderPreview({
            groupId: groupDrag.groupId,
            targetGroupIndex,
          })
        }
        logSidebarDragDebugAlways('group-drag:pinned-preview:target-change', {
          groupId: groupDrag.groupId,
          pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
          targetGroupIndex,
          visualOffsetY: groupDrag.visualOffsetY,
        })
        window.browserShell.performTearOutHapticFeedback('alignment')
      }
      return
    }

    if (groupDrag.pinnedGroupPreviewActive) {
      groupDrag.pinnedGroupPreviewActive = false
      groupDrag.lastTargetIndex = null
      logSidebarDragDebug('group-drag:pinned-preview:exit', {
        dropZoneRect: debugRect(pinnedDropGeometry.dropZoneRect),
        groupDropZoneRect: debugRect(pinnedDropGeometry.groupDropZoneRect),
        groupId: groupDrag.groupId,
        pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
        preparedGroupRect: debugRect(groupRect),
        visualOffsetY: groupDrag.visualOffsetY,
      })
      setPinnedGroupDragPreviewGroupId(null)
      clearSidebarBlockReorderPreview()
      updateSidebarRuntimeBlockReorderPreview(null)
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
        pinZoneRect: debugRect(pinnedGroupPinZoneRect),
        pinnedGroupPreviewActive: groupDrag.pinnedGroupPreviewActive,
        pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
        pointerInPinnedGroupPinZone,
        targetGroupIndex: pinnedGroupTargetIndex,
      })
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
    const targetIndex = groupDrag.lastTargetIndex
    const draggedTabIds = groupDrag.draggedTabIds
    logSidebarDragDebugAlways('group-drag:release:start', {
      draggedTabIds,
      groupId: groupDrag.groupId,
      pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
      previewBeginInFlight: groupDrag.previewBeginInFlight,
      previewSessionId: groupDrag.previewSessionId,
      releaseStage,
      targetIndex,
      normalGroupPreviewActive: groupDrag.normalGroupPreviewActive,
      pinnedGroupPreviewActive: groupDrag.pinnedGroupPreviewActive,
    })
    resetCollapsedGroupDragOpenDwell()
    const draggedGroupAtRelease = context.tabGroups.find((group) => group.id === groupDrag.groupId)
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
        logSidebarDragDebugAlways('group-drag:release:commit-reorder', {
          draggedTabIds,
          groupId: groupDrag.groupId,
          targetIndex,
        })
        reorderTabGroup(groupDrag.groupId, draggedTabIds, targetIndex)
        settleSidebarRuntimeReorderPreviewAfterCommit()
      }
    } else {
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
