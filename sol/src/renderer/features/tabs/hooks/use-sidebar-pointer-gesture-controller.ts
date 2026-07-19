import { useCallback, useEffect, useRef } from 'react'

import { handleSidebarGroupPointerEnd, handleSidebarGroupPointerMove } from '@renderer/features/tabs/hooks/sidebar-group-pointer-flow'
import { handleSidebarTabPointerEnd, handleSidebarTabPointerMove } from '@renderer/features/tabs/hooks/sidebar-tab-pointer-flow'
import type {
  SidebarPointerGestureFlowContext,
  SidebarPointerMoveFrame,
  UseSidebarPointerGestureControllerOptions,
} from '@renderer/features/tabs/hooks/sidebar-pointer-gesture-types'
import { useWindowPointerDragListeners } from '@renderer/features/tabs/hooks/use-window-pointer-drag-listeners'
import {
  endSidebarDragPerformanceSession,
  recordSidebarDragPerformanceCounter,
} from '@renderer/features/tabs/lib/sidebar-drag-performance'
import {
  beginSidebarDragFrameBenchmarkDecision,
  beginSidebarDragFrameBenchmarkPointerSample,
  endSidebarDragFrameBenchmarkDecision,
  resetSidebarDragFrameBenchmarkState,
} from '@renderer/features/tabs/lib/sidebar-drag-frame-benchmark'

function captureSidebarPointerMoveFrame(event: PointerEvent): SidebarPointerMoveFrame {
  return {
    benchmarkSample: beginSidebarDragFrameBenchmarkPointerSample({
      clientX: event.clientX,
      clientY: event.clientY,
      pointerId: event.pointerId,
    }),
    clientX: event.clientX,
    clientY: event.clientY,
    pointerId: event.pointerId,
  }
}

function updateRendererDragGhostFromPointer(
  event: PointerEvent,
  context: SidebarPointerGestureFlowContext,
): void {
  const session = context.dragSessionRef.current
  if (!session || session.pointerId !== event.pointerId) return
  const ghost = context.readRendererDragGhost()
  if (!ghost) return

  const left = ghost.shape === 'pinned'
    ? Math.round(event.clientX - ghost.width / 2)
    : ghost.left
  const top = event.clientY - ghost.grabOffsetY
  if (left === ghost.left && top === ghost.top) return
  context.setRendererDragGhost({ ...ghost, left, top })
}

export function useSidebarPointerGestureController(options: UseSidebarPointerGestureControllerOptions) {
  const pointerMoveFrameActiveRef = useRef(false)
  const pointerMoveFrameRafIdRef = useRef<number | null>(null)
  const pendingPointerMoveFrameRef = useRef<SidebarPointerMoveFrame | null>(null)
  const sourceHoverActiveRef = useRef(false)
  const flowContextRef = useRef<SidebarPointerGestureFlowContext | null>(null)
  flowContextRef.current = {
    ...options,
    pointerMoveFrameActiveRef,
    sourceHoverActiveRef,
  }

  useEffect(() => {
    return window.browserShell.onTearOutSourceHoverState((event) => {
      const context = flowContextRef.current
      const session = context?.dragSessionRef.current ?? context?.groupDragSessionRef.current
      if (!session || session.previewSessionId !== event.previewSessionId) {
        sourceHoverActiveRef.current = false
        return
      }
      sourceHoverActiveRef.current = event.active
    })
  }, [])

  const finishDragSession = useCallback(async () => {
    const context = flowContextRef.current
    if (!context) return

    context.resetCollapsedGroupDragOpenDwell()
    const current = context.dragSessionRef.current
    context.dragSessionRef.current = null
    if (current) {
      await context.commitPendingGroupDrop(current.tabId)
    } else {
      context.clearPendingGroupDrop()
    }
    context.setDraggingTabId(null)
    context.setDragSourceGroupPlaceholder(null)
    context.clearLocalHoverInsertionState()
    context.setPinnedDropPreviewIndex(null)
    context.clearSidebarPinnedRuntimePreview()
    context.setRendererDragGhost(null)
    context.setPinnedDropTargetActive(false)
    context.clearSidebarBlockReorderPreview()
    context.clearSidebarRuntimeReorderPreview()
    context.clearSidebarDragScene()
    resetSidebarDragFrameBenchmarkState()
    context.setTornOutTabId(null)
    context.setReorderingTabId(null)
    endSidebarDragPerformanceSession('finish-drag-session')
    if (!current?.previewSessionId) {
      void context.discardTabTearOutPrime()
      return
    }
    await context.cancelTabTearOutPreview(current.previewSessionId)
  }, [])

  const dispatchPointerMoveFrame = useCallback((frame: SidebarPointerMoveFrame) => {
    const context = flowContextRef.current
    if (!context) return
    beginSidebarDragFrameBenchmarkDecision(frame.benchmarkSample)
    pointerMoveFrameActiveRef.current = true
    try {
      recordSidebarDragPerformanceCounter('visualFrames')
      if (handleSidebarGroupPointerMove(frame, context) !== false) return
      handleSidebarTabPointerMove(frame, context)
    } finally {
      endSidebarDragFrameBenchmarkDecision()
      pointerMoveFrameActiveRef.current = false
    }
  }, [])

  const flushPendingPointerMoveFrame = useCallback(() => {
    const rafId = pointerMoveFrameRafIdRef.current
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId)
      pointerMoveFrameRafIdRef.current = null
    }
    const frame = pendingPointerMoveFrameRef.current
    pendingPointerMoveFrameRef.current = null
    if (frame) {
      dispatchPointerMoveFrame(frame)
    }
  }, [dispatchPointerMoveFrame])

  useEffect(() => {
    return () => {
      const rafId = pointerMoveFrameRafIdRef.current
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
        pointerMoveFrameRafIdRef.current = null
      }
      pendingPointerMoveFrameRef.current = null
      void finishDragSession()
    }
  }, [finishDragSession])

  const handleTrackedPointerMove = useCallback((event: PointerEvent) => {
    recordSidebarDragPerformanceCounter('pointerEvents')
    const context = flowContextRef.current
    if (context) updateRendererDragGhostFromPointer(event, context)
    pendingPointerMoveFrameRef.current = captureSidebarPointerMoveFrame(event)
    if (pointerMoveFrameRafIdRef.current !== null) return
    pointerMoveFrameRafIdRef.current = window.requestAnimationFrame(() => {
      pointerMoveFrameRafIdRef.current = null
      const frame = pendingPointerMoveFrameRef.current
      pendingPointerMoveFrameRef.current = null
      if (frame) {
        dispatchPointerMoveFrame(frame)
      }
    })
  }, [dispatchPointerMoveFrame])

  const handleTrackedPointerEnd = useCallback((event: PointerEvent) => {
    const context = flowContextRef.current
    if (!context) return
    flushPendingPointerMoveFrame()
    if (handleSidebarGroupPointerEnd(event, context) !== false) {
      endSidebarDragPerformanceSession('pointer-end')
      return
    }
    void handleSidebarTabPointerEnd(event, context)
      .finally(() => endSidebarDragPerformanceSession('pointer-end'))
  }, [flushPendingPointerMoveFrame])

  const cancelActiveTabDragSession = useCallback((): boolean => {
    const context = flowContextRef.current
    if (!context?.dragSessionRef.current) return false
    // Drop any queued move frame — a canceled gesture must not apply one
    // more reorder before tearing down.
    const rafId = pointerMoveFrameRafIdRef.current
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId)
      pointerMoveFrameRafIdRef.current = null
    }
    pendingPointerMoveFrameRef.current = null
    void finishDragSession()
    return true
  }, [finishDragSession])

  // `pointercancel` = system revoked the pointer mid-gesture. Committing
  // here (the old behavior: pointercancel shared the pointerup handler)
  // could tear the tab out or reorder it from a gesture the user never
  // released; cancel the session instead. Group drags keep the legacy
  // end-handler path.
  const handleTrackedPointerCancel = useCallback((event: PointerEvent) => {
    if (cancelActiveTabDragSession()) {
      endSidebarDragPerformanceSession('pointer-cancel')
      return
    }
    handleTrackedPointerEnd(event)
  }, [cancelActiveTabDragSession, handleTrackedPointerEnd])

  // Escape cancels an in-flight sidebar tab drag.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (cancelActiveTabDragSession()) {
        event.preventDefault()
        event.stopPropagation()
        endSidebarDragPerformanceSession('escape-cancel')
      }
    }
    window.addEventListener('keydown', handleKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true })
  }, [cancelActiveTabDragSession])

  useWindowPointerDragListeners({
    onPointerCancel: handleTrackedPointerCancel,
    onPointerEnd: handleTrackedPointerEnd,
    onPointerMove: handleTrackedPointerMove,
  })
}
