import type { TabGroup } from '../groups/tab-groups.ts'
import {
  type SidebarDragDirection,
  type SidebarDragGeometry,
  type SidebarDragMemory,
  type SidebarDragPolicy,
  type SidebarDragPreparedLookup,
  type SidebarDropTarget,
  type SidebarPendingGroupDrop,
} from './sidebar-drag-model.ts'
import {
  sidebarDragPlacementFromDropTarget,
  sidebarDropTargetEquals,
  type PreparedSidebarDragPlacementSlot,
  type SidebarDragPlacement,
  type SidebarDragPlacementSlotRegion,
} from './sidebar-drag-placement.ts'

export type SidebarDragPlacementNeutralReason = 'cross-group' | 'exited-group' | null

export type SidebarDragPlacementReducerInput = {
  currentGroupId: string | null
  direction: SidebarDragDirection
  draggedTabIds: readonly number[]
  geometry: SidebarDragGeometry
  holdPendingMembershipBoundary?: boolean
  leadingEdgePlacementSlot: PreparedSidebarDragPlacementSlot
  lookup?: SidebarDragPreparedLookup
  memory: SidebarDragMemory
  pendingMembership: SidebarPendingGroupDrop | null
  policy: SidebarDragPolicy
  rawPlacementSlot: PreparedSidebarDragPlacementSlot
  sourceGroupId: string | null
  tabGroups: readonly TabGroup[]
  tabOrder: readonly number[]
}

export type SidebarDragPlacementDecision = {
  dropTarget: SidebarDropTarget
  memory: SidebarDragMemory
  neutralReason: SidebarDragPlacementNeutralReason
  placement: SidebarDragPlacement
  placementSlot: PreparedSidebarDragPlacementSlot | null
  region: SidebarDragPlacementSlotRegion
}

function groupById(
  groups: readonly TabGroup[],
  groupId: string | null,
  lookup?: SidebarDragPreparedLookup,
): TabGroup | null {
  return groupId ? lookup?.groupById.get(groupId) ?? groups.find((group) => group.id === groupId) ?? null : null
}

function countGroupTabsBeforeOrderIndex(input: {
  draggedTabIds: readonly number[]
  group: TabGroup
  lookup?: SidebarDragPreparedLookup
  orderIndex: number
  tabOrder: readonly number[]
}): number {
  const dragged = input.lookup?.draggedTabIdSet ?? new Set(input.draggedTabIds)
  const groupTabIdSet = input.lookup?.groupTabIdSetByGroupId.get(input.group.id)
  let groupTabIndex = 0
  let visibleOrderIndex = 0

  for (const tabId of input.tabOrder) {
    if (dragged.has(tabId)) continue
    if (visibleOrderIndex >= input.orderIndex) break
    if (groupTabIdSet ? groupTabIdSet.has(tabId) : input.group.tabIds.includes(tabId)) {
      groupTabIndex += 1
    }
    visibleOrderIndex += 1
  }

  return groupTabIndex
}

function resolveGroupBottomInsertionIndex(input: {
  draggedTabIds: readonly number[]
  group: TabGroup | null
  lookup?: SidebarDragPreparedLookup
}): number {
  if (!input.group) return 0
  const dragged = input.lookup?.draggedTabIdSet ?? new Set(input.draggedTabIds)
  let draggedInGroupCount = 0
  for (const tabId of input.group.tabIds) {
    if (dragged.has(tabId)) {
      draggedInGroupCount += 1
    }
  }
  return Math.max(0, input.group.tabIds.length - draggedInGroupCount)
}

function reconcileGroupDropTargetWithOrderIndex(
  input: SidebarDragPlacementReducerInput,
  target: SidebarDropTarget,
): SidebarDropTarget {
  if (!target.targetGroup) return target
  const targetGroup = groupById(input.tabGroups, target.targetGroup.groupId, input.lookup)
  if (!targetGroup) return target

  const dragged = input.lookup?.draggedTabIdSet ?? new Set(input.draggedTabIds)
  const draggedInTargetGroupCount = targetGroup.tabIds.filter((tabId) => dragged.has(tabId)).length
  const maxTargetGroupTabIndex = Math.max(0, targetGroup.tabIds.length - draggedInTargetGroupCount)
  const groupTabIndex = countGroupTabsBeforeOrderIndex({
    draggedTabIds: input.draggedTabIds,
    group: targetGroup,
    lookup: input.lookup,
    orderIndex: Math.max(0, target.orderIndex),
    tabOrder: input.tabOrder,
  })
  const rawTargetTabIndex = target.targetGroup.tabIndex ?? targetGroup.tabIds.length
  const monotonicGroupTabIndex = input.direction === 'down'
    ? Math.max(groupTabIndex, rawTargetTabIndex)
    : Math.min(groupTabIndex, rawTargetTabIndex)
  const targetGroupTabIndex = Math.max(
    0,
    Math.min(monotonicGroupTabIndex, maxTargetGroupTabIndex),
  )
  const orderIndex = targetGroupTabIndex === rawTargetTabIndex && targetGroupTabIndex !== groupTabIndex
    ? input.rawPlacementSlot.dropTarget.orderIndex
    : target.orderIndex

  return {
    orderIndex,
    targetGroup: {
      groupId: target.targetGroup.groupId,
      tabIndex: targetGroupTabIndex,
    },
  }
}

function placementSlotForDropTarget(input: {
  dropTarget: SidebarDropTarget
  leadingEdgePlacementSlot: PreparedSidebarDragPlacementSlot
  rawPlacementSlot: PreparedSidebarDragPlacementSlot
}): PreparedSidebarDragPlacementSlot | null {
  return [input.leadingEdgePlacementSlot, input.rawPlacementSlot].find((slot) =>
    sidebarDropTargetEquals(slot.dropTarget, input.dropTarget),
  ) ?? null
}

export function resolveSidebarDragPlacementDecision(
  input: SidebarDragPlacementReducerInput,
): SidebarDragPlacementDecision {
  const rawDropTarget = input.rawPlacementSlot.dropTarget
  const leadingEdgeDropTarget = input.leadingEdgePlacementSlot.dropTarget
  if (input.holdPendingMembershipBoundary && input.pendingMembership) {
    const pendingDropTarget: SidebarDropTarget = {
      orderIndex: input.pendingMembership.targetOrderIndex,
      targetGroup: input.pendingMembership.targetGroupId
        ? {
            groupId: input.pendingMembership.targetGroupId,
            tabIndex: input.pendingMembership.targetGroupTabIndex ?? undefined,
          }
        : null,
    }
    const placementSlot = placementSlotForDropTarget({
      dropTarget: pendingDropTarget,
      leadingEdgePlacementSlot: input.leadingEdgePlacementSlot,
      rawPlacementSlot: input.rawPlacementSlot,
    })
    const placement = placementSlot?.placement ?? sidebarDragPlacementFromDropTarget({
      dropTarget: pendingDropTarget,
    })
    const region = placementSlot?.region ?? (
      placement.kind === 'group' || placement.kind === 'pinned-group'
        ? {
            groupId: placement.groupId,
            kind: 'inside-group-index' as const,
            tabIndex: placement.tabIndex,
          }
        : { kind: 'outside' as const }
    )
    return {
      dropTarget: pendingDropTarget,
      memory: { ...input.memory },
      neutralReason: null,
      placement,
      placementSlot,
      region,
    }
  }
  const rawDropTargetGroupId = rawDropTarget.targetGroup?.groupId ?? null
  const hasNoActivePendingGroup =
    input.pendingMembership === null ||
    input.pendingMembership.targetGroupId === null
  const activePreviewGroupId = input.pendingMembership
    ? input.pendingMembership.targetGroupId
    : input.currentGroupId
  const activePreviewGroup = groupById(input.tabGroups, activePreviewGroupId, input.lookup)
  const activePreviewOrigin = activePreviewGroupId === input.sourceGroupId
    ? 'source'
    : activePreviewGroupId
      ? 'target'
      : 'outside'
  const exitedGroupBoundary = input.memory.lastExitedGroupId
    ? input.geometry.groupBoundaries.get(input.memory.lastExitedGroupId) ?? null
    : null
  const hasClearedExitedGroupInDirection =
    input.memory.lastExitedGroupId !== null &&
    input.memory.lastExitedGroupDirection === input.direction &&
    (
      input.direction === 'up'
        ? exitedGroupBoundary?.top !== null &&
          exitedGroupBoundary?.top !== undefined &&
          input.geometry.projectedDraggedTabBottom <= exitedGroupBoundary.top
        : exitedGroupBoundary?.bottom !== null &&
          exitedGroupBoundary?.bottom !== undefined &&
          input.geometry.projectedDraggedTabTop >= exitedGroupBoundary.bottom
    )
  const hasActiveExitedGroupMemory =
    input.memory.lastExitedGroupId !== null &&
    !hasClearedExitedGroupInDirection
  const isCrossGroupHandoff =
    input.pendingMembership?.targetGroupId !== null &&
    input.pendingMembership?.targetGroupId !== undefined &&
    rawDropTargetGroupId !== null &&
    rawDropTargetGroupId !== input.pendingMembership.targetGroupId
  const shouldUseRawAfterCrossGroupExit =
    hasActiveExitedGroupMemory &&
    hasNoActivePendingGroup &&
    rawDropTargetGroupId !== null &&
    rawDropTargetGroupId !== input.memory.lastExitedGroupId
  const leadingEdgeGroupTarget =
    !isCrossGroupHandoff &&
    !shouldUseRawAfterCrossGroupExit &&
    leadingEdgeDropTarget.targetGroup &&
    rawDropTarget.targetGroup?.groupId === leadingEdgeDropTarget.targetGroup.groupId
      ? leadingEdgeDropTarget.targetGroup
      : null
  const pendingLeadingEdgeGroupTarget =
    !isCrossGroupHandoff &&
    !shouldUseRawAfterCrossGroupExit &&
    input.pendingMembership?.targetGroupId &&
    leadingEdgeDropTarget.targetGroup?.groupId === input.pendingMembership.targetGroupId
      ? leadingEdgeDropTarget.targetGroup
      : null
  const shouldUseRawExternalGroupPosition =
    input.sourceGroupId === null &&
    input.pendingMembership?.sourceGroupId === null &&
    input.pendingMembership.targetGroupId !== null &&
    rawDropTarget.targetGroup?.groupId === input.pendingMembership.targetGroupId &&
    leadingEdgeDropTarget.targetGroup?.groupId === input.pendingMembership.targetGroupId
  const effectiveRawDropTarget = reconcileGroupDropTargetWithOrderIndex(input, {
    ...rawDropTarget,
    orderIndex: isCrossGroupHandoff || shouldUseRawAfterCrossGroupExit || shouldUseRawExternalGroupPosition
      ? rawDropTarget.orderIndex
      : leadingEdgeDropTarget.orderIndex,
    targetGroup: shouldUseRawExternalGroupPosition
      ? rawDropTarget.targetGroup
      : leadingEdgeGroupTarget ??
        pendingLeadingEdgeGroupTarget ??
        (isCrossGroupHandoff
          ? null
          : rawDropTarget.targetGroup),
  })

  const rawTargetGroupId = effectiveRawDropTarget.targetGroup?.groupId ?? null
  const boundaryGroupId = rawTargetGroupId ?? (input.pendingMembership ? input.pendingMembership.targetGroupId : input.currentGroupId)
  const boundaryGroup = groupById(input.tabGroups, boundaryGroupId, input.lookup)
  const pendingMembership = input.pendingMembership
  const targetGroupBoundary = boundaryGroupId ? input.geometry.groupBoundaries.get(boundaryGroupId) ?? null : null
  const sourceGroupBoundary = input.sourceGroupId
    ? input.geometry.groupBoundaries.get(input.sourceGroupId) ?? null
    : null
  const boundaryGroupBottomInsertionIndex = resolveGroupBottomInsertionIndex({
    draggedTabIds: input.draggedTabIds,
    group: boundaryGroup,
    lookup: input.lookup,
  })
  const pendingGroupBoundary = pendingMembership?.targetGroupId
    ? input.geometry.groupBoundaries.get(pendingMembership.targetGroupId) ?? null
    : null
  const boundaryTargetGroupTabIndex =
    effectiveRawDropTarget.targetGroup?.tabIndex ??
    input.pendingMembership?.targetGroupTabIndex ??
    -1
  const rawBoundaryTargetGroupTabIndex =
    rawDropTarget.targetGroup?.groupId === boundaryGroupId
      ? rawDropTarget.targetGroup.tabIndex ?? -1
      : boundaryTargetGroupTabIndex
  const isPendingAtTargetGroupBottom =
    input.pendingMembership?.targetGroupId === boundaryGroupId &&
    input.pendingMembership.targetGroupTabIndex !== null &&
    input.pendingMembership.targetGroupTabIndex >= boundaryGroupBottomInsertionIndex
  const isTopBoundary =
    input.sourceGroupId === null &&
    Boolean(boundaryGroup) &&
    targetGroupBoundary?.top !== null &&
    targetGroupBoundary?.top !== undefined &&
    (Boolean(effectiveRawDropTarget.targetGroup) || input.pendingMembership?.targetGroupId === boundaryGroup?.id) &&
    boundaryTargetGroupTabIndex <= 0
  const isBottomBoundary =
    input.sourceGroupId === null &&
    Boolean(boundaryGroup) &&
    targetGroupBoundary?.bottom !== null &&
    targetGroupBoundary?.bottom !== undefined &&
    (Boolean(effectiveRawDropTarget.targetGroup) || input.pendingMembership?.targetGroupId === boundaryGroup?.id) &&
    rawBoundaryTargetGroupTabIndex >= boundaryGroupBottomInsertionIndex
  const isSameGroupBottomBoundary =
    input.sourceGroupId !== null &&
    boundaryGroup?.id === input.sourceGroupId &&
    targetGroupBoundary?.bottom !== null &&
    targetGroupBoundary?.bottom !== undefined &&
    (
      effectiveRawDropTarget.targetGroup?.groupId === input.sourceGroupId ||
      input.pendingMembership?.targetGroupId === input.sourceGroupId ||
      input.currentGroupId === input.sourceGroupId
    ) &&
    rawBoundaryTargetGroupTabIndex >= boundaryGroupBottomInsertionIndex
  const pendingBottomBoundaryLine = input.pendingMembership?.targetGroupId && pendingGroupBoundary?.bottom !== null && pendingGroupBoundary?.bottom !== undefined
    ? pendingGroupBoundary.bottom - input.policy.bottomEntryCenterInsetPx
    : null
  const shouldUsePreparedBottomExitLine =
    input.direction === 'down' &&
    Boolean(input.pendingMembership?.targetGroupId) &&
    isPendingAtTargetGroupBottom
  const pendingBottomExitLine = input.pendingMembership?.targetGroupId && pendingGroupBoundary?.bottom !== null && pendingGroupBoundary?.bottom !== undefined
    ? pendingGroupBoundary.bottom + input.policy.bottomExitCenterOffsetPx
    : null
  const pendingBottomHoldLine = shouldUsePreparedBottomExitLine
    ? pendingBottomExitLine
    : pendingBottomBoundaryLine
  const topBoundaryLine = isTopBoundary && targetGroupBoundary?.top !== null && targetGroupBoundary?.top !== undefined
    ? targetGroupBoundary.top + input.policy.topEntryCenterInsetPx
    : null
  const bottomBoundaryLine = isBottomBoundary && targetGroupBoundary?.bottom !== null && targetGroupBoundary?.bottom !== undefined
    ? targetGroupBoundary.bottom - input.policy.bottomEntryCenterInsetPx
    : null
  const sameGroupBottomBoundaryLine = isSameGroupBottomBoundary && targetGroupBoundary?.bottom !== null && targetGroupBoundary?.bottom !== undefined
    ? targetGroupBoundary.bottom + input.policy.bottomExitCenterOffsetPx
    : null
  const isTopPassThroughMembership =
    activePreviewOrigin === 'target' &&
    Boolean(activePreviewGroup) &&
    Boolean(input.pendingMembership?.targetGroupId) &&
    (input.pendingMembership?.targetGroupTabIndex ?? Number.MAX_SAFE_INTEGER) <= 0 &&
    targetGroupBoundary?.top !== null &&
    targetGroupBoundary?.top !== undefined
  const topMembershipExitLine = isTopPassThroughMembership && targetGroupBoundary?.top !== null && targetGroupBoundary?.top !== undefined
    ? targetGroupBoundary.top + input.policy.topPassThroughExitCenterInsetPx
    : topBoundaryLine
  const shouldHoldCrossGroupNeutral =
    hasActiveExitedGroupMemory &&
    input.memory.lastExitedGroupDirection === input.direction &&
    hasNoActivePendingGroup &&
    effectiveRawDropTarget.targetGroup &&
    effectiveRawDropTarget.targetGroup.groupId !== input.memory.lastExitedGroupId &&
    (
      input.direction === 'up'
        ? targetGroupBoundary?.bottom !== null &&
          targetGroupBoundary?.bottom !== undefined &&
          input.geometry.projectedDraggedTabBottom > targetGroupBoundary.bottom
        : targetGroupBoundary?.top !== null &&
          targetGroupBoundary?.top !== undefined &&
          input.geometry.projectedDraggedTabTop < targetGroupBoundary.top
    )
  const shouldHoldExitedGroupNeutral =
    hasActiveExitedGroupMemory &&
    input.memory.lastExitedGroupDirection === input.direction &&
    hasNoActivePendingGroup &&
    effectiveRawDropTarget.targetGroup?.groupId === input.memory.lastExitedGroupId
  const isPendingInEffectiveRawTarget =
    Boolean(effectiveRawDropTarget.targetGroup?.groupId) &&
    input.pendingMembership?.targetGroupId === effectiveRawDropTarget.targetGroup?.groupId
  const shouldGateTopEntry =
    isTopBoundary &&
    !isPendingInEffectiveRawTarget &&
    Boolean(effectiveRawDropTarget.targetGroup) &&
    effectiveRawDropTarget.targetGroup?.tabIndex !== undefined &&
    topBoundaryLine !== null &&
    input.geometry.projectedDraggedTabCenter < topBoundaryLine
  const shouldGateBottomEntry =
    isBottomBoundary &&
    !isPendingInEffectiveRawTarget &&
    Boolean(effectiveRawDropTarget.targetGroup) &&
    effectiveRawDropTarget.targetGroup?.tabIndex !== undefined &&
    bottomBoundaryLine !== null &&
    input.geometry.projectedDraggedTabCenter > bottomBoundaryLine
  const shouldKeepTopMembership =
    isTopBoundary &&
    !effectiveRawDropTarget.targetGroup &&
    input.pendingMembership?.targetGroupId === boundaryGroupId &&
    topMembershipExitLine !== null &&
    targetGroupBoundary?.bottom !== null &&
    targetGroupBoundary?.bottom !== undefined &&
    input.geometry.projectedDraggedTabCenter <= targetGroupBoundary.bottom &&
    input.geometry.projectedDraggedTabCenter >= topMembershipExitLine
  const shouldKeepBottomMembership =
    isBottomBoundary &&
    !effectiveRawDropTarget.targetGroup &&
    input.pendingMembership?.targetGroupId === boundaryGroupId &&
    bottomBoundaryLine !== null &&
    input.geometry.projectedDraggedTabCenter <= bottomBoundaryLine
  const shouldKeepExternalGroupMembership =
    input.sourceGroupId === null &&
    input.pendingMembership?.sourceGroupId === null &&
    Boolean(input.pendingMembership?.targetGroupId) &&
    !effectiveRawDropTarget.targetGroup &&
    input.pendingMembership?.targetGroupId === boundaryGroupId &&
    targetGroupBoundary?.top !== null &&
    targetGroupBoundary?.top !== undefined &&
    targetGroupBoundary?.bottom !== null &&
    targetGroupBoundary?.bottom !== undefined &&
    input.geometry.projectedDraggedTabCenter >= targetGroupBoundary.top &&
    input.geometry.projectedDraggedTabCenter <= targetGroupBoundary.bottom
  const shouldKeepExternalBottomHoldMembership =
    input.sourceGroupId === null &&
    input.pendingMembership?.sourceGroupId === null &&
    Boolean(input.pendingMembership?.targetGroupId) &&
    !effectiveRawDropTarget.targetGroup &&
    input.pendingMembership?.targetGroupId === boundaryGroupId &&
    targetGroupBoundary?.top !== null &&
    targetGroupBoundary?.top !== undefined &&
    pendingBottomHoldLine !== null &&
    input.geometry.projectedDraggedTabCenter >= targetGroupBoundary.top &&
    input.geometry.projectedDraggedTabCenter <= pendingBottomHoldLine
  const shouldExitBottomMembership =
    input.sourceGroupId === null &&
    Boolean(input.pendingMembership?.targetGroupId) &&
    isPendingAtTargetGroupBottom &&
    pendingBottomHoldLine !== null &&
    input.geometry.projectedDraggedTabCenter > pendingBottomHoldLine &&
    (effectiveRawDropTarget.targetGroup?.groupId === input.pendingMembership?.targetGroupId || !effectiveRawDropTarget.targetGroup)
  const shouldHoldBottomPlacement =
    input.sourceGroupId === null &&
    Boolean(effectiveRawDropTarget.targetGroup) &&
    pendingMembership?.targetGroupId === effectiveRawDropTarget.targetGroup?.groupId &&
    (pendingMembership?.targetGroupTabIndex ?? -1) >= (boundaryGroup?.tabIds.length ?? 0) &&
    pendingBottomBoundaryLine !== null &&
    (effectiveRawDropTarget.targetGroup?.tabIndex ?? -1) > (pendingMembership?.targetGroupTabIndex ?? -1) &&
    input.geometry.projectedDraggedTabCenter <= pendingBottomBoundaryLine
  const shouldHoldSameGroupUpwardPlacement =
    input.sourceGroupId !== null &&
    input.pendingMembership?.targetGroupId === input.sourceGroupId &&
    effectiveRawDropTarget.targetGroup?.groupId === input.sourceGroupId &&
    input.direction === 'up' &&
    input.pendingMembership.targetGroupTabIndex !== null &&
    effectiveRawDropTarget.targetGroup.tabIndex !== undefined &&
    effectiveRawDropTarget.targetGroup.tabIndex > input.pendingMembership.targetGroupTabIndex
  const shouldKeepSameGroupBottomMembership =
    input.sourceGroupId !== null &&
    input.pendingMembership?.targetGroupId === input.sourceGroupId &&
    !effectiveRawDropTarget.targetGroup &&
    input.pendingMembership.targetGroupTabIndex !== null &&
    pendingBottomBoundaryLine !== null &&
    input.geometry.projectedDraggedTabCenter <= pendingBottomBoundaryLine
  const shouldKeepSameGroupCurrentSlotMembership =
    input.sourceGroupId !== null &&
    input.pendingMembership?.targetGroupId === input.sourceGroupId &&
    !effectiveRawDropTarget.targetGroup &&
    input.pendingMembership.targetGroupTabIndex !== null &&
    effectiveRawDropTarget.orderIndex === input.pendingMembership.targetOrderIndex &&
    (pendingBottomBoundaryLine === null || input.geometry.projectedDraggedTabCenter <= pendingBottomBoundaryLine)
  const sourceGroupTopExitLine = sourceGroupBoundary?.top !== null && sourceGroupBoundary?.top !== undefined
    ? sourceGroupBoundary.top + input.policy.topExitCenterInsetPx
    : null
  const sourceGroupTopReentryLine = sourceGroupBoundary?.top !== null && sourceGroupBoundary?.top !== undefined
    ? sourceGroupBoundary.top + input.policy.topReentryCenterInsetPx
    : null
  const shouldRespectTopExitBand =
    input.direction === 'up' ||
    input.memory.lastExitedGroupId === effectiveRawDropTarget.targetGroup?.groupId
  const shouldExitSameGroupTopMembership =
    input.sourceGroupId !== null &&
    activePreviewOrigin === 'source' &&
    sourceGroupTopExitLine !== null &&
    input.geometry.projectedDraggedTabCenter < sourceGroupTopExitLine &&
    (
      input.direction === 'up' ||
      effectiveRawDropTarget.targetGroup === null ||
      input.memory.lastExitedGroupId === input.sourceGroupId
    ) &&
    (
      effectiveRawDropTarget.targetGroup === null ||
      (
        effectiveRawDropTarget.targetGroup.groupId === input.sourceGroupId &&
        effectiveRawDropTarget.targetGroup.tabIndex === 0
      )
    )
  const shouldHoldExitedSourceGroupTop =
    input.sourceGroupId !== null &&
    input.memory.lastExitedGroupId === input.sourceGroupId &&
    sourceGroupTopReentryLine !== null &&
    input.geometry.projectedDraggedTabCenter < sourceGroupTopReentryLine &&
    (
      effectiveRawDropTarget.targetGroup === null ||
      effectiveRawDropTarget.targetGroup.groupId === input.sourceGroupId
    )
  const shouldExitSameGroupBottomMembership =
    input.sourceGroupId !== null &&
    input.direction === 'down' &&
    isSameGroupBottomBoundary &&
    sameGroupBottomBoundaryLine !== null &&
    input.geometry.projectedDraggedTabCenter > sameGroupBottomBoundaryLine &&
    (
      effectiveRawDropTarget.targetGroup?.groupId === input.sourceGroupId ||
      !effectiveRawDropTarget.targetGroup
    )
  const shouldGateSameGroupBottomEntry =
    input.sourceGroupId !== null &&
    activePreviewOrigin !== 'source' &&
    isSameGroupBottomBoundary &&
    boundaryGroupBottomInsertionIndex > 0 &&
    Boolean(effectiveRawDropTarget.targetGroup) &&
    sameGroupBottomBoundaryLine !== null &&
    input.geometry.projectedDraggedTabCenter > sameGroupBottomBoundaryLine
  const shouldUseSameGroupBottomRawTarget =
    input.sourceGroupId !== null &&
    activePreviewOrigin !== 'source' &&
    isSameGroupBottomBoundary &&
    rawDropTarget.targetGroup?.groupId === input.sourceGroupId &&
    sameGroupBottomBoundaryLine !== null &&
    input.geometry.projectedDraggedTabCenter <= sameGroupBottomBoundaryLine
  const shouldExitTopPassThroughMembership =
    activePreviewOrigin === 'target' &&
    shouldRespectTopExitBand &&
    Boolean(activePreviewGroup) &&
    input.pendingMembership?.targetGroupId === effectiveRawDropTarget.targetGroup?.groupId &&
    (input.pendingMembership?.targetGroupTabIndex ?? Number.MAX_SAFE_INTEGER) <= 0 &&
    effectiveRawDropTarget.targetGroup?.tabIndex === 0 &&
    targetGroupBoundary?.top !== null &&
    targetGroupBoundary?.top !== undefined &&
    input.geometry.projectedDraggedTabCenter < targetGroupBoundary.top + input.policy.topPassThroughExitCenterInsetPx

  let dropTarget: SidebarDropTarget
  let neutralReason: SidebarDragPlacementNeutralReason = null
  if (
    shouldHoldCrossGroupNeutral ||
    shouldHoldExitedGroupNeutral ||
    shouldGateTopEntry ||
    shouldGateBottomEntry ||
    shouldGateSameGroupBottomEntry ||
    shouldExitBottomMembership ||
    shouldExitSameGroupTopMembership ||
    shouldHoldExitedSourceGroupTop ||
    shouldExitSameGroupBottomMembership ||
    shouldExitTopPassThroughMembership
  ) {
    dropTarget = {
      ...effectiveRawDropTarget,
      orderIndex: shouldGateSameGroupBottomEntry
        ? input.pendingMembership?.targetOrderIndex ?? rawDropTarget.orderIndex
        : effectiveRawDropTarget.orderIndex,
      targetGroup: null,
    }
    neutralReason = shouldHoldCrossGroupNeutral || shouldHoldExitedGroupNeutral || isCrossGroupHandoff
      ? 'cross-group'
      : 'exited-group'
  } else if (shouldHoldSameGroupUpwardPlacement && pendingMembership?.targetGroupId) {
    dropTarget = {
      ...effectiveRawDropTarget,
      orderIndex: pendingMembership.targetOrderIndex,
      targetGroup: {
        groupId: pendingMembership.targetGroupId,
        tabIndex: pendingMembership.targetGroupTabIndex ?? undefined,
      },
    }
  } else if (shouldKeepSameGroupBottomMembership && pendingMembership?.targetGroupId) {
    dropTarget = {
      ...effectiveRawDropTarget,
      orderIndex: pendingMembership.targetOrderIndex,
      targetGroup: {
        groupId: pendingMembership.targetGroupId,
        tabIndex: pendingMembership.targetGroupTabIndex ?? undefined,
      },
    }
  } else if (shouldKeepSameGroupCurrentSlotMembership && pendingMembership?.targetGroupId) {
    dropTarget = {
      ...effectiveRawDropTarget,
      orderIndex: pendingMembership.targetOrderIndex,
      targetGroup: {
        groupId: pendingMembership.targetGroupId,
        tabIndex: pendingMembership.targetGroupTabIndex ?? undefined,
      },
    }
  } else if ((shouldKeepTopMembership || shouldKeepBottomMembership || shouldKeepExternalGroupMembership || shouldKeepExternalBottomHoldMembership || shouldHoldBottomPlacement) && pendingMembership?.targetGroupId) {
    dropTarget = {
      ...effectiveRawDropTarget,
      targetGroup: {
        groupId: pendingMembership.targetGroupId,
        tabIndex: pendingMembership.targetGroupTabIndex ?? boundaryGroup?.tabIds.length,
      },
    }
  } else if (shouldUseSameGroupBottomRawTarget && rawDropTarget.targetGroup) {
    dropTarget = reconcileGroupDropTargetWithOrderIndex(input, rawDropTarget)
  } else {
    dropTarget = effectiveRawDropTarget
  }

  const exitedGroupId =
    isCrossGroupHandoff || shouldExitBottomMembership || shouldExitTopPassThroughMembership
      ? input.pendingMembership?.targetGroupId ?? null
      : shouldExitSameGroupTopMembership
        ? input.sourceGroupId
        : shouldExitSameGroupBottomMembership
          ? input.sourceGroupId
          : null
  const memory = { ...input.memory }
  if (exitedGroupId) {
    memory.lastExitedGroupId = exitedGroupId
    memory.lastExitedGroupDirection =
      shouldExitSameGroupTopMembership || shouldExitTopPassThroughMembership
        ? 'up'
        : input.direction
  } else if (dropTarget.targetGroup || hasClearedExitedGroupInDirection) {
    memory.lastExitedGroupId = null
    memory.lastExitedGroupDirection = null
  }

  const placementSlot = placementSlotForDropTarget({
    dropTarget,
    leadingEdgePlacementSlot: input.leadingEdgePlacementSlot,
    rawPlacementSlot: input.rawPlacementSlot,
  })

  return {
    dropTarget,
    memory,
    neutralReason,
    placement: placementSlot?.placement ?? sidebarDragPlacementFromDropTarget({ dropTarget }),
    placementSlot,
    region: placementSlot?.region ?? input.rawPlacementSlot.region,
  }
}
