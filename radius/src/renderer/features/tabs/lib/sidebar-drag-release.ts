import {
  resolveSidebarProjectionPendingGroupDrop,
  type SidebarDragProjection,
} from './sidebar-drag-projection.ts'
import type { SidebarPendingGroupDropProjection } from './sidebar-pending-group-drop.ts'

export type SidebarDragReleaseStage = 'lifting' | 'pressed' | 'reordering'

export type SidebarDragReleasePlan =
  | {
      kind: 'pinned-group'
      pendingGroupDrop: SidebarPendingGroupDropProjection
    }
  | {
      kind: 'pinned-tab'
      shouldPinTab: boolean
      shouldReorderPinnedTab: boolean
      shouldUnpinTab: boolean
      targetIndex: number | null
    }
  | {
      holdNormalRowsForPinnedHandoff: boolean
      kind: 'sidebar-slot'
      pendingGroupDrop: SidebarPendingGroupDropProjection | null
      shouldUnpinSourcePinnedTab: boolean
    }

export type SidebarDragReleasePlanInput = {
  effectiveReleasedInPinnedDropZone: boolean
  finalPinnedDropIndex: number | null
  projection: SidebarDragProjection | null
  releasePinnedGroupPendingDrop: SidebarPendingGroupDropProjection | null
  shouldReorderPinnedTab: boolean
  sourcePinned: boolean
  stageAtRelease: SidebarDragReleaseStage
  tabId: number
  visitedPinnedDropSurface: boolean
}

export function assertSidebarDragReleasePlanInvariant(
  input: SidebarDragReleasePlanInput,
  plan: SidebarDragReleasePlan,
) {
  const releaseIsActiveDrag = input.stageAtRelease !== 'pressed'
  const placement = input.projection?.placement ?? null
  if (!releaseIsActiveDrag || !placement || placement.kind === 'tearout') return

  const projectedPendingGroupDrop = resolveSidebarProjectionPendingGroupDrop(
    input.projection,
    input.tabId,
  )

  if (placement.kind === 'normal' || placement.kind === 'group') {
    if (plan.kind !== 'sidebar-slot') {
      throw new Error('Sidebar drag release plan must commit normal/group placement through sidebar slot path')
    }
    if (plan.pendingGroupDrop !== projectedPendingGroupDrop) {
      throw new Error('Sidebar drag release plan must commit the last projected sidebar placement')
    }
    if (plan.shouldUnpinSourcePinnedTab !== input.sourcePinned) {
      throw new Error('Sidebar drag release plan must unpin source pinned tabs moved to normal/group slots')
    }
    return
  }

  if (placement.kind === 'pinned-group') {
    if (plan.kind !== 'pinned-group') {
      throw new Error('Sidebar drag release plan must commit pinned-group placement through group path')
    }
    if (plan.pendingGroupDrop !== projectedPendingGroupDrop) {
      throw new Error('Sidebar drag release plan must commit the last projected pinned-group placement')
    }
    return
  }

  if (placement.kind === 'pinned-tab' && placement.index !== null) {
    if (plan.kind !== 'pinned-tab') {
      throw new Error('Sidebar drag release plan must commit pinned-tab placement through pinned path')
    }
    if (plan.targetIndex !== placement.index) {
      throw new Error('Sidebar drag release plan pinned target must match projected pinned placement')
    }
  }
}

function finalizeSidebarDragReleasePlan(
  input: SidebarDragReleasePlanInput,
  plan: SidebarDragReleasePlan,
): SidebarDragReleasePlan {
  if (import.meta.env?.DEV) {
    assertSidebarDragReleasePlanInvariant(input, plan)
  }
  return plan
}

export function resolveSidebarDragReleasePlan(input: SidebarDragReleasePlanInput): SidebarDragReleasePlan {
  const releaseIsActiveDrag = input.stageAtRelease !== 'pressed'
  const projectedPendingGroupDrop = resolveSidebarProjectionPendingGroupDrop(
    input.projection,
    input.tabId,
  )

  if (
    releaseIsActiveDrag &&
    input.projection?.placement.kind === 'pinned-group' &&
    projectedPendingGroupDrop
  ) {
    return finalizeSidebarDragReleasePlan(input, {
      kind: 'pinned-group',
      pendingGroupDrop: projectedPendingGroupDrop,
    })
  }

  if (
    releaseIsActiveDrag &&
    (input.projection?.placement.kind === 'normal' ||
      input.projection?.placement.kind === 'group' ||
      input.projection?.placement.kind === 'pinned-group') &&
    projectedPendingGroupDrop
  ) {
    return finalizeSidebarDragReleasePlan(input, {
      holdNormalRowsForPinnedHandoff: input.visitedPinnedDropSurface,
      kind: 'sidebar-slot',
      pendingGroupDrop: projectedPendingGroupDrop,
      shouldUnpinSourcePinnedTab: input.sourcePinned,
    })
  }

  if (
    releaseIsActiveDrag &&
    input.projection?.placement.kind === 'pinned-tab' &&
    input.projection.placement.index !== null
  ) {
    return finalizeSidebarDragReleasePlan(input, {
      kind: 'pinned-tab',
      shouldPinTab: !input.sourcePinned,
      shouldReorderPinnedTab: input.sourcePinned,
      shouldUnpinTab: false,
      targetIndex: input.projection.placement.index,
    })
  }

  if (releaseIsActiveDrag && input.releasePinnedGroupPendingDrop) {
    return finalizeSidebarDragReleasePlan(input, {
      kind: 'pinned-group',
      pendingGroupDrop: input.releasePinnedGroupPendingDrop,
    })
  }

  const shouldPinTab =
    !input.sourcePinned &&
    releaseIsActiveDrag &&
    input.effectiveReleasedInPinnedDropZone
  const shouldUnpinTab =
    input.sourcePinned &&
    releaseIsActiveDrag &&
    !input.effectiveReleasedInPinnedDropZone

  if (shouldPinTab || shouldUnpinTab || input.shouldReorderPinnedTab) {
    return finalizeSidebarDragReleasePlan(input, {
      kind: 'pinned-tab',
      shouldPinTab,
      shouldReorderPinnedTab: input.shouldReorderPinnedTab,
      shouldUnpinTab,
      targetIndex: input.finalPinnedDropIndex,
    })
  }

  return finalizeSidebarDragReleasePlan(input, {
    holdNormalRowsForPinnedHandoff: input.visitedPinnedDropSurface && releaseIsActiveDrag,
    kind: 'sidebar-slot',
    pendingGroupDrop: projectedPendingGroupDrop,
    shouldUnpinSourcePinnedTab: false,
  })
}
