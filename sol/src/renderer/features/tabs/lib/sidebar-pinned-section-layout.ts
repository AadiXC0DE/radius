export const SIDEBAR_PINNED_EMPTY_DROP_ZONE_OUTSET_PX = 56
export const SIDEBAR_PINNED_EMPTY_DROP_ZONE_LIST_OVERLAP_PX = 18
export const SIDEBAR_PINNED_DROP_ZONE_HIT_SLOP_PX = 10
export const SIDEBAR_PINNED_DROP_ZONE_EXIT_SLOP_PX = 36
export const SIDEBAR_PINNED_GROUP_DROP_ZONE_EXIT_SLOP_PX = 12
export const SIDEBAR_PINNED_BOUNDARY_ENTER_SLOP_PX = 4
export const SIDEBAR_PINNED_BOUNDARY_EXIT_SLOP_PX = 18
export const SIDEBAR_PINNED_BOUNDARY_NORMAL_TAB_EXIT_SLOP_PX = 8
export const SIDEBAR_PINNED_GROUP_SLOT_HYSTERESIS_PX = 6
export const SIDEBAR_PINNED_GROUP_DIVIDER_FADE_SHIFT_PX = 0.5

const SIDEBAR_PINNED_GROUPED_ROW_HEIGHT_PX = 34
const SIDEBAR_PINNED_GROUP_SECTION_BOTTOM_CHROME_PX =
  8 + // pinned-groups section bottom padding
  4 + // row gap before the group spacer
  4 // group spacer row

export type SidebarPinnedDropZoneRect = {
  bottom: number
  left: number
  right: number
  top: number
}

export type SidebarPinnedGroupLike = {
  id: string
  pinned?: boolean
  tabIds: readonly number[]
}

export type SidebarPinnedGroupReleaseStage = 'lifting' | 'pressed' | 'reordering'

function isPinnedGroupReleaseDrop<T extends { tabId: number; targetGroupId: string | null }>(
  pendingGroupDrop: T | null,
  tabGroups: readonly SidebarPinnedGroupLike[],
  tabId: number,
): pendingGroupDrop is T {
  if (!pendingGroupDrop || pendingGroupDrop.tabId !== tabId) return false
  if (!pendingGroupDrop.targetGroupId) return false
  return tabGroups.some((group) => group.id === pendingGroupDrop.targetGroupId && group.pinned)
}

export function resolveSidebarPinnedGroupReleasePendingDrop<
  T extends { tabId: number; targetGroupId: string | null },
>(input: {
  fallbackPendingGroupDrop?: T | null
  pendingGroupDrop: T | null
  tabGroups: readonly SidebarPinnedGroupLike[]
  tabId: number
}): T | null {
  if (input.pendingGroupDrop?.tabId === input.tabId) {
    return isPinnedGroupReleaseDrop(input.pendingGroupDrop, input.tabGroups, input.tabId)
      ? input.pendingGroupDrop
      : null
  }

  const fallbackPendingGroupDrop = input.fallbackPendingGroupDrop ?? null
  return isPinnedGroupReleaseDrop(fallbackPendingGroupDrop, input.tabGroups, input.tabId)
    ? fallbackPendingGroupDrop
    : null
}

export function shouldCommitSidebarPinnedGroupDropOnRelease(input: {
  fallbackPendingGroupDrop?: { tabId: number; targetGroupId: string | null } | null
  pendingGroupDrop: { tabId: number; targetGroupId: string | null } | null
  stageAtRelease: SidebarPinnedGroupReleaseStage
  tabGroups: readonly SidebarPinnedGroupLike[]
  tabId: number
}): boolean {
  if (input.stageAtRelease === 'pressed') return false
  return resolveSidebarPinnedGroupReleasePendingDrop({
    fallbackPendingGroupDrop: input.fallbackPendingGroupDrop,
    pendingGroupDrop: input.pendingGroupDrop,
    tabGroups: input.tabGroups,
    tabId: input.tabId,
  }) !== null
}

export type SidebarPinnedGroupDropTarget = {
  orderIndex: number
  targetGroup: { groupId: string; tabIndex?: number } | null
}

export type SidebarPinnedGroupPendingDrop = {
  targetGroupId: string | null
  targetGroupTabIndex: number | null
  targetOrderIndex: number
}

export type SidebarPinnedGroupSlotClientRect = {
  height: number
  y: number
}

export type SidebarPinnedBoundary = {
  left: number
  right: number
  y: number
}

type SidebarPinnedDropZoneInput = {
  listRect: SidebarPinnedDropZoneRect | null
  pinnedGroupsRect: SidebarPinnedDropZoneRect | null
  pinnedTabSlotEntriesLength: number
  sectionRect: SidebarPinnedDropZoneRect | null
  shouldCollapseSinglePinnedDragOut: boolean
}

export function resolveSidebarPinnedDropZoneClientRect({
  listRect,
  pinnedGroupsRect,
  pinnedTabSlotEntriesLength,
  sectionRect,
  shouldCollapseSinglePinnedDragOut,
}: SidebarPinnedDropZoneInput): SidebarPinnedDropZoneRect | null {
  const anchorRect = sectionRect ?? listRect
  if (!anchorRect) return null

  const hasVisiblePinnedDropTiles =
    pinnedTabSlotEntriesLength > 0 && !shouldCollapseSinglePinnedDragOut
  const left = anchorRect.left
  const right = anchorRect.right
  const nextContentTop = pinnedGroupsRect?.top ?? listRect?.top ?? anchorRect.top
  const top = hasVisiblePinnedDropTiles
    ? sectionRect?.top ?? anchorRect.top
    : Math.min(
        sectionRect?.top ?? anchorRect.top,
        nextContentTop - SIDEBAR_PINNED_EMPTY_DROP_ZONE_OUTSET_PX,
      )
  const bottom = Math.max(
    sectionRect?.bottom ?? top,
    hasVisiblePinnedDropTiles
      ? sectionRect?.bottom ?? top
      : pinnedGroupsRect
        ? nextContentTop
        : nextContentTop + SIDEBAR_PINNED_EMPTY_DROP_ZONE_LIST_OVERLAP_PX,
  )

  return {
    bottom,
    left,
    right,
    top,
  }
}

export function resolveSidebarPinnedBoundaryClientRect({
  listRect,
  pinnedGroupsRect,
  sectionRect,
}: {
  listRect: SidebarPinnedDropZoneRect | null
  pinnedGroupsRect: SidebarPinnedDropZoneRect | null
  sectionRect: SidebarPinnedDropZoneRect | null
}): SidebarPinnedBoundary | null {
  const anchorRect = listRect ?? pinnedGroupsRect ?? sectionRect
  if (!anchorRect) return null

  return {
    left: anchorRect.left,
    right: anchorRect.right,
    y: pinnedGroupsRect?.top ?? listRect?.top ?? sectionRect?.bottom ?? anchorRect.top,
  }
}

export function isSidebarPinnedBoundaryActive(
  input: {
    clientX: number
    leadingEdgeY: number
    pointerY: number
    sourcePinned: boolean
  },
  boundary: SidebarPinnedBoundary | null,
  slopPx = SIDEBAR_PINNED_BOUNDARY_ENTER_SLOP_PX,
): boolean {
  if (!boundary) return false
  if (input.clientX < boundary.left || input.clientX > boundary.right) return false

  const crossingY = input.sourcePinned ? input.pointerY : input.leadingEdgeY
  return crossingY <= boundary.y + slopPx
}

export function isClientPointInsideSidebarPinnedDropZone(
  point: { clientX: number; clientY: number },
  rect: SidebarPinnedDropZoneRect | null,
  slopPx = SIDEBAR_PINNED_DROP_ZONE_HIT_SLOP_PX,
): boolean {
  if (!rect) return false
  return (
    point.clientX >= rect.left &&
    point.clientX <= rect.right &&
    point.clientY >= rect.top - slopPx &&
    point.clientY <= rect.bottom + slopPx
  )
}

export function resolveSidebarPinnedGroupSourceExitBoundaryClientY(
  rect: Pick<SidebarPinnedDropZoneRect, 'bottom' | 'top'> | null,
): number | null {
  if (!rect) return null
  return Math.max(
    rect.top,
    rect.bottom - SIDEBAR_PINNED_GROUP_SECTION_BOTTOM_CHROME_PX,
  )
}

export function isSidebarPinnedGroupSourceExitActive(
  input: {
    clientX: number
    direction: 'down' | 'up'
    pointerY: number
    sourcePinnedGroup: boolean
  },
  rect: SidebarPinnedDropZoneRect | null,
): boolean {
  if (!input.sourcePinnedGroup || !rect) return false
  if (input.clientX < rect.left || input.clientX > rect.right) return false

  if (input.direction === 'up') {
    return input.pointerY <= rect.top
  }

  const bottomExitBoundary = resolveSidebarPinnedGroupSourceExitBoundaryClientY(rect)
  return bottomExitBoundary !== null && input.pointerY >= bottomExitBoundary
}

export function isSidebarPinnedDropLeadingEdgeActive(
  input: {
    clientX: number
    direction: 'down' | 'up'
    leadingEdgeY: number
  },
  rect: SidebarPinnedDropZoneRect | null,
  slopPx = SIDEBAR_PINNED_DROP_ZONE_HIT_SLOP_PX,
): boolean {
  if (!rect || input.direction !== 'up') return false
  return (
    input.clientX >= rect.left &&
    input.clientX <= rect.right &&
    input.leadingEdgeY <= rect.bottom + slopPx
  )
}

export function getSidebarPinnedGroupFrameOrderIndex(
  tabGroups: readonly SidebarPinnedGroupLike[],
  targetGroupId: string,
  targetGroupTabIndex: number,
): number {
  let orderIndex = 0
  for (const group of tabGroups) {
    if (!group.pinned) continue
    if (group.id === targetGroupId) {
      return orderIndex + Math.max(
        0,
        Math.min(group.tabIds.length, Math.floor(targetGroupTabIndex)),
      )
    }
    orderIndex += group.tabIds.length
  }
  return orderIndex
}

export function resolveSidebarPinnedGroupBottomDropTarget({
  dropTarget,
  pinnedGroupDropZoneRect,
  preferBottomDropTarget = false,
  pointerClientY,
  tabGroups,
}: {
  dropTarget: SidebarPinnedGroupDropTarget
  pinnedGroupDropZoneRect: Pick<SidebarPinnedDropZoneRect, 'bottom' | 'top'> | null
  preferBottomDropTarget?: boolean
  pointerClientY: number
  tabGroups: readonly SidebarPinnedGroupLike[]
}): SidebarPinnedGroupDropTarget {
  if (!pinnedGroupDropZoneRect) return dropTarget

  const explicitTargetGroup = dropTarget.targetGroup
    ? tabGroups.find((group) => group.id === dropTarget.targetGroup?.groupId) ?? null
    : null
  const explicitTargetTabIndex = dropTarget.targetGroup?.tabIndex
  if (
    explicitTargetGroup?.pinned &&
    explicitTargetTabIndex !== undefined &&
    explicitTargetTabIndex < explicitTargetGroup.tabIds.length &&
    !preferBottomDropTarget
  ) {
    return dropTarget
  }

  let lastPinnedGroup: SidebarPinnedGroupLike | null = null
  for (let index = tabGroups.length - 1; index >= 0; index -= 1) {
    const group = tabGroups[index]
    if (group?.pinned && group.tabIds.length > 0) {
      lastPinnedGroup = group
      break
    }
  }
  const bottomTabActivationY = Math.max(
    pinnedGroupDropZoneRect.top,
    pinnedGroupDropZoneRect.bottom -
      SIDEBAR_PINNED_GROUP_SECTION_BOTTOM_CHROME_PX -
      SIDEBAR_PINNED_GROUPED_ROW_HEIGHT_PX / 2,
  )
  if (pointerClientY < bottomTabActivationY) return dropTarget

  const targetGroupId = dropTarget.targetGroup?.groupId ?? lastPinnedGroup?.id ?? null
  const targetGroup = tabGroups.find((group) => group.id === targetGroupId) ?? null
  if (!targetGroup?.pinned || targetGroup.tabIds.length === 0) return dropTarget

  const targetGroupTabIndex = targetGroup.tabIds.length
  return {
    orderIndex: getSidebarPinnedGroupFrameOrderIndex(
      tabGroups,
      targetGroup.id,
      targetGroupTabIndex,
    ),
    targetGroup: {
      groupId: targetGroup.id,
      tabIndex: targetGroupTabIndex,
    },
  }
}

function pendingPinnedGroupDropTarget(
  pending: SidebarPinnedGroupPendingDrop,
): SidebarPinnedGroupDropTarget {
  return {
    orderIndex: pending.targetOrderIndex,
    targetGroup: pending.targetGroupId
      ? {
          groupId: pending.targetGroupId,
          tabIndex: pending.targetGroupTabIndex ?? 0,
        }
      : null,
  }
}

export function stabilizeSidebarPinnedGroupDropTarget({
  dropTarget,
  isPinnedGroupId,
  pendingMembership,
  pointerClientY,
  preservePendingTarget,
  readGroupedDropSlotClientRect,
  slotHysteresisPx = SIDEBAR_PINNED_GROUP_SLOT_HYSTERESIS_PX,
}: {
  dropTarget: SidebarPinnedGroupDropTarget
  isPinnedGroupId: (groupId: string) => boolean
  pendingMembership: SidebarPinnedGroupPendingDrop | null
  pointerClientY: number
  preservePendingTarget: boolean
  readGroupedDropSlotClientRect: (groupId: string, tabIndex: number) => SidebarPinnedGroupSlotClientRect | null
  slotHysteresisPx?: number
}): SidebarPinnedGroupDropTarget {
  if (!pendingMembership?.targetGroupId) return dropTarget
  if (!isPinnedGroupId(pendingMembership.targetGroupId)) return dropTarget
  const previousIndex = pendingMembership.targetGroupTabIndex ?? 0
  const nextIndex = dropTarget.targetGroup?.tabIndex ?? 0
  const samePinnedGroupTarget =
    dropTarget.targetGroup?.groupId === pendingMembership.targetGroupId
  if (preservePendingTarget) {
    if (!samePinnedGroupTarget) {
      return pendingPinnedGroupDropTarget(pendingMembership)
    }
    if (nextIndex === previousIndex) {
      return pendingPinnedGroupDropTarget(pendingMembership)
    }
    if (Math.abs(nextIndex - previousIndex) !== 1) {
      return dropTarget
    }
  } else if (!samePinnedGroupTarget) {
    return dropTarget
  }

  if (nextIndex === previousIndex || Math.abs(nextIndex - previousIndex) !== 1) {
    return dropTarget
  }

  const boundaryTabIndex = nextIndex > previousIndex ? nextIndex - 1 : nextIndex
  const boundaryRect = readGroupedDropSlotClientRect(
    pendingMembership.targetGroupId,
    boundaryTabIndex,
  )
  if (!boundaryRect) return dropTarget

  const boundaryMidpoint = boundaryRect.y + boundaryRect.height / 2
  const hasClearedBoundary = nextIndex > previousIndex
    ? pointerClientY >= boundaryMidpoint + slotHysteresisPx
    : pointerClientY <= boundaryMidpoint - slotHysteresisPx

  return hasClearedBoundary
    ? dropTarget
    : pendingPinnedGroupDropTarget(pendingMembership)
}

export function shouldFadeSidebarPinnedGroupDivider({
  nextBottom,
  previousBottom,
  thresholdPx = SIDEBAR_PINNED_GROUP_DIVIDER_FADE_SHIFT_PX,
}: {
  nextBottom: number
  previousBottom: number | null
  thresholdPx?: number
}): boolean {
  return previousBottom !== null && Math.abs(nextBottom - previousBottom) > thresholdPx
}
