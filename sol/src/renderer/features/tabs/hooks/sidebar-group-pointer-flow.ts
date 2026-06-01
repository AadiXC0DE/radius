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
import { recordSidebarDragPerformanceCounter } from '@renderer/features/tabs/lib/sidebar-drag-performance'
import type {
  SidebarPointerGestureFlowContext,
  SidebarPointerMoveFrame,
} from '@renderer/features/tabs/hooks/sidebar-pointer-gesture-types'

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
    tabGroups,
    updateSidebarRuntimeBlockReorderPreview,
    updateSidebarBlockReorderPreview,
  } = context
  const groupDrag = groupDragSessionRef.current
  if (groupDrag && event.pointerId === groupDrag.pointerId) {
    const group = tabGroups.find((candidate) => candidate.id === groupDrag.groupId)
    if (!group) return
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
        groupDrag.dragStage = 'reordering'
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
      groupDrag.dragStage = 'reordering'
    }
    if (groupDrag.dragStage === 'pressed' && leftStripBand && !groupDrag.previewBeginInFlight) {
      groupDrag.lastTargetIndex = null
      clearSidebarBlockReorderPreview()
      clearSidebarRuntimeReorderPreview()
      groupDrag.dragStage = 'lifting'
      groupDrag.previewBeginInFlight = true
      void beginTabGroupTearOutPreview(groupDrag.groupId, screenPoint, getScreenRect(groupDrag.groupRect), {
        initialPhase: 'lifting',
        orientation: 'vertical',
        tabSnapshotDataUrl: createSidebarGroupPreviewDataUrl(group),
      })
        .then((result) => {
          const latest = groupDragSessionRef.current
          if (!latest || latest.pointerId !== groupDrag.pointerId) {
            if (result?.previewSessionId) void cancelTabTearOutPreview(result.previewSessionId, { mode: 'discard' })
            return
          }
          latest.previewBeginInFlight = false
          if (!result) {
            latest.dragStage = 'pressed'
            return
          }
          if (latest.dragStage !== 'lifting') {
            void cancelTabTearOutPreview(result.previewSessionId, { mode: 'discard' })
            return
          }
          latest.previewSessionId = result.previewSessionId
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
          console.error('[browser-shell] failed to begin tab group tear-out preview', error)
        })
      return
    }
    if (groupDrag.dragStage !== 'reordering') return
    groupDrag.dragStage = 'reordering'
    const groupRect = readGroupClientRect(groupDrag.groupId)
    if (groupRect) {
      const visualRect = groupRect
      const naturalTop = visualRect.top - groupDrag.visualOffsetY
      groupDrag.visualOffsetY = event.clientY - groupDrag.grabOffsetY - naturalTop
      setDraggingGroupVisual({ groupId: groupDrag.groupId, offsetY: groupDrag.visualOffsetY })
    }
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
    const targetIndex = computeSidebarBlockTargetIndex(
      draggedBounds,
      draggedItemId,
      dragDirection,
    )
    const previewTargetIndex = targetIndex === groupDrag.sourceOrderIndex ? null : targetIndex
    if (groupDrag.lastTargetIndex !== previewTargetIndex) {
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
        if (!updateSidebarRuntimeBlockReorderPreview(nextPreview)) {
          updateSidebarBlockReorderPreview(nextPreview)
        }
      }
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
    reorderTabBlock,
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
    resetCollapsedGroupDragOpenDwell()
    groupDragSessionRef.current = null
    setDraggingGroupVisual(null)
    setTornOutGroupId((groupId) => (groupId === groupDrag.groupId ? null : groupId))
    clearSidebarBlockReorderPreview()
    if (releaseStage === 'reordering' && targetIndex !== null) {
      recordSidebarDragPerformanceCounter('commitWrites')
      reorderTabBlock(draggedTabIds, targetIndex)
      settleSidebarRuntimeReorderPreviewAfterCommit()
    } else {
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
      if (groupDrag.dragStage === 'lifting' && (releasedOutsideStripBand || crossWindowHoverActive)) {
        void commitTabGroupTearOut(previewSessionId, groupDrag.groupId).catch((error) => {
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
