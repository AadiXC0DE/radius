import type { TabGroup, TabGroupMembershipTarget } from '../groups/tab-groups.ts'
import type { SidebarSourceGroupPlaceholderSide } from './sidebar-layout-model.ts'

export type SidebarDragDirection = 'down' | 'up'
export type SidebarTabPreviewShape = 'grouped' | 'normal' | 'pinned'

export type SidebarDropTarget = {
  orderIndex: number
  targetGroup: TabGroupMembershipTarget
}

export type SidebarPendingGroupDrop = {
  sourceGroupPlaceholderSide?: SidebarSourceGroupPlaceholderSide | null
  sourceGroupId: string | null
  tabId: number
  tabIds?: readonly number[]
  targetGroupTabIndex: number | null
  targetGroupId: string | null
  targetOrderIndex: number
}

export type SidebarDragPreviewState =
  | {
      direction: SidebarDragDirection
      kind: 'outside'
      sourceGroupId: string | null
      targetGroupId: null
      targetGroupTabIndex: null
      targetOrderIndex: number
    }
  | {
      direction: SidebarDragDirection
      kind: 'insideGroup'
      sourceGroupId: string | null
      targetGroupId: string
      targetGroupTabIndex: number
      targetOrderIndex: number
    }
  | {
      direction: SidebarDragDirection
      kind: 'exitingGroup'
      sourceGroupId: string | null
      targetGroupId: string
      targetGroupTabIndex: number | null
      targetOrderIndex: number
    }

export type SidebarDragPreviewProjection = SidebarPendingGroupDrop & {
  previewState?: SidebarDragPreviewState
}

export type SidebarDragMemory = {
  lastExitedGroupDirection: SidebarDragDirection | null
  lastExitedGroupId: string | null
}

export type SidebarDragPolicy = {
  bottomEntryCenterInsetPx: number
  topEntryCenterInsetPx: number
  topExitCenterInsetPx: number
  topPassThroughExitCenterInsetPx: number
}

export type SidebarGroupBoundary = {
  bottom: number | null
  top: number | null
}

export type SidebarDragGeometry = {
  projectedDraggedTabBottom: number
  projectedDraggedTabCenter: number
  projectedDraggedTabTop: number
  groupBoundaries: ReadonlyMap<string, SidebarGroupBoundary>
}

export type DecideSidebarTabDragInput = {
  currentGroupId: string | null
  direction: SidebarDragDirection
  draggedTabIds: readonly number[]
  geometry: SidebarDragGeometry
  leadingEdgeDropTarget: SidebarDropTarget
  memory: SidebarDragMemory
  pendingMembership: SidebarPendingGroupDrop | null
  policy: SidebarDragPolicy
  rawDropTarget: SidebarDropTarget
  sourceGroupId: string | null
  tabGroups: readonly TabGroup[]
  tabOrder: readonly number[]
}

export type SidebarTabDragDecision = SidebarDropTarget & {
  memory: SidebarDragMemory
  neutralReason: 'cross-group' | 'exited-group' | null
  previewState: SidebarDragPreviewState
  previewShape: SidebarTabPreviewShape
}

export function resolveSidebarSlotMovementDirection(input: {
  currentInsertIndex: number
  fallbackDirection: SidebarDragDirection
  targetOrderIndex: number
}): SidebarDragDirection {
  if (input.targetOrderIndex < input.currentInsertIndex) return 'up'
  if (input.targetOrderIndex > input.currentInsertIndex) return 'down'
  return input.fallbackDirection
}

export function resolveSidebarDragIntentDirection(input: {
  currentInsertIndex: number
  pendingMembership: SidebarPendingGroupDrop | null
  pointerDirection: SidebarDragDirection
  sourceInsertIndex: number | null
  targetOrderIndex: number
}): SidebarDragDirection {
  if (input.pendingMembership) {
    return input.pointerDirection
  }

  return resolveSidebarSlotMovementDirection({
    currentInsertIndex: input.sourceInsertIndex ?? input.currentInsertIndex,
    fallbackDirection: input.pointerDirection,
    targetOrderIndex: input.targetOrderIndex,
  })
}

export function resolveSidebarDragLeadingEdgeY(input: {
  direction: SidebarDragDirection
  projectedDraggedTabBottom: number
  projectedDraggedTabTop: number
  reorderAdvancePx?: number
  sourceArea: 'normal' | 'pinned'
}): number {
  if (input.sourceArea === 'pinned') {
    return input.projectedDraggedTabTop
  }

  return input.direction === 'up'
    ? input.projectedDraggedTabTop - (input.reorderAdvancePx ?? 0)
    : input.projectedDraggedTabBottom + (input.reorderAdvancePx ?? 0)
}

function groupById(groups: readonly TabGroup[], groupId: string | null): TabGroup | null {
  return groupId ? groups.find((group) => group.id === groupId) ?? null : null
}

export function resolveSidebarSourceGroupPlaceholderSide(input: {
  direction: SidebarDragDirection
  previousSide?: SidebarSourceGroupPlaceholderSide | null
  sourceGroupId: string | null
  sourceTabOrderIndex: number | null
  targetGroupId: string | null
  targetOrderIndex: number
}): SidebarSourceGroupPlaceholderSide | null {
  if (!input.sourceGroupId || input.sourceTabOrderIndex === null || input.targetGroupId !== null) {
    return null
  }
  if (input.targetOrderIndex < input.sourceTabOrderIndex) {
    return 'after-dragged-tab'
  }
  if (input.targetOrderIndex > input.sourceTabOrderIndex) {
    return 'before-dragged-tab'
  }
  if (input.previousSide) {
    return input.previousSide
  }
  return input.direction === 'up' ? 'after-dragged-tab' : 'before-dragged-tab'
}

function previewStateFromPendingGroupDrop(
  pending: SidebarDragPreviewProjection | null,
  direction: SidebarDragDirection,
): SidebarDragPreviewState | null {
  if (!pending) return null
  if (pending.previewState) return pending.previewState
  if (pending.targetGroupId) {
    return {
      direction,
      kind: 'insideGroup',
      sourceGroupId: pending.sourceGroupId,
      targetGroupId: pending.targetGroupId,
      targetGroupTabIndex: pending.targetGroupTabIndex ?? 0,
      targetOrderIndex: pending.targetOrderIndex,
    }
  }
  return {
    direction,
    kind: 'outside',
    sourceGroupId: pending.sourceGroupId,
    targetGroupId: null,
    targetGroupTabIndex: null,
    targetOrderIndex: pending.targetOrderIndex,
  }
}

export function shouldEnterGroup(
  previous: SidebarDragPreviewState | null,
  next: SidebarDragPreviewState,
): boolean {
  return (
    next.kind === 'insideGroup' &&
    (previous?.kind !== 'insideGroup' || previous.targetGroupId !== next.targetGroupId)
  )
}

export function shouldStayInGroup(
  previous: SidebarDragPreviewState | null,
  next: SidebarDragPreviewState,
): boolean {
  return (
    previous?.kind === 'insideGroup' &&
    next.kind === 'insideGroup' &&
    previous.targetGroupId === next.targetGroupId
  )
}

export function shouldExitGroup(
  previous: SidebarDragPreviewState | null,
  next: SidebarDragPreviewState,
): boolean {
  return previous?.kind === 'insideGroup' && next.kind !== 'insideGroup'
}

export function resolveInternalGroupIndex(input: {
  draggedTabCount?: number
  group: TabGroup | null
  targetGroupTabIndex: number | null | undefined
}): number {
  const groupSize = input.group?.tabIds.length ?? 0
  const maxIndex = Math.max(0, groupSize - (input.draggedTabCount ?? 0))
  return Math.max(0, Math.min(maxIndex, input.targetGroupTabIndex ?? groupSize))
}

export function createSidebarDragPreviewState(input: {
  direction: SidebarDragDirection
  dropTarget: SidebarDropTarget
  neutralReason: SidebarTabDragDecision['neutralReason']
  pendingMembership: SidebarDragPreviewProjection | null
  sourceGroupId: string | null
  tabGroups: readonly TabGroup[]
}): SidebarDragPreviewState {
  const previous = previewStateFromPendingGroupDrop(input.pendingMembership, input.direction)
  const targetGroupId = input.dropTarget.targetGroup?.groupId ?? null
  const targetGroup = groupById(input.tabGroups, targetGroupId)
  const targetGroupTabIndex = targetGroupId
    ? resolveInternalGroupIndex({
        group: targetGroup,
        targetGroupTabIndex: input.dropTarget.targetGroup?.tabIndex,
      })
    : null
  const next: SidebarDragPreviewState = targetGroupId
    ? {
        direction: input.direction,
        kind: 'insideGroup',
        sourceGroupId: input.sourceGroupId,
        targetGroupId,
        targetGroupTabIndex: targetGroupTabIndex ?? 0,
        targetOrderIndex: input.dropTarget.orderIndex,
      }
    : previous?.kind === 'insideGroup' && input.neutralReason === 'exited-group'
      ? {
          direction: input.direction,
          kind: 'exitingGroup',
          sourceGroupId: input.sourceGroupId,
          targetGroupId: previous.targetGroupId,
          targetGroupTabIndex: previous.targetGroupTabIndex,
          targetOrderIndex: input.dropTarget.orderIndex,
        }
      : {
          direction: input.direction,
          kind: 'outside',
          sourceGroupId: input.sourceGroupId,
          targetGroupId: null,
          targetGroupTabIndex: null,
          targetOrderIndex: input.dropTarget.orderIndex,
        }

  return next
}

export function projectSidebarTabGroupsForPreview(
  groups: readonly TabGroup[],
  pending: SidebarDragPreviewProjection | null,
): TabGroup[] {
  if (!pending) return groups.map((group) => ({ ...group, tabIds: [...group.tabIds] }))
  const draggedTabIds = pending.tabIds ?? [pending.tabId]
  const draggedTabIdSet = new Set(draggedTabIds)
  const previewState = previewStateFromPendingGroupDrop(pending, pending.previewState?.direction ?? 'down')
  const targetGroupId = previewState?.kind === 'insideGroup' ? previewState.targetGroupId : null
  const targetGroupTabIndex = previewState?.kind === 'insideGroup'
    ? previewState.targetGroupTabIndex
    : null

  return groups
    .map((group) => {
      const withoutDraggedTab = group.tabIds.filter((tabId) => !draggedTabIdSet.has(tabId))
      if (group.id !== targetGroupId) {
        return { ...group, tabIds: withoutDraggedTab }
      }
      const targetIndex = resolveInternalGroupIndex({
        group: { ...group, tabIds: withoutDraggedTab },
        targetGroupTabIndex,
      })
      return {
        ...group,
        collapsed: false,
        tabIds: [
          ...withoutDraggedTab.slice(0, targetIndex),
          ...draggedTabIds,
          ...withoutDraggedTab.slice(targetIndex),
        ],
      }
    })
    .filter((group) => group.tabIds.length > 0)
}

function sourceGroupLeadingTarget(input: DecideSidebarTabDragInput): TabGroupMembershipTarget {
  if (!input.sourceGroupId || input.rawDropTarget.targetGroup?.groupId !== input.sourceGroupId) {
    return null
  }
  const sourceGroup = groupById(input.tabGroups, input.sourceGroupId)
  if (!sourceGroup) return null

  const dragged = new Set(input.draggedTabIds)
  const groupTabIndex = input.tabOrder
    .filter((tabId) => !dragged.has(tabId))
    .slice(0, Math.max(0, input.leadingEdgeDropTarget.orderIndex))
    .filter((tabId) => sourceGroup.tabIds.includes(tabId))
    .length

  return {
    groupId: sourceGroup.id,
    tabIndex: Math.max(0, Math.min(groupTabIndex, sourceGroup.tabIds.length - input.draggedTabIds.length)),
  }
}

export function decideSidebarTabDrag(input: DecideSidebarTabDragInput): SidebarTabDragDecision {
  const rawDropTargetGroupId = input.rawDropTarget.targetGroup?.groupId ?? null
  const hasNoActivePendingGroup =
    input.pendingMembership === null ||
    input.pendingMembership.targetGroupId === null
  const activePreviewGroupId = input.pendingMembership
    ? input.pendingMembership.targetGroupId
    : input.currentGroupId
  const activePreviewGroup = groupById(input.tabGroups, activePreviewGroupId)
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
    input.leadingEdgeDropTarget.targetGroup &&
    input.rawDropTarget.targetGroup?.groupId === input.leadingEdgeDropTarget.targetGroup.groupId
      ? input.leadingEdgeDropTarget.targetGroup
      : null
  const pendingLeadingEdgeGroupTarget =
    !isCrossGroupHandoff &&
    !shouldUseRawAfterCrossGroupExit &&
    input.pendingMembership?.targetGroupId &&
    input.leadingEdgeDropTarget.targetGroup?.groupId === input.pendingMembership.targetGroupId
      ? input.leadingEdgeDropTarget.targetGroup
      : null
  const sourceLeadingTarget = sourceGroupLeadingTarget(input)
  const effectiveRawDropTarget: SidebarDropTarget = {
    ...input.rawDropTarget,
    orderIndex: isCrossGroupHandoff || shouldUseRawAfterCrossGroupExit
      ? input.rawDropTarget.orderIndex
      : input.leadingEdgeDropTarget.orderIndex,
    targetGroup: leadingEdgeGroupTarget ??
      pendingLeadingEdgeGroupTarget ??
      (sourceLeadingTarget
        ? sourceLeadingTarget
        : isCrossGroupHandoff
          ? null
          : input.rawDropTarget.targetGroup),
  }

  const rawTargetGroupId = effectiveRawDropTarget.targetGroup?.groupId ?? null
  const boundaryGroupId = rawTargetGroupId ?? (input.pendingMembership ? input.pendingMembership.targetGroupId : input.currentGroupId)
  const boundaryGroup = groupById(input.tabGroups, boundaryGroupId)
  const pendingMembership = input.pendingMembership
  const targetGroupBoundary = boundaryGroupId ? input.geometry.groupBoundaries.get(boundaryGroupId) ?? null : null
  const pendingGroupBoundary = pendingMembership?.targetGroupId
    ? input.geometry.groupBoundaries.get(pendingMembership.targetGroupId) ?? null
    : null
  const boundaryTargetGroupTabIndex =
    effectiveRawDropTarget.targetGroup?.tabIndex ??
    input.pendingMembership?.targetGroupTabIndex ??
    -1
  const isPendingAtTargetGroupBottom =
    input.pendingMembership?.targetGroupId === boundaryGroupId &&
    input.pendingMembership.targetGroupTabIndex !== null &&
    input.pendingMembership.targetGroupTabIndex >= (boundaryGroup?.tabIds.length ?? 0)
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
    boundaryTargetGroupTabIndex >= (boundaryGroup?.tabIds.length ?? 0)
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
    boundaryTargetGroupTabIndex >= Math.max(0, (boundaryGroup?.tabIds.length ?? 0) - input.draggedTabIds.length)
  const pendingBottomBoundaryLine = input.pendingMembership?.targetGroupId && pendingGroupBoundary?.bottom !== null && pendingGroupBoundary?.bottom !== undefined
    ? pendingGroupBoundary.bottom - input.policy.bottomEntryCenterInsetPx
    : null
  const pendingBottomExitLine = pendingBottomBoundaryLine
  const topBoundaryLine = isTopBoundary && targetGroupBoundary?.top !== null && targetGroupBoundary?.top !== undefined
    ? targetGroupBoundary.top + input.policy.topEntryCenterInsetPx
    : null
  const bottomBoundaryLine = isBottomBoundary && targetGroupBoundary?.bottom !== null && targetGroupBoundary?.bottom !== undefined
    ? targetGroupBoundary.bottom - input.policy.bottomEntryCenterInsetPx
    : null
  const sameGroupBottomBoundaryLine = isSameGroupBottomBoundary && targetGroupBoundary?.bottom !== null && targetGroupBoundary?.bottom !== undefined
    ? targetGroupBoundary.bottom - input.policy.bottomEntryCenterInsetPx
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
    pendingBottomExitLine !== null &&
    input.geometry.projectedDraggedTabCenter >= targetGroupBoundary.top &&
    input.geometry.projectedDraggedTabCenter <= pendingBottomExitLine
  const shouldExitBottomMembership =
    input.sourceGroupId === null &&
    Boolean(input.pendingMembership?.targetGroupId) &&
    isPendingAtTargetGroupBottom &&
    pendingBottomExitLine !== null &&
    input.geometry.projectedDraggedTabCenter > pendingBottomExitLine &&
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
  const shouldRespectTopExitBand =
    input.direction === 'up' ||
    input.memory.lastExitedGroupId === effectiveRawDropTarget.targetGroup?.groupId
  const shouldExitSameGroupTopMembership =
    input.sourceGroupId !== null &&
    activePreviewOrigin === 'source' &&
    shouldRespectTopExitBand &&
    effectiveRawDropTarget.targetGroup?.groupId === input.sourceGroupId &&
    effectiveRawDropTarget.targetGroup.tabIndex === 0 &&
    targetGroupBoundary?.top !== null &&
    targetGroupBoundary?.top !== undefined &&
    input.geometry.projectedDraggedTabCenter < targetGroupBoundary.top + input.policy.topExitCenterInsetPx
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
    Boolean(effectiveRawDropTarget.targetGroup) &&
    sameGroupBottomBoundaryLine !== null &&
    input.geometry.projectedDraggedTabCenter > sameGroupBottomBoundaryLine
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
  let neutralReason: SidebarTabDragDecision['neutralReason'] = null
  if (
    shouldHoldCrossGroupNeutral ||
    shouldHoldExitedGroupNeutral ||
    shouldGateTopEntry ||
    shouldGateBottomEntry ||
    shouldGateSameGroupBottomEntry ||
    shouldExitBottomMembership ||
    shouldExitSameGroupTopMembership ||
    shouldExitSameGroupBottomMembership ||
    shouldExitTopPassThroughMembership
  ) {
    dropTarget = { ...effectiveRawDropTarget, targetGroup: null }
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
    memory.lastExitedGroupDirection = input.direction
  } else if (dropTarget.targetGroup || hasClearedExitedGroupInDirection) {
    memory.lastExitedGroupId = null
    memory.lastExitedGroupDirection = null
  }

  const previewState = createSidebarDragPreviewState({
    direction: input.direction,
    dropTarget,
    neutralReason,
    pendingMembership: input.pendingMembership,
    sourceGroupId: input.sourceGroupId,
    tabGroups: input.tabGroups,
  })

  return {
    ...dropTarget,
    memory,
    neutralReason,
    previewState,
    previewShape: dropTarget.targetGroup ? 'grouped' : 'normal',
  }
}
