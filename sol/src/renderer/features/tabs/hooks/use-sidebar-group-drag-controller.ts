import { useCallback, useRef, type PointerEvent as ReactPointerEvent } from 'react'

import {
  createPressedSidebarGroupDragSession,
  type SidebarGroupDragSession,
} from '@renderer/features/tabs/lib/sidebar-drag-sessions'
import { beginSidebarDragPerformanceSession } from '@renderer/features/tabs/lib/sidebar-drag-performance'
import { getScreenPointFromPointer } from '@renderer/features/tabs/lib/sidebar-screen-geometry'
import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'

type UseSidebarGroupDragControllerOptions = {
  getSidebarDragItems: () => readonly { id: string; tabIds: readonly number[] }[]
  onBeforeDragStart: (options: {
    activeDrag: {
      blockDraggedItemId: string
      draggedTabIds: readonly number[]
      sourceGroupId: string
    }
  }) => void
  readGroupClientRect: (groupId: string) => DOMRect | null
}

function findBlockSourceOrderIndex(
  items: readonly { id: string; tabIds: readonly number[] }[],
  itemId: string,
): number | null {
  let orderIndex = 0
  for (const item of items) {
    if (item.id === itemId) return orderIndex
    orderIndex += item.tabIds.length
  }
  return null
}

export function useSidebarGroupDragController({
  getSidebarDragItems,
  onBeforeDragStart,
  readGroupClientRect,
}: UseSidebarGroupDragControllerOptions) {
  const groupDragSessionRef = useRef<SidebarGroupDragSession | null>(null)

  const handleGroupHeaderPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>, group: TabGroup) => {
      if (event.button !== 0) return
      // Managed (project) groups are durable projections of conversation
      // membership, so they don't reorder via header drag — the reconcile
      // pass would snap them back. Bail before opening a drag session.
      if (group.managed) return
      const target = event.target as HTMLElement
      if (target.closest('input, .tabs-sidebar__group-toggle, .tabs-sidebar__group-menu')) return
      const draggedItemId = `group:${group.id}`
      onBeforeDragStart({
        activeDrag: {
          blockDraggedItemId: draggedItemId,
          draggedTabIds: group.tabIds,
          sourceGroupId: group.id,
        },
      })
      const dragItems = getSidebarDragItems()
      const draggedItem = dragItems.find((item) => item.id === draggedItemId)
      const groupRect =
        readGroupClientRect(group.id) ??
        event.currentTarget.getBoundingClientRect()
      groupDragSessionRef.current = createPressedSidebarGroupDragSession({
        draggedTabIds: draggedItem?.tabIds ?? group.tabIds,
        grabOffsetY: event.clientY - groupRect.top,
        groupId: group.id,
        groupRect,
        latestScreenPoint: getScreenPointFromPointer(event),
        pointerId: event.pointerId,
        sourceOrderIndex: findBlockSourceOrderIndex(dragItems, draggedItemId),
        startX: event.clientX,
        startY: event.clientY,
      })
      beginSidebarDragPerformanceSession('group')
    },
    [getSidebarDragItems, onBeforeDragStart, readGroupClientRect],
  )

  return {
    groupDragSessionRef,
    handleGroupHeaderPointerDown,
  }
}
