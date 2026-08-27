export const SIDEBAR_PINNED_EMPTY_DROP_ZONE_OUTSET_PX = 56
export const SIDEBAR_PINNED_EMPTY_DROP_ZONE_LIST_OVERLAP_PX = 18
export const SIDEBAR_PINNED_DROP_ZONE_HIT_SLOP_PX = 10
export const SIDEBAR_PINNED_DROP_ZONE_EXIT_SLOP_PX = 36
export const SIDEBAR_PINNED_GROUP_DROP_ZONE_EXIT_SLOP_PX = 12
export const SIDEBAR_PINNED_BOUNDARY_ENTER_SLOP_PX = 4
export const SIDEBAR_PINNED_BOUNDARY_EXIT_SLOP_PX = 18
export const SIDEBAR_PINNED_BOUNDARY_SINGLE_SOURCE_EXIT_SLOP_PX = 4
export const SIDEBAR_PINNED_BOUNDARY_NORMAL_TAB_EXIT_SLOP_PX = 8
export const SIDEBAR_PINNED_GROUP_SLOT_HYSTERESIS_PX = 6
export const SIDEBAR_PINNED_GROUP_DIVIDER_FADE_SHIFT_PX = 0.5
export const SIDEBAR_PINNED_TILE_GAP_PX = 6
export const SIDEBAR_PINNED_TILE_HEIGHT_PX = 40
export const SIDEBAR_PINNED_TILE_MIN_WIDTH_PX = 50
export const SIDEBAR_PINNED_SECTION_PADDING_TOP_PX = 8
export const SIDEBAR_PINNED_SECTION_PADDING_BOTTOM_PX = 8
export const SIDEBAR_PINNED_SECTION_FOLLOWING_LIST_PADDING_TOP_PX = 4
export const SIDEBAR_PINNED_SECTION_EMPTY_LIST_PADDING_TOP_PX = 8
export const SIDEBAR_PINNED_SECTION_NORMAL_LIST_GAP_PX = 8
export const SIDEBAR_NORMAL_TAB_ROW_STEP_PX = 38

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

export type SidebarPinnedPreviewMetrics = {
  paddingLeft: number
  paddingRight: number
  paddingTop: number
}

export function isSidebarPinnedGroupDropGeometryCacheValid(input: {
  hasCachedGroupDropZoneRect: boolean
  hasRenderedPinnedGroupRows: boolean
}): boolean {
  return input.hasCachedGroupDropZoneRect === input.hasRenderedPinnedGroupRows
}

export function resolveVisibleSidebarPinnedGroupDropZoneClientRect({
  pinnedGroupsRect,
  scrollViewportRect,
}: {
  pinnedGroupsRect: SidebarPinnedDropZoneRect | null
  scrollViewportRect: SidebarPinnedDropZoneRect | null
}): SidebarPinnedDropZoneRect | null {
  if (!pinnedGroupsRect) return null
  if (!scrollViewportRect) return pinnedGroupsRect

  const left = Math.max(pinnedGroupsRect.left, scrollViewportRect.left)
  const right = Math.max(
    left,
    Math.min(pinnedGroupsRect.right, scrollViewportRect.right),
  )
  const top = Math.max(pinnedGroupsRect.top, scrollViewportRect.top)
  const bottom = Math.max(
    top,
    Math.min(pinnedGroupsRect.bottom, scrollViewportRect.bottom),
  )

  return { bottom, left, right, top }
}

export type SidebarPinnedTargetClientRect = {
  height: number
  left: number
  top: number
  width: number
}

export type PreparedSidebarPinnedTarget = {
  index: number
  rect: SidebarPinnedTargetClientRect
}

export type PreparedSidebarPinnedTargetTable = {
  columns: number
  innerLeft: number
  innerTop: number
  nextPinnedCount: number
  rowCount: number
  sourcePinned: boolean
  targets: readonly PreparedSidebarPinnedTarget[]
  tileWidth: number
  zoneRect: SidebarPinnedDropZoneRect
}

export type SidebarPinnedGroupLike = {
  id: string
  pinned?: boolean
  tabIds: readonly number[]
}

export function resolveSidebarPinnedSectionAnchorMarginPx(rowCount: number): number {
  const clampedRowCount = Math.max(1, Math.floor(rowCount))
  const pinnedGridHeight =
    SIDEBAR_PINNED_TILE_HEIGHT_PX * clampedRowCount +
    SIDEBAR_PINNED_TILE_GAP_PX * Math.max(0, clampedRowCount - 1)
  const desiredNormalListTop =
    SIDEBAR_PINNED_SECTION_PADDING_TOP_PX +
    pinnedGridHeight +
    SIDEBAR_PINNED_SECTION_NORMAL_LIST_GAP_PX
  const pinnedSectionOuterHeight =
    SIDEBAR_PINNED_SECTION_PADDING_TOP_PX +
    pinnedGridHeight +
    SIDEBAR_PINNED_SECTION_PADDING_BOTTOM_PX
  return desiredNormalListTop -
    pinnedSectionOuterHeight -
    SIDEBAR_PINNED_SECTION_FOLLOWING_LIST_PADDING_TOP_PX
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

export function shouldUseSidebarPinnedDropZoneRelease(input: {
  pendingGroupDrop: { tabId: number; targetGroupId: string | null } | null
  releasedInPinnedDropZone: boolean
  tabGroups: readonly SidebarPinnedGroupLike[]
  tabId: number
}): boolean {
  if (!input.releasedInPinnedDropZone) return false
  if (input.pendingGroupDrop?.tabId !== input.tabId) return true
  if (!input.pendingGroupDrop.targetGroupId) return false
  return input.tabGroups.some((group) =>
    group.id === input.pendingGroupDrop?.targetGroupId && group.pinned === true
  )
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

function resolveSidebarEmptyPinnedDropVerticalBounds({
  nextContentTop,
  pinnedGroupsRect,
  sectionRect,
}: {
  nextContentTop: number
  pinnedGroupsRect: SidebarPinnedDropZoneRect | null
  sectionRect: SidebarPinnedDropZoneRect | null
}): Pick<SidebarPinnedDropZoneRect, 'bottom' | 'top'> {
  const rawTop = nextContentTop - SIDEBAR_PINNED_EMPTY_DROP_ZONE_OUTSET_PX
  const rawBottom = pinnedGroupsRect
    ? nextContentTop
    : nextContentTop + SIDEBAR_PINNED_EMPTY_DROP_ZONE_LIST_OVERLAP_PX
  // The next-content anchor lives inside the scrolling surface while the
  // pinned section does not. Once that content scrolls behind the pinned
  // section, translate the whole empty drop band down to the fixed section
  // edge so its hit target and preview rect stay in viewport coordinates.
  const clampedOffsetY = sectionRect
    ? Math.max(0, sectionRect.bottom - rawBottom)
    : 0

  return {
    bottom: rawBottom + clampedOffsetY,
    top: rawTop + clampedOffsetY,
  }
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
  const emptyDropBounds = resolveSidebarEmptyPinnedDropVerticalBounds({
    nextContentTop,
    pinnedGroupsRect,
    sectionRect,
  })
  const top = hasVisiblePinnedDropTiles
    ? sectionRect?.top ?? anchorRect.top
    : Math.min(
        sectionRect?.top ?? anchorRect.top,
        emptyDropBounds.top,
      )
  const bottom = Math.max(
    sectionRect?.bottom ?? top,
    hasVisiblePinnedDropTiles
      ? sectionRect?.bottom ?? top
      : emptyDropBounds.bottom,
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
  pinnedTabSlotEntriesLength = 1,
  sectionRect,
  shouldCollapseSinglePinnedDragOut = false,
}: {
  listRect: SidebarPinnedDropZoneRect | null
  pinnedGroupsRect: SidebarPinnedDropZoneRect | null
  pinnedTabSlotEntriesLength?: number
  sectionRect: SidebarPinnedDropZoneRect | null
  shouldCollapseSinglePinnedDragOut?: boolean
}): SidebarPinnedBoundary | null {
  const anchorRect = listRect ?? pinnedGroupsRect ?? sectionRect
  if (!anchorRect) return null
  const nextContentTop = pinnedGroupsRect?.top ?? listRect?.top ?? sectionRect?.bottom ?? anchorRect.top
  const hasVisiblePinnedDropTiles =
    pinnedTabSlotEntriesLength > 0 && !shouldCollapseSinglePinnedDragOut
  const emptyDropBounds = resolveSidebarEmptyPinnedDropVerticalBounds({
    nextContentTop,
    pinnedGroupsRect,
    sectionRect,
  })
  const stickySectionBottom = hasVisiblePinnedDropTiles
    ? (sectionRect ? Math.max(sectionRect.bottom, nextContentTop) : nextContentTop)
    : emptyDropBounds.bottom

  return {
    left: anchorRect.left,
    right: anchorRect.right,
    y: stickySectionBottom,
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
  if (!rect || rect.bottom <= rect.top || rect.right <= rect.left) return false
  return (
    point.clientX >= rect.left &&
    point.clientX <= rect.right &&
    point.clientY >= rect.top - slopPx &&
    point.clientY <= rect.bottom + slopPx
  )
}

export function resolveSidebarPinnedGroupInteractionDropZoneRect(input: {
  frozenRect: SidebarPinnedDropZoneRect | null
  liveRect: SidebarPinnedDropZoneRect | null
  pendingTargetGroupId: string | null
  sourcePinnedGroup: boolean
}): SidebarPinnedDropZoneRect | null {
  // A pinned-group source can remove one row from the section while it is
  // projected outside. The gesture-frozen rect is correct while membership is
  // inside a group, but after exit its bottom remains one row too low and makes
  // reverse-direction re-entry trigger below the visible section boundary.
  if (
    input.sourcePinnedGroup &&
    input.pendingTargetGroupId === null &&
    input.liveRect
  ) {
    return input.liveRect
  }
  return input.frozenRect ?? input.liveRect
}

export function shouldPrioritizePinnedGroupReorderInPinnedArea(input: {
  groupDropZoneRect: DOMRect | null
  groupPinned: boolean
  pointer: { clientX: number; clientY: number }
  slopPx?: number
}): boolean {
  if (!input.groupPinned || !input.groupDropZoneRect) return false
  const slopPx = input.slopPx ?? 0
  return (
    input.pointer.clientX >= input.groupDropZoneRect.left &&
    input.pointer.clientX <= input.groupDropZoneRect.right &&
    input.pointer.clientY >= input.groupDropZoneRect.top - slopPx &&
    input.pointer.clientY <= input.groupDropZoneRect.bottom + slopPx
  )
}

export function resolveSidebarPinnedGroupReorderTargetIndex(input: {
  direction: 'down' | 'up'
  draggedBounds: { bottom: number; top: number }
  draggedGroupId: string
  readGroupClientRect: (groupId: string) => Pick<DOMRect, 'height' | 'top'> | null
  tabGroups: readonly { id: string; pinned?: boolean }[]
}): number | null {
  const pinnedGroups = input.tabGroups.filter((group) => group.pinned)
  const sourceIndex = pinnedGroups.findIndex((group) => group.id === input.draggedGroupId)
  const pinnedGroupsWithoutDragged = pinnedGroups.filter((group) => group.id !== input.draggedGroupId)
  let targetIndex = input.direction === 'up' ? pinnedGroupsWithoutDragged.length : 0

  for (let index = 0; index < pinnedGroupsWithoutDragged.length; index += 1) {
    const group = pinnedGroupsWithoutDragged[index]
    if (!group) continue
    const rect = input.readGroupClientRect(group.id)
    if (!rect) continue
    const midpoint = rect.top + rect.height / 2
    if (input.direction === 'up' && input.draggedBounds.top < midpoint) {
      targetIndex = index
      break
    }
    if (input.direction === 'down' && input.draggedBounds.bottom > midpoint) {
      targetIndex = index + 1
    }
  }

  return sourceIndex >= 0 && targetIndex === sourceIndex ? null : targetIndex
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

function clampPinnedTargetIndex(value: number, max: number): number {
  return Math.max(0, Math.min(max, value))
}

export function prepareSidebarPinnedTargetTable({
  metrics,
  pinnedTabSlotEntriesLength,
  sourcePinned,
  zoneRect,
}: {
  metrics: SidebarPinnedPreviewMetrics
  pinnedTabSlotEntriesLength: number
  sourcePinned: boolean
  zoneRect: SidebarPinnedDropZoneRect | null
}): PreparedSidebarPinnedTargetTable | null {
  if (!zoneRect) return null

  const innerLeft = zoneRect.left + metrics.paddingLeft
  const innerTop = zoneRect.top + metrics.paddingTop
  const innerWidth = Math.max(
    SIDEBAR_PINNED_TILE_MIN_WIDTH_PX,
    zoneRect.right - zoneRect.left - metrics.paddingLeft - metrics.paddingRight,
  )
  const nextPinnedCount = Math.max(
    1,
    pinnedTabSlotEntriesLength + (sourcePinned ? 0 : 1),
  )
  const maxColumns = Math.max(
    1,
    Math.floor((innerWidth + SIDEBAR_PINNED_TILE_GAP_PX) / (
      SIDEBAR_PINNED_TILE_MIN_WIDTH_PX + SIDEBAR_PINNED_TILE_GAP_PX
    )),
  )
  const columns = Math.max(1, Math.min(nextPinnedCount, maxColumns))
  const tileWidth = Math.max(
    SIDEBAR_PINNED_TILE_MIN_WIDTH_PX,
    Math.round((innerWidth - SIDEBAR_PINNED_TILE_GAP_PX * (columns - 1)) / columns),
  )
  const rowCount = Math.max(1, Math.ceil(nextPinnedCount / columns))
  const targets: PreparedSidebarPinnedTarget[] = []
  for (let index = 0; index < nextPinnedCount; index += 1) {
    const column = index % columns
    const row = Math.floor(index / columns)
    targets.push({
      index,
      rect: {
        height: SIDEBAR_PINNED_TILE_HEIGHT_PX,
        left: innerLeft + column * (tileWidth + SIDEBAR_PINNED_TILE_GAP_PX),
        top: innerTop + row * (SIDEBAR_PINNED_TILE_HEIGHT_PX + SIDEBAR_PINNED_TILE_GAP_PX),
        width: tileWidth,
      },
    })
  }

  return {
    columns,
    innerLeft,
    innerTop,
    nextPinnedCount,
    rowCount,
    sourcePinned,
    targets,
    tileWidth,
    zoneRect: {
      bottom: zoneRect.bottom,
      left: zoneRect.left,
      right: zoneRect.right,
      top: zoneRect.top,
    },
  }
}

export function resolvePreparedSidebarPinnedTarget(
  table: PreparedSidebarPinnedTargetTable | null,
  pointer: { clientX: number; clientY: number },
): PreparedSidebarPinnedTarget | null {
  if (!table || table.targets.length === 0) return null
  const column = clampPinnedTargetIndex(
    Math.floor((pointer.clientX - table.innerLeft) / (table.tileWidth + SIDEBAR_PINNED_TILE_GAP_PX)),
    table.columns - 1,
  )
  const row = clampPinnedTargetIndex(
    Math.floor((pointer.clientY - table.innerTop) / (SIDEBAR_PINNED_TILE_HEIGHT_PX + SIDEBAR_PINNED_TILE_GAP_PX)),
    table.rowCount - 1,
  )
  const index = clampPinnedTargetIndex(
    row * table.columns + column,
    table.nextPinnedCount - 1,
  )
  return table.targets[index] ?? table.targets[table.targets.length - 1] ?? null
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

export function shouldPreferSidebarPinnedGroupBottomDropTarget(input: {
  direction: 'down' | 'up'
  pendingTargetGroupId: string | null
  sourcePinned: boolean
  sourcePinnedGroup: boolean
}): boolean {
  return input.direction === 'up' &&
    input.pendingTargetGroupId === null &&
    !input.sourcePinned &&
    !input.sourcePinnedGroup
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
  direction,
  dropTarget,
  isPinnedGroupId,
  pendingMembership,
  pointerClientY,
  preservePendingTarget,
  readGroupedDropSlotClientRect,
  slotHysteresisPx = SIDEBAR_PINNED_GROUP_SLOT_HYSTERESIS_PX,
}: {
  direction?: 'down' | 'up'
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
  if (!samePinnedGroupTarget) {
    if (preservePendingTarget) {
      return pendingPinnedGroupDropTarget(pendingMembership)
    }
    const nextGroupId = dropTarget.targetGroup?.groupId ?? null
    if (direction && nextGroupId && isPinnedGroupId(nextGroupId)) {
      const previousGroupRect = readGroupedDropSlotClientRect(
        pendingMembership.targetGroupId,
        0,
      )
      const nextGroupRect = readGroupedDropSlotClientRect(nextGroupId, 0)
      if (
        previousGroupRect &&
        nextGroupRect &&
        (
          (direction === 'up' && nextGroupRect.y > previousGroupRect.y) ||
          (direction === 'down' && nextGroupRect.y < previousGroupRect.y)
        )
      ) {
        return pendingPinnedGroupDropTarget(pendingMembership)
      }
    }
    return dropTarget
  }

  if (nextIndex === previousIndex) {
    return preservePendingTarget
      ? pendingPinnedGroupDropTarget(pendingMembership)
      : dropTarget
  }

  const boundaryTabIndex = nextIndex > previousIndex ? nextIndex - 1 : nextIndex
  const boundaryRect = readGroupedDropSlotClientRect(
    pendingMembership.targetGroupId,
    boundaryTabIndex,
  )
  if (!boundaryRect) {
    return preservePendingTarget
      ? pendingPinnedGroupDropTarget(pendingMembership)
      : dropTarget
  }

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
