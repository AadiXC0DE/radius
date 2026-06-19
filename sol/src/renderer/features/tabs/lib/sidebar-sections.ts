export type SidebarSectionId =
  | 'pinned-tabs'
  | 'pinned-tab-groups'
  | 'normal-tabs'

export type SidebarSectionBoundaryId = 'pinned-tab-groups:normal-tabs'

export type SidebarSectionBoundaryState =
  | 'hidden'
  | 'idle'
  | 'pending-drop'
  | 'preview'

export type SidebarSectionModel = {
  empty: boolean
  height: number
  id: SidebarSectionId
  mounted: boolean
  rowCount: number
}

export type SidebarSectionBoundaryModel = {
  from: SidebarSectionId
  id: SidebarSectionBoundaryId
  motionKey: string
  pendingDropActive: boolean
  previewActive: boolean
  state: SidebarSectionBoundaryState
  top: number
  to: SidebarSectionId
  visible: boolean
}

export type SidebarSectionsModel = {
  normalTabs: SidebarSectionModel
  pinnedGroupBoundary: SidebarSectionBoundaryModel
  pinnedTabGroups: SidebarSectionModel
}

function resolvePinnedGroupBoundaryState(input: {
  groupDragPreviewActive: boolean
  pendingDropActive: boolean
  pinnedGroupRowsLength: number
}): SidebarSectionBoundaryState {
  if (input.pendingDropActive) return 'pending-drop'
  if (input.groupDragPreviewActive) return 'preview'
  if (input.pinnedGroupRowsLength > 0) return 'idle'
  return 'hidden'
}

export const SIDEBAR_PINNED_GROUP_SECTION_MARGIN_TOP_PX = 8

export function resolveSidebarPinnedGroupBoundaryTop(input: {
  pinnedGroupHeight: number
  pinnedGroupRowsLength: number
}): number {
  if (input.pinnedGroupRowsLength === 0) return 0
  return SIDEBAR_PINNED_GROUP_SECTION_MARGIN_TOP_PX + input.pinnedGroupHeight
}

export type SidebarSectionBoundaryCrossingInput = {
  active: boolean
  direction: 'down' | 'up'
  draggedBounds: { bottom: number; top: number }
}

/**
 * Enter the pinned-tab-groups section when the dragged group's *top* edge
 * crosses above the boundary while moving up — the moment the group starts
 * overlapping the section. The supplied boundary must exclude the dragged
 * group itself (it is stable while the preview toggles), so the enter
 * decision can never oscillate with the DOM mutations it causes.
 */
export function shouldEnterSidebarPinnedGroupSectionByDirectionalEdge(
  input: SidebarSectionBoundaryCrossingInput,
  baseBoundaryClientY: number | null,
): boolean {
  if (input.active) return false
  if (baseBoundaryClientY === null) return false
  if (input.direction !== 'up') return false
  return input.draggedBounds.top <= baseBoundaryClientY
}

/**
 * Exit the pinned-tab-groups section preview only when the dragged group's
 * bottom edge crosses back below the *current* boundary (where the divider
 * visually sits, including the preview row). Because the divider moved away
 * from the crossing edge on enter, this yields reorder-style hysteresis.
 */
export function shouldExitSidebarPinnedGroupSectionByDirectionalEdge(
  input: SidebarSectionBoundaryCrossingInput,
  currentBoundaryClientY: number | null,
): boolean {
  if (!input.active) return false
  if (currentBoundaryClientY === null) return false
  if (input.direction !== 'down') return false
  return input.draggedBounds.bottom >= currentBoundaryClientY
}

export function buildSidebarSectionsModel(input: {
  groupDragPreviewActive: boolean
  normalRowsLength: number
  pendingDropTargetsPinnedGroup: boolean
  pinnedGroupHeight: number
  pinnedGroupRowsLength: number
  pinnedGroupSectionMounted: boolean
}): SidebarSectionsModel {
  const boundaryState = resolvePinnedGroupBoundaryState({
    groupDragPreviewActive: input.groupDragPreviewActive,
    pendingDropActive: input.pendingDropTargetsPinnedGroup,
    pinnedGroupRowsLength: input.pinnedGroupRowsLength,
  })

  return {
    normalTabs: {
      empty: input.normalRowsLength === 0,
      height: 0,
      id: 'normal-tabs',
      mounted: true,
      rowCount: input.normalRowsLength,
    },
    pinnedGroupBoundary: {
      from: 'pinned-tab-groups',
      id: 'pinned-tab-groups:normal-tabs',
      motionKey: 'section-boundary:pinned-tab-groups:normal-tabs',
      pendingDropActive: boundaryState === 'pending-drop',
      previewActive: boundaryState === 'preview',
      state: boundaryState,
      top: resolveSidebarPinnedGroupBoundaryTop({
        pinnedGroupHeight: input.pinnedGroupHeight,
        pinnedGroupRowsLength: input.pinnedGroupRowsLength,
      }),
      to: 'normal-tabs',
      visible: boundaryState !== 'hidden',
    },
    pinnedTabGroups: {
      empty: input.pinnedGroupRowsLength === 0,
      height: input.pinnedGroupHeight,
      id: 'pinned-tab-groups',
      mounted: input.pinnedGroupSectionMounted,
      rowCount: input.pinnedGroupRowsLength,
    },
  }
}
