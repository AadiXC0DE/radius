import { useCallback, useEffect, useRef } from 'react'

import { handleSidebarGroupPointerEnd, handleSidebarGroupPointerMove } from '@renderer/features/tabs/hooks/sidebar-group-pointer-flow'
import { handleSidebarTabPointerEnd, handleSidebarTabPointerMove } from '@renderer/features/tabs/hooks/sidebar-tab-pointer-flow'
import type {
  SidebarPointerGestureFlowContext,
  UseSidebarPointerGestureControllerOptions,
} from '@renderer/features/tabs/hooks/sidebar-pointer-gesture-types'
import { useWindowPointerDragListeners } from '@renderer/features/tabs/hooks/use-window-pointer-drag-listeners'

export function useSidebarPointerGestureController(options: UseSidebarPointerGestureControllerOptions) {
  const sourceHoverActiveRef = useRef(false)
  const flowContextRef = useRef<SidebarPointerGestureFlowContext | null>(null)
  flowContextRef.current = {
    ...options,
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

  useEffect(() => {
    const context = flowContextRef.current
    if (!context) return
    if (context.hoveredTabId !== null && !context.tabs.some((tab) => tab.tabId === context.hoveredTabId)) {
      context.setHoveredTabId(null)
    }
  }, [options.hoveredTabId, options.setHoveredTabId, options.tabs])

  const finishDragSession = useCallback(async () => {
    const context = flowContextRef.current
    if (!context) return

    context.resetCollapsedGroupDragOpenDwell()
    const current = context.dragSessionRef.current
    context.dragSessionRef.current = null
    if (current) {
      context.commitPendingGroupDrop(current.tabId)
    } else {
      context.clearPendingGroupDrop()
    }
    context.setDraggingTabId(null)
    context.setDragSourceGroupPlaceholder(null)
    context.clearLocalHoverInsertionState()
    context.setPinnedDropPreviewIndex(null)
    context.setRendererDragGhost(null)
    context.setPinnedDropTargetActive(false)
    context.setTornOutTabId(null)
    context.setReorderingTabId(null)
    if (!current?.previewSessionId) {
      void context.discardTabTearOutPrime()
      return
    }
    await context.cancelTabTearOutPreview(current.previewSessionId)
  }, [])

  useEffect(() => {
    return () => {
      void finishDragSession()
    }
  }, [finishDragSession])

  const handleTrackedPointerMove = useCallback((event: PointerEvent) => {
    const context = flowContextRef.current
    if (!context) return
    if (handleSidebarGroupPointerMove(event, context) !== false) return
    handleSidebarTabPointerMove(event, context)
  }, [])

  const handleTrackedPointerEnd = useCallback((event: PointerEvent) => {
    const context = flowContextRef.current
    if (!context) return
    if (handleSidebarGroupPointerEnd(event, context) !== false) return
    void handleSidebarTabPointerEnd(event, context)
  }, [])

  useWindowPointerDragListeners({
    onPointerEnd: handleTrackedPointerEnd,
    onPointerMove: handleTrackedPointerMove,
  })
}
