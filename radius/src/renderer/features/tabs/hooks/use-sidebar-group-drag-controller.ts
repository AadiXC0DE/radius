import { useCallback, useRef, type PointerEvent as ReactPointerEvent } from 'react'

import {
  createPressedSidebarGroupDragSession,
  type SidebarGroupDragSession,
} from '@renderer/features/tabs/lib/sidebar-drag-sessions'
import { beginSidebarDragPerformanceSession } from '@renderer/features/tabs/lib/sidebar-drag-performance'
import {
  logSidebarDragDebug,
} from '@renderer/features/tabs/lib/sidebar-drag-debug-log'
import { getScreenPointFromPointer } from '@renderer/features/tabs/lib/sidebar-screen-geometry'
import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'
import {
  sidebarOrderItemKindForGroup,
  sidebarOrderItemReverseReleaseMode,
  type SidebarOrderItem,
  type SidebarOrderItemKind,
} from '@renderer/features/tabs/lib/sidebar-layout-model'

type UseSidebarGroupDragControllerOptions = {
  getSidebarDragItems: () => readonly SidebarOrderItem[]
  onBeforeDragStart: (options: {
    activeDrag: {
      blockDraggedItemId: string
      blockDraggedItemKind: SidebarOrderItemKind
      draggedTabIds: readonly number[]
      sourceGroupId: string
    }
  }) => void
  readGroupClientRect: (groupId: string) => DOMRect | null
}

const SIDEBAR_GROUP_HEADER_DRAG_IGNORED_TARGET_SELECTOR = [
  'button:not(.tabs-sidebar__group-name)',
  'input',
  'textarea',
  'select',
  'a',
  '[data-sidebar-drag-ignore="true"]',
  '.tabs-sidebar__group-toggle',
  '.tabs-sidebar__group-disclosure',
  '.tabs-sidebar__group-menu',
].join(', ')

function hasClosestElement(target: EventTarget | null): target is Element {
  return typeof (target as Element | null)?.closest === 'function'
}

export function findSidebarGroupHeaderDragIgnoredElement(target: EventTarget | null): Element | null {
  if (!hasClosestElement(target)) return null
  return target.closest(SIDEBAR_GROUP_HEADER_DRAG_IGNORED_TARGET_SELECTOR)
}

export function shouldBlockSidebarGroupDragForManagedGroup(
  group: Pick<TabGroup, 'kind' | 'managed' | 'pinned'>,
): boolean {
  return group.managed === true && group.kind !== 'agent' && group.pinned !== true
}

function findBlockSourceOrderIndex(
  items: readonly { id: string; orderSize: number }[],
  itemId: string,
): number | null {
  let orderIndex = 0
  for (const item of items) {
    if (item.id === itemId) return orderIndex
    orderIndex += item.orderSize
  }
  return null
}

function resolveBlockMaxTargetOrderIndex(
  items: readonly { orderSize: number }[],
  draggedOrderSize: number,
): number {
  const totalOrderSize = items.reduce((count, item) => count + item.orderSize, 0)
  return Math.max(0, totalOrderSize - Math.max(1, draggedOrderSize))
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
      const ignoredControl = findSidebarGroupHeaderDragIgnoredElement(target)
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
      const draggedOrderItemKind = draggedItem?.kind ?? sidebarOrderItemKindForGroup(group)
      const draggedOrderSize = draggedItem?.orderSize ?? Math.max(1, group.tabIds.length)
      const draggedReverseReleaseMode =
        draggedItem?.reverseReleaseMode ?? sidebarOrderItemReverseReleaseMode(draggedOrderItemKind)
      onBeforeDragStart({
        activeDrag: {
          blockDraggedItemId: draggedItemId,
          blockDraggedItemKind: draggedOrderItemKind,
          draggedTabIds,
          sourceGroupId: group.id,
        },
      })
      const groupRect =
        readGroupClientRect(group.id) ??
        event.currentTarget.getBoundingClientRect()
      const sourceOrderIndex = findBlockSourceOrderIndex(dragItems, draggedItemId)
      if (group.pinned && sourceOrderIndex === null) {
        logSidebarDragDebug('group-drag:pointerdown:pinned-source-not-in-normal-block-items', {
          dragItems: dragItems.map((item) => ({ id: item.id, orderSize: item.orderSize, tabIds: item.tabIds })),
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
        draggedOrderItemKind,
        draggedOrderSize,
        draggedReverseReleaseMode,
        draggedTabIds,
        grabOffsetY: event.clientY - groupRect.top,
        groupId: group.id,
        groupRect,
        latestScreenPoint: getScreenPointFromPointer(event),
        normalBlockMaxTargetOrderIndex: resolveBlockMaxTargetOrderIndex(
          dragItems,
          draggedOrderSize,
        ),
        pointerId: event.pointerId,
        sourceOrderIndex,
        startX: event.clientX,
        startY: event.clientY,
      })
      logSidebarDragDebug('group-drag:pointerdown:start', {
        dragItems: dragItems.map((item) => ({ id: item.id, orderSize: item.orderSize, tabIds: item.tabIds })),
        draggedItemId,
        draggedOrderItemKind,
        draggedOrderSize,
        draggedReverseReleaseMode,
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
