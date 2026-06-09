import { flushSync } from 'react-dom'

import {
  SIDEBAR_TAB_GEOMETRY,
  TAB_REORDER_DISTANCE_PX,
  TAB_TEAR_OUT_DISTANCE_PX,
} from '@renderer/features/tabs/lib/sidebar-drag-constants'
import { createSidebarGroupPreviewDataUrl } from '@renderer/features/tabs/lib/sidebar-preview-renderer'
import {
  getScreenPointFromPointer,
  getScreenRect,
} from '@renderer/features/tabs/lib/sidebar-screen-geometry'
import { logSidebarDragDebug } from '@renderer/features/tabs/lib/sidebar-drag-debug-log'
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
    readSidebarListClientRect,
    readGroupClientRect,
    returnTabTearOutToDockedReplica,
    scheduleUpdatePreview,
    setDraggingGroupVisual,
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
    const nextVisualOffsetY = event.clientY - groupDrag.grabOffsetY - groupDrag.groupRect.top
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
      logSidebarDragDebug('group-drag:target-change', {
        dragDirection,
        draggedBounds,
        draggedItemId,
        draggedTabIds: groupDrag.draggedTabIds,
        groupCollapsed: group.collapsed,
        groupId: groupDrag.groupId,
        lastTargetIndex: groupDrag.lastTargetIndex,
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
        updateSidebarRuntimeBlockReorderPreview(null)
      } else {
        const nextPreview = {
          draggedItemId,
          draggedTabIds: groupDrag.draggedTabIds,
          targetOrderIndex: previewTargetIndex,
        }
        usedRuntimePreview = updateSidebarRuntimeBlockReorderPreview(nextPreview)
        logSidebarDragDebug('group-drag:preview:update', {
          groupId: groupDrag.groupId,
          nextPreview,
          usedRuntimePreview,
        })
        if (!usedRuntimePreview) {
          updateSidebarBlockReorderPreview(nextPreview)
        }
      }
      logSidebarDragDebug('group-drag:haptic:alignment', {
        groupId: groupDrag.groupId,
        previewTargetIndex,
        targetIndex,
        usedRuntimePreview,
      })
      window.browserShell.performTearOutHapticFeedback('alignment')
    }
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
    logSidebarDragDebug('group-drag:release:start', {
      draggedTabIds,
      groupId: groupDrag.groupId,
      pointer: { clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId },
      previewBeginInFlight: groupDrag.previewBeginInFlight,
      previewSessionId: groupDrag.previewSessionId,
      releaseStage,
      targetIndex,
    })
    resetCollapsedGroupDragOpenDwell()
    groupDragSessionRef.current = null
    setDraggingGroupVisual(null)
    setTornOutGroupId((groupId) => (groupId === groupDrag.groupId ? null : groupId))
    clearSidebarBlockReorderPreview()
    if (releaseStage === 'reordering' && targetIndex !== null) {
      recordSidebarDragPerformanceCounter('commitWrites')
      logSidebarDragDebug('group-drag:release:commit-reorder', {
        draggedTabIds,
        groupId: groupDrag.groupId,
        targetIndex,
      })
      reorderTabGroup(groupDrag.groupId, draggedTabIds, targetIndex)
      settleSidebarRuntimeReorderPreviewAfterCommit()
    } else {
      logSidebarDragDebug('group-drag:release:clear-reorder-preview', {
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
