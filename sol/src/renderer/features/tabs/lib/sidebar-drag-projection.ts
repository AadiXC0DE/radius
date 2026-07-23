import {
  sidebarDragPlacementBackgroundGroupId,
  sidebarDragPlacementFromDropTarget,
  sidebarDragPlacementKey,
  sidebarDragPlacementPreviewShape,
  sidebarDragPlacementToPendingGroupDrop,
  type SidebarDragPlacement,
  type SidebarDragPlacementRect,
} from './sidebar-drag-placement.ts'
import type { SidebarPendingGroupDropProjection } from './sidebar-pending-group-drop.ts'

export type SidebarDragProjectionFallbackReason =
  | 'structural'
  | 'tearout'
  | null

export type SidebarDragProjection = {
  fallbackReason: SidebarDragProjectionFallbackReason
  hapticKey: string
  pendingGroupDrop: SidebarPendingGroupDropProjection | null
  placement: SidebarDragPlacement
  targetRect: SidebarDragPlacementRect
}

export function createSidebarPlacementProjection(input: {
  fallbackReason?: SidebarDragProjectionFallbackReason
  pendingGroupDrop: SidebarPendingGroupDropProjection | null
  placement: SidebarDragPlacement
  targetRect?: SidebarDragPlacementRect
}): SidebarDragProjection {
  const projection: SidebarDragProjection = {
    fallbackReason: input.fallbackReason ?? (
      input.pendingGroupDrop?.requiresStructuralProjection ? 'structural' : null
    ),
    hapticKey: sidebarDragPlacementKey(input.placement),
    pendingGroupDrop: input.pendingGroupDrop,
    placement: input.placement,
    targetRect: input.targetRect ?? input.pendingGroupDrop?.targetRect ?? null,
  }
  if (import.meta.env?.DEV) {
    assertSidebarDragProjectionInvariant(projection)
  }
  return projection
}

export function createSidebarPendingDropProjection(input: {
  direction?: 'down' | 'up'
  isPinnedGroupId?: (groupId: string) => boolean
  pendingGroupDrop: SidebarPendingGroupDropProjection
}): SidebarDragProjection {
  const placement = sidebarDragPlacementFromDropTarget({
    dropTarget: {
      orderIndex: input.pendingGroupDrop.targetOrderIndex,
      targetGroup: input.pendingGroupDrop.targetGroupId
        ? {
            groupId: input.pendingGroupDrop.targetGroupId,
            tabIndex: input.pendingGroupDrop.targetGroupTabIndex ?? undefined,
          }
        : null,
    },
    isPinnedGroupId: input.isPinnedGroupId,
  })
  const pendingGroupDrop =
    sidebarDragPlacementToPendingGroupDrop({
      direction: input.direction ?? input.pendingGroupDrop.previewState?.direction ?? 'down',
      placement,
      requiresStructuralProjection: input.pendingGroupDrop.requiresStructuralProjection,
      sourceGroupId: input.pendingGroupDrop.sourceGroupId,
      sourceGroupPlaceholderSide: input.pendingGroupDrop.sourceGroupPlaceholderSide,
      tabId: input.pendingGroupDrop.tabId,
      tabIds: input.pendingGroupDrop.tabIds ?? [input.pendingGroupDrop.tabId],
      targetRect: input.pendingGroupDrop.targetRect ?? null,
    }) ?? input.pendingGroupDrop
  return createSidebarPlacementProjection({ pendingGroupDrop, placement })
}

export function createSidebarPinnedTabProjection(input: {
  targetIndex: number | null
}): SidebarDragProjection {
  return createSidebarPlacementProjection({
    pendingGroupDrop: null,
    placement: {
      index: input.targetIndex,
      kind: 'pinned-tab',
    },
  })
}

export function createSidebarTearoutProjection(): SidebarDragProjection {
  return createSidebarPlacementProjection({
    fallbackReason: 'tearout',
    pendingGroupDrop: null,
    placement: { kind: 'tearout' },
  })
}

export function resolveSidebarProjectionPendingGroupDrop(
  projection: SidebarDragProjection | null,
  tabId: number,
): SidebarPendingGroupDropProjection | null {
  const pendingGroupDrop = projection?.pendingGroupDrop ?? null
  return pendingGroupDrop?.tabId === tabId ? pendingGroupDrop : null
}

export function sidebarDragProjectionKey(projection: SidebarDragProjection | null): string {
  return sidebarDragPlacementKey(projection?.placement ?? null)
}

export function sidebarDragProjectionPreviewShape(
  projection: SidebarDragProjection | null,
) {
  return sidebarDragPlacementPreviewShape(projection?.placement ?? null)
}

export function sidebarDragProjectionBackgroundGroupId(
  projection: SidebarDragProjection | null,
) {
  return sidebarDragPlacementBackgroundGroupId(projection?.placement ?? null)
}

export function assertSidebarDragProjectionInvariant(
  projection: SidebarDragProjection | null,
) {
  if (!projection) return

  if (projection.hapticKey !== sidebarDragPlacementKey(projection.placement)) {
    throw new Error('Sidebar drag projection haptic key must be derived from placement')
  }

  if (projection.placement.kind === 'tearout') {
    if (projection.pendingGroupDrop) {
      throw new Error('Tear-out sidebar drag placement cannot own group preview state')
    }
    if (projection.fallbackReason !== 'tearout') {
      throw new Error('Tear-out sidebar drag placement must carry tearout fallback reason')
    }
  }

  if (projection.placement.kind === 'pinned-tab') {
    if (projection.pendingGroupDrop) {
      throw new Error('Pinned-tab sidebar drag placement cannot own group preview state')
    }
  }

  const backgroundGroupId = sidebarDragProjectionBackgroundGroupId(projection)
  const pendingTargetGroupId = projection.pendingGroupDrop?.targetGroupId ?? null
  if (pendingTargetGroupId !== backgroundGroupId) {
    throw new Error('Sidebar drag placement and pending group background target diverged')
  }

  if (
    projection.placement.kind === 'normal' &&
    backgroundGroupId !== null
  ) {
    throw new Error('Normal sidebar drag placement cannot show a target group background')
  }

  if (projection.placement.kind === 'group' || projection.placement.kind === 'pinned-group') {
    if (!projection.pendingGroupDrop) {
      throw new Error('Group sidebar drag placement must carry a derived pending-drop adapter')
    }
    if (projection.pendingGroupDrop.targetGroupId !== projection.placement.groupId) {
      throw new Error('Sidebar drag placement and pending group target diverged')
    }
    if ((projection.pendingGroupDrop.targetGroupTabIndex ?? 0) !== projection.placement.tabIndex) {
      throw new Error('Sidebar drag placement tab index and pending group target index diverged')
    }
    if (projection.pendingGroupDrop.targetOrderIndex !== projection.placement.orderIndex) {
      throw new Error('Sidebar drag placement order index and pending group target index diverged')
    }
    if (projection.pendingGroupDrop.previewState?.kind !== 'insideGroup') {
      throw new Error('Group sidebar drag placement must derive an inside-group preview adapter')
    }
  }

  if (projection.placement.kind === 'normal') {
    if (!projection.pendingGroupDrop || projection.pendingGroupDrop.targetGroupId !== null) {
      throw new Error('Normal sidebar drag placement must carry an ungrouped pending-drop adapter')
    }
    if (projection.pendingGroupDrop.targetOrderIndex !== projection.placement.orderIndex) {
      throw new Error('Normal sidebar drag placement and pending-drop target index diverged')
    }
    if (projection.pendingGroupDrop.previewState?.kind !== 'outside') {
      throw new Error('Normal sidebar drag placement must derive an outside preview adapter')
    }
  }

  if (projection.pendingGroupDrop) {
    const tabIds = projection.pendingGroupDrop.tabIds ?? [projection.pendingGroupDrop.tabId]
    if (!tabIds.includes(projection.pendingGroupDrop.tabId)) {
      throw new Error('Sidebar pending-drop adapter must include its primary dragged tab id')
    }
  }
}

/**
 * DEV parity invariant for projected group-drop slots, multi-leaf included:
 * while a pending drop targets a group, every projected slot that carries a
 * dragged tab id must be a group-tab slot of the target group made up of
 * dragged tab ids only. This is what guarantees the preview gap opens inside
 * the group, the origin slot holds only residual leaves, and the landing row
 * carries the whole dragged block (split rows stay atomic; a partially
 * dragged split has been split into residual + dragged entries upstream).
 */
export function assertSidebarPendingDropProjectedSlotsInvariant<TabEntry>(input: {
  getEntryTabIds: (entry: TabEntry) => readonly number[]
  pendingGroupDrop: Pick<
    SidebarPendingGroupDropProjection,
    'tabId' | 'tabIds' | 'targetGroupId'
  > | null
  slots: readonly {
    entry?: TabEntry
    group?: { id: string }
    kind: string
  }[]
}) {
  const pending = input.pendingGroupDrop
  if (!pending?.targetGroupId) return
  const draggedTabIds = new Set(pending.tabIds ?? [pending.tabId])

  for (const slot of input.slots) {
    if (!slot.entry) continue
    const slotTabIds = input.getEntryTabIds(slot.entry)
    if (!slotTabIds.some((tabId) => draggedTabIds.has(tabId))) continue
    if (slot.kind !== 'group-tab-slot' || slot.group?.id !== pending.targetGroupId) {
      throw new Error(
        'Sidebar pending group drop must project every dragged leaf into the target group',
      )
    }
    if (!slotTabIds.every((tabId) => draggedTabIds.has(tabId))) {
      throw new Error(
        'Sidebar pending group drop landing slot must carry only dragged leaves',
      )
    }
  }
}

export function assertSidebarRuntimeGroupBackgroundInvariant(input: {
  backgroundGroupId: string | null
  groupBackgroundHeights: ReadonlyMap<string, string>
}) {
  if (input.groupBackgroundHeights.size > 1) {
    throw new Error('Sidebar drag runtime can show at most one group background')
  }
  if (!input.backgroundGroupId && input.groupBackgroundHeights.size > 0) {
    throw new Error('Sidebar drag runtime background height cannot exist without group placement')
  }
  for (const groupId of input.groupBackgroundHeights.keys()) {
    if (groupId !== input.backgroundGroupId) {
      throw new Error('Sidebar drag runtime background height must match placement group')
    }
  }
  if (input.backgroundGroupId && !input.groupBackgroundHeights.has(input.backgroundGroupId)) {
    throw new Error('Sidebar drag runtime group placement must provide a background height')
  }
}
