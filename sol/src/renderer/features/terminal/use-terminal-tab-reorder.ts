import * as React from 'react'

import {
  TAB_REORDER_DIRECTION_DEAD_ZONE_PX,
  TAB_REORDER_OVERLAP_THRESHOLD,
} from './terminal-constants.ts'
import type {
  TerminalTab,
  TerminalTabDragVisual,
} from './terminal-types.ts'

export type TerminalTabDragDirection = 'left' | 'right' | 'none'

export interface TerminalTabRect {
  left: number
  right: number
  width: number
}

export function getTerminalTabDragDirection(
  deltaFromAnchor: number,
  deadZonePx = TAB_REORDER_DIRECTION_DEAD_ZONE_PX,
): TerminalTabDragDirection {
  if (deltaFromAnchor > deadZonePx) return 'right'
  if (deltaFromAnchor < -deadZonePx) return 'left'
  return 'none'
}

export function getTerminalTabDragOffset(input: {
  clientX: number
  grabOffsetX: number
  layoutLeft: number
}): number {
  return input.clientX - input.grabOffsetX - input.layoutLeft
}

export function reorderTerminalTabsByOverlap(input: {
  direction: TerminalTabDragDirection
  draggedLeft: number
  draggedWidth: number
  draggingInstanceId: string
  getTargetRect: (instanceId: string) => TerminalTabRect | null
  overlapThreshold?: number
  tabs: readonly TerminalTab[]
}): { reordered: boolean; tabs: TerminalTab[] } {
  const {
    direction,
    draggedLeft,
    draggedWidth,
    draggingInstanceId,
    getTargetRect,
    overlapThreshold = TAB_REORDER_OVERLAP_THRESHOLD,
    tabs,
  } = input

  const fromIndex = tabs.findIndex((tab) => tab.instanceId === draggingInstanceId)
  if (fromIndex < 0 || direction === 'none') {
    return { reordered: false, tabs: [...tabs] }
  }

  const moved = tabs[fromIndex]
  const target = direction === 'right'
    ? tabs[fromIndex + 1]
    : tabs[fromIndex - 1]
  if (!target) return { reordered: false, tabs: [...tabs] }

  const targetRect = getTargetRect(target.instanceId)
  if (!targetRect) return { reordered: false, tabs: [...tabs] }

  const draggedRight = draggedLeft + draggedWidth
  const overlapDistance = Math.min(targetRect.width, draggedWidth) * overlapThreshold
  const hasOverlappedTarget = direction === 'right'
    ? draggedRight >= targetRect.left + overlapDistance
    : draggedLeft <= targetRect.right - overlapDistance
  if (!hasOverlappedTarget) return { reordered: false, tabs: [...tabs] }

  const remaining = tabs.filter((tab) => tab.instanceId !== draggingInstanceId)
  const targetIndex = remaining.findIndex((tab) => tab.instanceId === target.instanceId)
  if (targetIndex < 0) return { reordered: false, tabs: [...tabs] }

  const insertionIndex = direction === 'right' ? targetIndex + 1 : targetIndex
  const next = [...remaining]
  next.splice(insertionIndex, 0, moved)
  const reordered = next.some((tab, index) => tab.instanceId !== tabs[index]?.instanceId)
  return { reordered, tabs: reordered ? next : [...tabs] }
}

interface UseTerminalTabReorderOptions {
  setActiveInstanceId: (instanceId: string) => void
  setTabs: React.Dispatch<React.SetStateAction<TerminalTab[]>>
  tabs: readonly TerminalTab[]
}

function rectFromElement(element: HTMLDivElement): TerminalTabRect {
  const rect = element.getBoundingClientRect()
  return {
    left: rect.left,
    right: rect.right,
    width: rect.width,
  }
}

export function useTerminalTabReorder({
  setActiveInstanceId,
  setTabs,
  tabs,
}: UseTerminalTabReorderOptions) {
  const draggingTabInstanceIdRef = React.useRef<string | null>(null)
  const tabDragDirectionRef = React.useRef<TerminalTabDragDirection>('none')
  const tabDragDirectionAnchorXRef = React.useRef(0)
  const tabDragGrabOffsetXRef = React.useRef(0)
  const tabDragLayoutLeftRef = React.useRef(0)
  const tabDragPointerXRef = React.useRef(0)
  const tabDragOffsetXRef = React.useRef(0)
  const tabDragWidthRef = React.useRef(0)
  const tabElementRefsRef = React.useRef<Map<string, HTMLDivElement>>(new Map())
  const [isReorderingTabs, setIsReorderingTabs] = React.useState(false)
  const [tabDragVisual, setTabDragVisual] = React.useState<TerminalTabDragVisual | null>(null)
  const tabOrderKey = React.useMemo(() => tabs.map((tab) => tab.instanceId).join('|'), [tabs])

  const setTabElementRef = React.useCallback((instanceId: string, element: HTMLDivElement | null) => {
    if (element) {
      tabElementRefsRef.current.set(instanceId, element)
    } else {
      tabElementRefsRef.current.delete(instanceId)
    }
  }, [])

  const finishTabReorder = React.useCallback(() => {
    draggingTabInstanceIdRef.current = null
    tabDragDirectionRef.current = 'none'
    tabDragDirectionAnchorXRef.current = 0
    setTabDragVisual(null)
    setIsReorderingTabs(false)
  }, [])

  const updateDraggedTabVisual = React.useCallback((clientX: number) => {
    const draggingInstanceId = draggingTabInstanceIdRef.current
    if (!draggingInstanceId) return

    const element = tabElementRefsRef.current.get(draggingInstanceId)
    if (!element) return

    const rect = rectFromElement(element)
    const layoutLeft = rect.left - tabDragOffsetXRef.current
    const offsetX = getTerminalTabDragOffset({
      clientX,
      grabOffsetX: tabDragGrabOffsetXRef.current,
      layoutLeft,
    })
    tabDragLayoutLeftRef.current = layoutLeft
    tabDragOffsetXRef.current = offsetX
    tabDragWidthRef.current = rect.width
    setTabDragVisual({ instanceId: draggingInstanceId, offsetX })
  }, [])

  const reorderDraggingTabByOverlap = React.useCallback(() => {
    const draggingInstanceId = draggingTabInstanceIdRef.current
    if (!draggingInstanceId) return

    const draggedLeft = tabDragLayoutLeftRef.current + tabDragOffsetXRef.current
    setTabs((previous) => {
      const result = reorderTerminalTabsByOverlap({
        direction: tabDragDirectionRef.current,
        draggedLeft,
        draggedWidth: tabDragWidthRef.current,
        draggingInstanceId,
        getTargetRect: (instanceId) => {
          const element = tabElementRefsRef.current.get(instanceId)
          return element ? rectFromElement(element) : null
        },
        tabs: previous,
      })

      if (!result.reordered) return previous
      tabDragDirectionRef.current = 'none'
      tabDragDirectionAnchorXRef.current = tabDragPointerXRef.current
      return result.tabs
    })
  }, [setTabs])

  const handleTerminalTabPointerDown = React.useCallback((
    tab: TerminalTab,
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    event.preventDefault()
    const rect = event.currentTarget.getBoundingClientRect()
    draggingTabInstanceIdRef.current = tab.instanceId
    tabDragDirectionRef.current = 'none'
    tabDragDirectionAnchorXRef.current = event.clientX
    tabDragGrabOffsetXRef.current = event.clientX - rect.left
    tabDragLayoutLeftRef.current = rect.left
    tabDragPointerXRef.current = event.clientX
    tabDragOffsetXRef.current = 0
    tabDragWidthRef.current = rect.width
    setTabDragVisual({ instanceId: tab.instanceId, offsetX: 0 })
    setIsReorderingTabs(true)
    setActiveInstanceId(tab.instanceId)
    event.currentTarget.setPointerCapture(event.pointerId)
  }, [setActiveInstanceId])

  const handleTerminalTabPointerMove = React.useCallback((event: Pick<PointerEvent, 'clientX'>) => {
    const draggingInstanceId = draggingTabInstanceIdRef.current
    if (!draggingInstanceId) return

    const dragDeltaFromAnchor = event.clientX - tabDragDirectionAnchorXRef.current
    tabDragDirectionRef.current = getTerminalTabDragDirection(dragDeltaFromAnchor)
    tabDragPointerXRef.current = event.clientX
    updateDraggedTabVisual(event.clientX)
    reorderDraggingTabByOverlap()
  }, [reorderDraggingTabByOverlap, updateDraggedTabVisual])

  React.useEffect(() => {
    if (!isReorderingTabs) return undefined
    window.addEventListener('pointerup', finishTabReorder)
    window.addEventListener('pointercancel', finishTabReorder)
    return () => {
      window.removeEventListener('pointerup', finishTabReorder)
      window.removeEventListener('pointercancel', finishTabReorder)
    }
  }, [finishTabReorder, isReorderingTabs])

  React.useLayoutEffect(() => {
    if (!isReorderingTabs) return
    updateDraggedTabVisual(tabDragPointerXRef.current)
  }, [isReorderingTabs, tabs, updateDraggedTabVisual])

  return {
    finishTabReorder,
    handleTerminalTabPointerDown,
    handleTerminalTabPointerMove,
    isReorderingTabs,
    setTabElementRef,
    tabDragVisual,
    tabOrderKey,
  }
}
