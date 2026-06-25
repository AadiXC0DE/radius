import { useCallback, useRef, type PointerEvent as ReactPointerEvent } from 'react'

import {
  createPressedSidebarGroupDragSession,
  type SidebarGroupDragSession,
} from '@renderer/features/tabs/lib/sidebar-drag-sessions'
import { beginSidebarDragPerformanceSession } from '@renderer/features/tabs/lib/sidebar-drag-performance'
import {
  logSidebarDragDebug,
  // #region DEBUG
  logSidebarEmptyGroupReorderDebug,
  // #endregion DEBUG
} from '@renderer/features/tabs/lib/sidebar-drag-debug-log'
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

export function shouldBlockSidebarGroupDragForManagedGroup(
  group: Pick<TabGroup, 'kind' | 'managed' | 'pinned'>,
): boolean {
  return group.managed === true && group.kind !== 'agent' && group.pinned !== true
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
      if (event.button !== 0) {
        logSidebarDragDebug('group-drag:pointerdown:ignored-button', {
          button: event.button,
          groupId: group.id,
        })
        return
      }
      // Managed project groups are durable projections of conversation
      // membership. Agent task groups are also managed, but they are transient
      // working UI and should still reorder like ordinary tab groups.
      if (shouldBlockSidebarGroupDragForManagedGroup(group)) {
        logSidebarDragDebug('group-drag:pointerdown:ignored-managed', {
          groupId: group.id,
          kind: group.kind ?? null,
          pinned: group.pinned ?? false,
          tabIds: group.tabIds,
        })
        return
      }
      const target = event.target as HTMLElement
      const ignoredControl = target.closest('input, .tabs-sidebar__group-toggle, .tabs-sidebar__group-menu')
      if (ignoredControl) {
        logSidebarDragDebug('group-drag:pointerdown:ignored-control', {
          className: ignoredControl.className,
          groupId: group.id,
          groupPinned: group.pinned ?? false,
          pointer: {
            clientX: event.clientX,
            clientY: event.clientY,
            pointerId: event.pointerId,
          },
          tagName: ignoredControl.tagName,
          targetClassName: target.className,
          targetTagName: target.tagName,
        })
        return
      }
      const draggedItemId = `group:${group.id}`
      const dragItems = getSidebarDragItems()
      const draggedItem = dragItems.find((item) => item.id === draggedItemId)
      const draggedTabIds = draggedItem?.tabIds ?? group.tabIds
      onBeforeDragStart({
        activeDrag: {
          blockDraggedItemId: draggedItemId,
          draggedTabIds,
          sourceGroupId: group.id,
        },
      })
      const groupRect =
        readGroupClientRect(group.id) ??
        event.currentTarget.getBoundingClientRect()
      const sourceOrderIndex = findBlockSourceOrderIndex(dragItems, draggedItemId)
      // #region DEBUG
      if (draggedTabIds.length === 0 || group.tabIds.length === 0) {
        logSidebarEmptyGroupReorderDebug('H1', 'group-drag:pointerdown:empty-group-source', {
          dragItems: dragItems.map((item, index) => ({
            id: item.id,
            index,
            isDragged: item.id === draggedItemId,
            kind: item.kind,
            tabIds: item.tabIds,
          })),
          draggedItemFound: Boolean(draggedItem),
          draggedItemId,
          draggedTabIds,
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
          groupRect: {
            bottom: groupRect.bottom,
            height: groupRect.height,
            left: groupRect.left,
            right: groupRect.right,
            top: groupRect.top,
            width: groupRect.width,
          },
          pointer: {
            clientX: event.clientX,
            clientY: event.clientY,
            pointerId: event.pointerId,
          },
          sourceOrderIndex,
        })
      }
      // #endregion DEBUG
      if (group.pinned && sourceOrderIndex === null) {
        logSidebarDragDebug('group-drag:pointerdown:pinned-source-not-in-normal-block-items', {
          dragItems: dragItems.map((item) => ({ id: item.id, tabIds: item.tabIds })),
          draggedItemId,
          groupId: group.id,
          groupRect: {
            bottom: groupRect.bottom,
            height: groupRect.height,
            left: groupRect.left,
            right: groupRect.right,
            top: groupRect.top,
            width: groupRect.width,
          },
          pointer: {
            clientX: event.clientX,
            clientY: event.clientY,
            pointerId: event.pointerId,
          },
        })
      }
      groupDragSessionRef.current = createPressedSidebarGroupDragSession({
        draggedTabIds,
        grabOffsetY: event.clientY - groupRect.top,
        groupId: group.id,
        groupRect,
        latestScreenPoint: getScreenPointFromPointer(event),
        pointerId: event.pointerId,
        sourceOrderIndex,
        startX: event.clientX,
        startY: event.clientY,
      })
      logSidebarDragDebug('group-drag:pointerdown:start', {
        dragItems: dragItems.map((item) => ({ id: item.id, tabIds: item.tabIds })),
        draggedItemId,
        draggedTabIds,
        groupCollapsed: group.collapsed,
        groupId: group.id,
        groupPinned: group.pinned ?? false,
        groupRect: {
          bottom: groupRect.bottom,
          height: groupRect.height,
          left: groupRect.left,
          right: groupRect.right,
          top: groupRect.top,
          width: groupRect.width,
        },
        pointer: {
          clientX: event.clientX,
          clientY: event.clientY,
          pointerId: event.pointerId,
        },
        sourceOrderIndex,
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
