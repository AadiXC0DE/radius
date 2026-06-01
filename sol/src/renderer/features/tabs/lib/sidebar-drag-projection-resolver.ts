import type { TabGroup } from '../groups/tab-groups.ts'
import {
  resolveSidebarSourceGroupPlaceholderSide,
  type SidebarDragDirection,
  type SidebarDragMemory,
  type SidebarDragPolicy,
  type SidebarDropTarget,
  type SidebarGroupBoundary,
  type SidebarTabPreviewShape,
} from './sidebar-drag-model.ts'
import {
  resolveSidebarDragPlacementDecision,
  type SidebarDragPlacementDecision,
} from './sidebar-drag-placement-reducer.ts'
import {
  createSidebarPlacementProjection,
  sidebarDragProjectionKey,
  type SidebarDragProjection,
} from './sidebar-drag-projection.ts'
import {
  sidebarDragPlacementFromDropTarget,
  sidebarDragPlacementPreviewShape,
  sidebarDragPlacementSlotBandFromRegion,
  sidebarDragPlacementToPendingGroupDrop,
  type PreparedSidebarDragPlacementSlot,
  type SidebarDragPlacement,
  type SidebarDragPlacementSlotRegion,
} from './sidebar-drag-placement.ts'
import type { PreparedSidebarDragRuntime } from './sidebar-drag-runtime.ts'
import type { SidebarSourceGroupPlaceholderSide } from './sidebar-layout-model.ts'
import {
  resolveSidebarPendingDropRequiresStructuralProjection,
  type SidebarPendingGroupDropProjection,
} from './sidebar-pending-group-drop.ts'

export type SidebarGroupEdgeBand =
  | 'after-group'
  | 'before-group'
  | 'exit-bottom'
  | 'exit-top'
  | 'group-title'
  | 'inside-group-index'
  | 'outside'

export type SidebarDragProjectionBoundaryCacheWrite = {
  groupId: string
  side: 'bottom' | 'top'
  value: number
}

export type SidebarTabDragProjectionResolution = {
  boundaryCacheWrites: readonly SidebarDragProjectionBoundaryCacheWrite[]
  decision: SidebarDragPlacementDecision
  dropTarget: SidebarDropTarget
  edgeBand: SidebarGroupEdgeBand
  groupChanged: boolean
  hapticKey: string
  memory: SidebarDragMemory
  orderChanged: boolean
  pendingGroupDrop: SidebarPendingGroupDropProjection
  placement: SidebarDragPlacement
  projection: SidebarDragProjection
  sourceGroupPlaceholderSide: SidebarSourceGroupPlaceholderSide | null
  sourceGroupPlaceholderSideChanged: boolean
  targetGroupId: string | null
  targetGroupTabIndex: number | null
  targetPreviewShape: SidebarTabPreviewShape
}

function fallbackPlacementSlot(input: {
  dropTarget: SidebarDropTarget
  isPinnedGroupId?: (groupId: string) => boolean
}): PreparedSidebarDragPlacementSlot {
  const placement = sidebarDragPlacementFromDropTarget({
    dropTarget: input.dropTarget,
    isPinnedGroupId: input.isPinnedGroupId,
  })
  const region: SidebarDragPlacementSlotRegion =
    placement.kind === 'group' || placement.kind === 'pinned-group'
      ? {
          groupId: placement.groupId,
          kind: 'inside-group-index',
          tabIndex: placement.tabIndex,
        }
      : { kind: 'outside' }
  return {
    band: sidebarDragPlacementSlotBandFromRegion(region),
    dropTarget: input.dropTarget,
    fromY: Number.NEGATIVE_INFINITY,
    key: 'fallback',
    placement,
    region,
    sampleY: 0,
    toY: Number.POSITIVE_INFINITY,
  }
}

export function resolveSidebarGroupEdgeBand(input: {
  boundary: SidebarGroupBoundary | null | undefined
  bottomEntryLine: number | null
  bottomExitLine: number | null
  pointerCenterY: number
  targetGroupId: string | null
  targetGroupTabIndex: number | null
  topEntryLine: number | null
  topExitLine: number | null
}): SidebarGroupEdgeBand {
  if (!input.targetGroupId) return 'outside'
  const boundary = input.boundary
  if (!boundary || boundary.top === null || boundary.bottom === null) {
    return 'inside-group-index'
  }
  if (input.pointerCenterY < boundary.top) return 'before-group'
  if (input.pointerCenterY > boundary.bottom) return 'after-group'
  if (input.topExitLine !== null && input.pointerCenterY < input.topExitLine) {
    return 'exit-top'
  }
  if (input.bottomExitLine !== null && input.pointerCenterY > input.bottomExitLine) {
    return 'exit-bottom'
  }
  if (input.topEntryLine !== null && input.pointerCenterY < input.topEntryLine) {
    return 'group-title'
  }
  if (input.bottomEntryLine !== null && input.pointerCenterY > input.bottomEntryLine) {
    return 'inside-group-index'
  }
  return input.targetGroupTabIndex === 0 ? 'group-title' : 'inside-group-index'
}

export function resolveSidebarTabDragProjection(input: {
  currentGroupId: string | null
  currentGroupIndex: number | null
  currentInsertIndex: number
  direction: SidebarDragDirection
  draggedTabIds: readonly number[]
  effectiveCurrentGroupId: string | null
  effectiveCurrentGroupTabIndex: number | null
  forceOutsideTopSlot?: boolean
  geometry: {
    groupBoundaries: ReadonlyMap<string, SidebarGroupBoundary>
    projectedDraggedTabBottom: number
    projectedDraggedTabCenter: number
    projectedDraggedTabTop: number
  }
  isPinnedGroupId?: (groupId: string) => boolean
  leadingEdgeDropTarget: SidebarDropTarget
  leadingEdgePlacementSlot?: PreparedSidebarDragPlacementSlot | null
  lookup: PreparedSidebarDragRuntime
  memory: SidebarDragMemory
  pendingMembership: SidebarPendingGroupDropProjection | null
  policy: SidebarDragPolicy
  previousPendingGroupDrop: SidebarPendingGroupDropProjection | null
  previousSourceGroupPlaceholderSide?: SidebarSourceGroupPlaceholderSide | null
  rawDropTarget: SidebarDropTarget
  rawPlacementSlot?: PreparedSidebarDragPlacementSlot | null
  sourceGroupId: string | null
  sourceTabOrderIndex: number | null
  tabGroups: readonly TabGroup[]
  tabId: number
  tabOrder: readonly number[]
}): SidebarTabDragProjectionResolution {
  const rawPlacementSlot = input.rawPlacementSlot ?? fallbackPlacementSlot({
    dropTarget: input.rawDropTarget,
    isPinnedGroupId: input.isPinnedGroupId,
  })
  const leadingEdgePlacementSlot = input.leadingEdgePlacementSlot ?? fallbackPlacementSlot({
    dropTarget: input.leadingEdgeDropTarget,
    isPinnedGroupId: input.isPinnedGroupId,
  })
  const decision = resolveSidebarDragPlacementDecision({
    currentGroupId: input.currentGroupId,
    direction: input.direction,
    draggedTabIds: input.draggedTabIds,
    geometry: input.geometry,
    leadingEdgePlacementSlot,
    lookup: input.lookup,
    memory: input.memory,
    pendingMembership: input.pendingMembership,
    policy: input.policy,
    rawPlacementSlot,
    sourceGroupId: input.sourceGroupId,
    tabGroups: input.tabGroups,
    tabOrder: input.tabOrder,
  })

  let dropTarget: SidebarDropTarget = decision.dropTarget
  if (input.forceOutsideTopSlot) {
    dropTarget = {
      orderIndex: 0,
      targetGroup: null,
    }
  }

  const placementSlot = input.forceOutsideTopSlot ? null : decision.placementSlot
  const placement = input.forceOutsideTopSlot
    ? sidebarDragPlacementFromDropTarget({ dropTarget, isPinnedGroupId: input.isPinnedGroupId })
    : decision.placement
  const targetGroupId =
    placement.kind === 'group' || placement.kind === 'pinned-group'
      ? placement.groupId
      : null
  const sourceGroupPlaceholderSide = resolveSidebarSourceGroupPlaceholderSide({
    direction: input.direction,
    previousSide:
      input.previousSourceGroupPlaceholderSide ??
      input.pendingMembership?.sourceGroupPlaceholderSide ??
      null,
    sourceGroupId: input.sourceGroupId,
    sourceTabOrderIndex: input.sourceTabOrderIndex,
    targetGroupId,
    targetOrderIndex: dropTarget.orderIndex,
  })
  const targetGroupTabIndex =
    placement.kind === 'group' || placement.kind === 'pinned-group'
      ? placement.tabIndex
      : null
  const targetPreviewShape = sidebarDragPlacementPreviewShape(placement)
  const requiresStructuralProjection = resolveSidebarPendingDropRequiresStructuralProjection({
    previousPendingGroupDrop: input.previousPendingGroupDrop,
    sourceGroupId: input.sourceGroupId,
    targetGroupId,
  })
  const pendingGroupDrop = sidebarDragPlacementToPendingGroupDrop({
    direction: input.direction,
    placement,
    requiresStructuralProjection,
    sourceGroupId: input.sourceGroupId,
    sourceGroupPlaceholderSide,
    tabId: input.tabId,
    tabIds: input.draggedTabIds,
    targetRect: null,
  })
  if (!pendingGroupDrop) {
    throw new Error('Sidebar tab drag placement resolver produced a non-sidebar placement')
  }
  const projection = createSidebarPlacementProjection({
    pendingGroupDrop,
    placement,
  })

  const effectiveGroupTabIndex = input.pendingMembership
    ? input.pendingMembership.targetGroupTabIndex ?? -1
    : input.currentGroupIndex ?? -1
  const normalizedTargetGroupTabIndex = targetGroupTabIndex ?? -1
  const groupChanged =
    targetGroupId !== input.effectiveCurrentGroupId ||
    normalizedTargetGroupTabIndex !== effectiveGroupTabIndex
  const sourceGroupPlaceholderSideChanged =
    Boolean(input.pendingMembership) &&
    (input.pendingMembership?.sourceGroupPlaceholderSide ?? null) !== sourceGroupPlaceholderSide
  const orderChanged = dropTarget.orderIndex !== input.currentInsertIndex

  const targetBoundary = targetGroupId
    ? input.geometry.groupBoundaries.get(targetGroupId) ?? null
    : null
  const edgeBand: SidebarGroupEdgeBand = sidebarDragPlacementSlotBandFromRegion(decision.region)

  const boundaryCacheWrites: SidebarDragProjectionBoundaryCacheWrite[] = []
  if (dropTarget.targetGroup) {
    const boundary = input.geometry.groupBoundaries.get(dropTarget.targetGroup.groupId)
    const targetGroup = input.lookup.groupById.get(dropTarget.targetGroup.groupId) ?? null
    if (
      (dropTarget.targetGroup.tabIndex ?? -1) <= 0 &&
      boundary?.top !== null &&
      boundary?.top !== undefined
    ) {
      boundaryCacheWrites.push({
        groupId: dropTarget.targetGroup.groupId,
        side: 'top',
        value: boundary.top + input.policy.topEntryCenterInsetPx,
      })
    }
    if (
      targetGroup &&
      (dropTarget.targetGroup.tabIndex ?? -1) >= targetGroup.tabIds.length &&
      boundary?.bottom !== null &&
      boundary?.bottom !== undefined
    ) {
      boundaryCacheWrites.push({
        groupId: dropTarget.targetGroup.groupId,
        side: 'bottom',
        value: boundary.bottom - input.policy.bottomEntryCenterInsetPx,
      })
    }
  }

  return {
    boundaryCacheWrites,
    decision,
    dropTarget,
    edgeBand,
    groupChanged,
    hapticKey: sidebarDragProjectionKey(projection),
    memory: decision.memory,
    orderChanged,
    pendingGroupDrop,
    placement,
    projection,
    sourceGroupPlaceholderSide,
    sourceGroupPlaceholderSideChanged,
    targetGroupId,
    targetGroupTabIndex,
    targetPreviewShape,
  }
}

export function withSidebarProjectionTargetRect(
  resolution: SidebarTabDragProjectionResolution,
  targetRect: SidebarPendingGroupDropProjection['targetRect'],
): SidebarTabDragProjectionResolution {
  const pendingGroupDrop = {
    ...resolution.pendingGroupDrop,
    targetRect,
  }
  const placement = resolution.placement
  const projection = createSidebarPlacementProjection({
    pendingGroupDrop,
    placement,
  })
  return {
    ...resolution,
    hapticKey: sidebarDragProjectionKey(projection),
    pendingGroupDrop,
    placement,
    projection,
  }
}
