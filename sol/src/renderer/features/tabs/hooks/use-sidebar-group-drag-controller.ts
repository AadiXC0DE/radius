import { useCallback, useRef, type PointerEvent as ReactPointerEvent } from 'react'

import {
  createPressedSidebarGroupDragSession,
  type SidebarGroupDragSession,
} from '@renderer/features/tabs/lib/sidebar-drag-sessions'
import { getScreenPointFromPointer } from '@renderer/features/tabs/lib/sidebar-screen-geometry'
import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'

type UseSidebarGroupDragControllerOptions = {
  readGroupClientRect: (groupId: string) => DOMRect | null
}

export function useSidebarGroupDragController({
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
      const groupRect =
        readGroupClientRect(group.id) ??
        event.currentTarget.getBoundingClientRect()
      groupDragSessionRef.current = createPressedSidebarGroupDragSession({
        grabOffsetY: event.clientY - groupRect.top,
        groupId: group.id,
        groupRect,
        latestScreenPoint: getScreenPointFromPointer(event),
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
      })
    },
    [readGroupClientRect],
  )

  return {
    groupDragSessionRef,
    handleGroupHeaderPointerDown,
  }
}
