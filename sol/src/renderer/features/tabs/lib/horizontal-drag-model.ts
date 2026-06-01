import type { TabGroup } from '../groups/tab-groups'
import type { PreparedHorizontalTabStripGeometry } from './horizontal-layout-model'

export const HORIZONTAL_DRAG_POLICY = {
  groupEdgeBufferPx: 8,
  groupEntryPenetrationPx: 22,
} as const

export type HorizontalDragDirection = 'left' | 'right'

export type HorizontalRect = {
  bottom: number
  height: number
  left: number
  right: number
  top: number
  width: number
}

export type ProjectedHorizontalDragRect = {
  centerY: number
  left: number
  right: number
}

export type HorizontalReorderSlot = {
  left: number
  tabIds: readonly number[]
  width: number
}

export type HorizontalGroupTabSlot = {
  left: number
  tabId: number
  width: number
}

export function resolveHorizontalGroupPreviewTabIndex(input: {
  direction?: HorizontalDragDirection
  draggedBounds?: { left: number; right: number }
  draggedTabId: number
  group: TabGroup | null
  groupRect: Pick<HorizontalRect, 'left' | 'right'> | null
  groupTabSlots?: readonly HorizontalGroupTabSlot[]
  startTabRect: Pick<HorizontalRect, 'left' | 'right'>
  targetGroupId: string | null | undefined
}): number | null {
  if (!input.targetGroupId || !input.group || !input.groupRect) return null
  const existingTabCount = input.group.tabIds.filter((tabId) => tabId !== input.draggedTabId).length

  if (input.groupTabSlots && input.draggedBounds && input.direction) {
    const slots = input.groupTabSlots
      .filter((slot) => slot.tabId !== input.draggedTabId)
      .sort((left, right) => left.left - right.left)
    let targetIndex = input.direction === 'left' ? slots.length : 0

    for (let index = 0; index < slots.length; index++) {
      const slot = slots[index]
      const midpoint = slot.left + slot.width / 2
      if (input.direction === 'left' && input.draggedBounds.left < midpoint) {
        return index
      }
      if (input.direction === 'right' && input.draggedBounds.right > midpoint) {
        targetIndex = index + 1
      }
    }

    return targetIndex
  }

  if (input.startTabRect.right <= input.groupRect.left) {
    return 0
  }
  if (input.startTabRect.left >= input.groupRect.right) {
    return existingTabCount
  }

  return existingTabCount
}

export function projectHorizontalDraggedRect(
  startRect: Pick<HorizontalRect, 'height' | 'left' | 'right' | 'top'>,
  deltaX: number,
  deltaY: number,
): ProjectedHorizontalDragRect {
  return {
    centerY: startRect.top + deltaY + startRect.height / 2,
    left: startRect.left + deltaX,
    right: startRect.right + deltaX,
  }
}

export function isHorizontalSpanInVerticalBand(
  span: { centerY: number },
  rect: Pick<HorizontalRect, 'bottom' | 'top'>,
): boolean {
  return span.centerY >= rect.top && span.centerY <= rect.bottom
}

export function hasHorizontalDragEnteredGroupFromEdge(
  span: ProjectedHorizontalDragRect,
  groupRect: HorizontalRect,
  startRect: Pick<HorizontalRect, 'left' | 'right'>,
  policy: Pick<typeof HORIZONTAL_DRAG_POLICY, 'groupEntryPenetrationPx'> = HORIZONTAL_DRAG_POLICY,
  inset = 0,
): boolean {
  if (!isHorizontalSpanInVerticalBand(span, groupRect)) return false
  const insetX = Math.min(policy.groupEntryPenetrationPx + inset, groupRect.width / 2)
  if (startRect.left >= groupRect.right) {
    return span.left <= groupRect.right - insetX
  }
  if (startRect.right <= groupRect.left) {
    return span.right >= groupRect.left + insetX
  }
  return span.right >= groupRect.left + insetX && span.left <= groupRect.right - insetX
}

export function hasHorizontalDragExitedGroupFromEdge(
  span: ProjectedHorizontalDragRect,
  groupRect: HorizontalRect,
  deltaX: number,
  exitBufferPx: number,
): boolean {
  if (!isHorizontalSpanInVerticalBand(span, groupRect)) return true
  if (deltaX >= 0) {
    return span.right >= groupRect.right + exitBufferPx
  }
  return span.left <= groupRect.left - exitBufferPx
}

export function isHorizontalDragStillPastExitedGroupEdge(
  span: Pick<ProjectedHorizontalDragRect, 'left' | 'right'>,
  groupRect: Pick<HorizontalRect, 'left' | 'right'>,
  deltaX: number,
  exitBufferPx: number,
): boolean {
  if (deltaX >= 0) {
    return span.right >= groupRect.right + exitBufferPx
  }
  return span.left <= groupRect.left - exitBufferPx
}

export function resolveHorizontalGroupPreviewTarget(
  projectedRect: ProjectedHorizontalDragRect,
  options: {
    deltaX: number
    effectiveTargetGroupId: string | null
    groups: readonly TabGroup[]
    lastExitedGroupId: string | null
    policy?: typeof HORIZONTAL_DRAG_POLICY
    stableGroupRects: ReadonlyMap<string, HorizontalRect>
    startTabRect: HorizontalRect
  },
): string | null | undefined {
  const policy = options.policy ?? HORIZONTAL_DRAG_POLICY
  const currentRect = options.effectiveTargetGroupId
    ? options.stableGroupRects.get(options.effectiveTargetGroupId)
    : null
  if (
    currentRect &&
    hasHorizontalDragExitedGroupFromEdge(projectedRect, currentRect, options.deltaX, policy.groupEdgeBufferPx)
  ) {
    return null
  }

  for (const group of options.groups) {
    if (group.id === options.effectiveTargetGroupId) continue
    const rect = options.stableGroupRects.get(group.id)
    if (!rect) continue
    if (
      options.lastExitedGroupId === group.id &&
      isHorizontalDragStillPastExitedGroupEdge(projectedRect, rect, options.deltaX, policy.groupEdgeBufferPx)
    ) {
      continue
    }
    const reentryInset = options.lastExitedGroupId === group.id ? policy.groupEdgeBufferPx : 0
    if (
      hasHorizontalDragEnteredGroupFromEdge(projectedRect, rect, options.startTabRect, policy, reentryInset)
    ) {
      return group.id
    }
  }

  return undefined
}

export function resolveHorizontalReorderTargetIndex(input: {
  direction: HorizontalDragDirection
  draggedBounds: { left: number; right: number }
  draggedTabIds: readonly number[]
  slots: readonly HorizontalReorderSlot[]
  startIndex: number
}): number {
  const dragged = new Set(input.draggedTabIds)
  let targetIndex = Math.max(0, input.startIndex)
  let slotsBeforePointer = 0

  for (const slot of input.slots) {
    const slotTabIds = slot.tabIds.filter((tabId) => !dragged.has(tabId))
    if (slotTabIds.length === 0) continue

    const midpoint = slot.left + slot.width / 2
    if (input.direction === 'left' && input.draggedBounds.left < midpoint) {
      return slotsBeforePointer
    }
    if (input.direction === 'right' && input.draggedBounds.right > midpoint) {
      targetIndex = slotsBeforePointer + slotTabIds.length
    }

    slotsBeforePointer += slotTabIds.length
  }

  return targetIndex
}

export function resolvePreparedHorizontalReorderTargetIndex(input: {
  direction: HorizontalDragDirection
  draggedBounds: { left: number; right: number }
  draggedTabIds: readonly number[]
  geometry: PreparedHorizontalTabStripGeometry
  startIndex?: number
}): number {
  const startIndex = input.startIndex ?? (() => {
    for (const tabId of input.draggedTabIds) {
      const index = input.geometry.tabIdToOrderIndex.get(tabId)
      if (index !== undefined) return index
    }
    return 0
  })()

  return resolveHorizontalReorderTargetIndex({
    direction: input.direction,
    draggedBounds: input.draggedBounds,
    draggedTabIds: input.draggedTabIds,
    slots: input.geometry.slots,
    startIndex,
  })
}
