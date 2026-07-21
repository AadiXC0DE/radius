import assert from 'node:assert/strict'
import test from 'node:test'

import type { TabGroup } from '../../src/renderer/features/tabs/groups/tab-groups.ts'
import {
  resolveSidebarDragPlacementDecision,
} from '../../src/renderer/features/tabs/lib/sidebar-drag-placement-reducer.ts'
import type {
  PreparedSidebarDragPlacementSlot,
  SidebarDragPlacement,
  SidebarDragPlacementSlotRegion,
} from '../../src/renderer/features/tabs/lib/sidebar-drag-placement.ts'
import type {
  SidebarDropTarget,
  SidebarPendingGroupDrop,
} from '../../src/renderer/features/tabs/lib/sidebar-drag-model.ts'
import {
  prepareSidebarDragRuntime,
} from '../../src/renderer/features/tabs/lib/sidebar-drag-runtime.ts'

const SIDEBAR_DRAG_POLICY = {
  bottomEntryCenterInsetPx: -14,
  bottomExitCenterOffsetPx: -12,
  topEntryCenterInsetPx: -18,
  topExitCenterInsetPx: 17,
  topPassThroughExitCenterInsetPx: 17,
  topReentryCenterInsetPx: 29,
}

function group(options: Partial<TabGroup> & { id: string; tabIds: number[] }): TabGroup {
  return {
    collapsed: false,
    createdAt: 0,
    name: options.id,
    ...options,
  }
}

function placementSlot(
  dropTarget: SidebarDropTarget,
  placement: SidebarDragPlacement,
  band: PreparedSidebarDragPlacementSlot['band'] = placement.kind === 'group' ? 'inside-group-index' : 'outside',
): PreparedSidebarDragPlacementSlot {
  const region: SidebarDragPlacementSlotRegion =
    placement.kind === 'group' || placement.kind === 'pinned-group'
      ? band === 'group-title'
        ? {
            groupId: placement.groupId,
            kind: 'group-header',
          }
        : {
            groupId: placement.groupId,
            kind: 'inside-group-index',
            tabIndex: placement.tabIndex,
          }
      : { kind: 'outside' }
  return {
    band,
    dropTarget,
    fromY: Number.NEGATIVE_INFINITY,
    key: 'test-slot',
    placement,
    region,
    sampleY: 0,
    toY: Number.POSITIVE_INFINITY,
  }
}

test('placement reducer resolves normal slots without producing preview-state semantics', () => {
  const tabGroups: TabGroup[] = []
  const runtime = prepareSidebarDragRuntime({
    draggedTabIds: [1],
    tabGroups,
    tabs: [{ tabId: 1 }, { tabId: 2 }, { tabId: 3 }],
  })
  const normalSlot = placementSlot(
    { orderIndex: 2, targetGroup: null },
    { kind: 'normal', orderIndex: 2 },
  )

  const decision = resolveSidebarDragPlacementDecision({
    currentGroupId: null,
    direction: 'down',
    draggedTabIds: [1],
    geometry: {
      groupBoundaries: new Map(),
      projectedDraggedTabBottom: 120,
      projectedDraggedTabCenter: 100,
      projectedDraggedTabTop: 80,
    },
    leadingEdgePlacementSlot: normalSlot,
    lookup: runtime,
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: null,
    policy: SIDEBAR_DRAG_POLICY,
    rawPlacementSlot: normalSlot,
    sourceGroupId: null,
    tabGroups,
    tabOrder: runtime.normalFrameTabIds,
  })

  assert.deepEqual(decision.placement, { kind: 'normal', orderIndex: 2 })
  assert.equal(decision.neutralReason, null)
  assert.equal('previewState' in decision, false)
})

test('placement reducer gates group top entry into a normal placement', () => {
  const tabGroups = [
    group({ id: 'g', tabIds: [2, 3] }),
  ]
  const runtime = prepareSidebarDragRuntime({
    draggedTabIds: [1],
    tabGroups,
    tabs: [{ tabId: 1 }, { tabId: 2 }, { tabId: 3 }],
  })
  const groupSlot = placementSlot(
    { orderIndex: 0, targetGroup: { groupId: 'g', tabIndex: 0 } },
    { groupId: 'g', kind: 'group', orderIndex: 0, tabIndex: 0 },
    'group-title',
  )

  const decision = resolveSidebarDragPlacementDecision({
    currentGroupId: null,
    direction: 'down',
    draggedTabIds: [1],
    geometry: {
      groupBoundaries: new Map([['g', { bottom: 220, top: 100 }]]),
      projectedDraggedTabBottom: 98,
      projectedDraggedTabCenter: 80,
      projectedDraggedTabTop: 62,
    },
    leadingEdgePlacementSlot: groupSlot,
    lookup: runtime,
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: null,
    policy: SIDEBAR_DRAG_POLICY,
    rawPlacementSlot: groupSlot,
    sourceGroupId: null,
    tabGroups,
    tabOrder: runtime.normalFrameTabIds,
  })

  assert.deepEqual(decision.placement, { kind: 'normal', orderIndex: 0 })
  assert.equal(decision.neutralReason, 'exited-group')
})

test('placement reducer records bottom-exit memory when leaving a pending group', () => {
  const tabGroups = [
    group({ id: 'g', tabIds: [2, 3] }),
  ]
  const runtime = prepareSidebarDragRuntime({
    draggedTabIds: [1],
    tabGroups,
    tabs: [{ tabId: 1 }, { tabId: 2 }, { tabId: 3 }, { tabId: 4 }],
  })
  const outsideSlot = placementSlot(
    { orderIndex: 3, targetGroup: null },
    { kind: 'normal', orderIndex: 3 },
  )

  const decision = resolveSidebarDragPlacementDecision({
    currentGroupId: null,
    direction: 'down',
    draggedTabIds: [1],
    geometry: {
      groupBoundaries: new Map([['g', { bottom: 200, top: 100 }]]),
      projectedDraggedTabBottom: 212,
      projectedDraggedTabCenter: 190,
      projectedDraggedTabTop: 178,
    },
    leadingEdgePlacementSlot: outsideSlot,
    lookup: runtime,
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: {
      sourceGroupId: null,
      tabId: 1,
      tabIds: [1],
      targetGroupId: 'g',
      targetGroupTabIndex: 2,
      targetOrderIndex: 2,
    },
    policy: SIDEBAR_DRAG_POLICY,
    rawPlacementSlot: outsideSlot,
    sourceGroupId: null,
    tabGroups,
    tabOrder: runtime.normalFrameTabIds,
  })

  assert.deepEqual(decision.placement, { kind: 'normal', orderIndex: 3 })
  assert.equal(decision.neutralReason, 'exited-group')
  assert.deepEqual(decision.memory, {
    lastExitedGroupDirection: 'down',
    lastExitedGroupId: 'g',
  })
})

test('placement reducer preserves pending membership while boundary hysteresis is held', () => {
  const tabGroups = [group({ id: 'g', tabIds: [2, 3] })]
  const runtime = prepareSidebarDragRuntime({
    draggedTabIds: [1],
    tabGroups,
    tabs: [{ tabId: 1 }, { tabId: 2 }, { tabId: 3 }, { tabId: 4 }],
  })
  const pendingDropTarget = {
    orderIndex: 2,
    targetGroup: { groupId: 'g', tabIndex: 2 },
  }
  const pendingSlot = placementSlot(
    pendingDropTarget,
    { groupId: 'g', kind: 'group', orderIndex: 2, tabIndex: 2 },
  )
  const pendingMembership: SidebarPendingGroupDrop = {
    sourceGroupId: null,
    tabId: 1,
    tabIds: [1],
    targetGroupId: 'g',
    targetGroupTabIndex: 2,
    targetOrderIndex: 2,
  }

  const decision = resolveSidebarDragPlacementDecision({
    currentGroupId: null,
    direction: 'down',
    draggedTabIds: [1],
    geometry: {
      groupBoundaries: new Map([['g', { bottom: 200, top: 100 }]]),
      projectedDraggedTabBottom: 230,
      projectedDraggedTabCenter: 213,
      projectedDraggedTabTop: 196,
    },
    holdPendingMembershipBoundary: true,
    leadingEdgePlacementSlot: pendingSlot,
    lookup: runtime,
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership,
    policy: SIDEBAR_DRAG_POLICY,
    rawPlacementSlot: pendingSlot,
    sourceGroupId: null,
    tabGroups,
    tabOrder: runtime.normalFrameTabIds,
  })

  assert.deepEqual(decision.dropTarget, pendingDropTarget)
  assert.deepEqual(decision.placement, {
    groupId: 'g',
    kind: 'group',
    orderIndex: 2,
    tabIndex: 2,
  })
  assert.deepEqual(decision.memory, {
    lastExitedGroupDirection: null,
    lastExitedGroupId: null,
  })
})

test('external upward group entry keeps the center-based slot after the final tab', () => {
  const tabGroups = [group({ id: 'g', tabIds: [2, 3, 4] })]
  const runtime = prepareSidebarDragRuntime({
    draggedTabIds: [1],
    tabGroups,
    tabs: [{ tabId: 2 }, { tabId: 3 }, { tabId: 4 }, { tabId: 1 }, { tabId: 5 }],
  })
  const centerSlot = placementSlot(
    { orderIndex: 3, targetGroup: { groupId: 'g', tabIndex: 3 } },
    { groupId: 'g', kind: 'group', orderIndex: 3, tabIndex: 3 },
  )
  const upwardLeadingEdgeSlot = placementSlot(
    { orderIndex: 2, targetGroup: { groupId: 'g', tabIndex: 2 } },
    { groupId: 'g', kind: 'group', orderIndex: 2, tabIndex: 2 },
  )

  const decision = resolveSidebarDragPlacementDecision({
    currentGroupId: null,
    direction: 'up',
    draggedTabIds: [1],
    geometry: {
      groupBoundaries: new Map([['g', { bottom: 523, top: 375 }]]),
      projectedDraggedTabBottom: 544.765625,
      projectedDraggedTabCenter: 527.765625,
      projectedDraggedTabTop: 510.765625,
    },
    leadingEdgePlacementSlot: upwardLeadingEdgeSlot,
    lookup: runtime,
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: {
      sourceGroupId: null,
      tabId: 1,
      tabIds: [1],
      targetGroupId: 'g',
      targetGroupTabIndex: 3,
      targetOrderIndex: 3,
    },
    policy: SIDEBAR_DRAG_POLICY,
    rawPlacementSlot: centerSlot,
    sourceGroupId: null,
    tabGroups,
    tabOrder: runtime.normalFrameTabIds,
  })

  assert.deepEqual(decision.dropTarget, {
    orderIndex: 3,
    targetGroup: { groupId: 'g', tabIndex: 3 },
  })
  assert.deepEqual(decision.placement, {
    groupId: 'g',
    kind: 'group',
    orderIndex: 3,
    tabIndex: 3,
  })
})

test('source-group top exit latches across a one-pixel reversal until the reentry line', () => {
  const tabGroups = [group({ id: 'g', tabIds: [1, 2] })]
  const runtime = prepareSidebarDragRuntime({
    draggedTabIds: [1],
    tabGroups,
    tabs: [{ tabId: 1 }, { tabId: 2 }, { tabId: 3 }],
  })
  const outsideSlot = placementSlot(
    { orderIndex: 0, targetGroup: null },
    { kind: 'normal', orderIndex: 0 },
  )
  const groupSlot = placementSlot(
    { orderIndex: 0, targetGroup: { groupId: 'g', tabIndex: 0 } },
    { groupId: 'g', kind: 'group', orderIndex: 0, tabIndex: 0 },
    'group-title',
  )
  const boundary = new Map([['g', { bottom: 220, top: 100 }]])
  const sourcePending: SidebarPendingGroupDrop = {
    sourceGroupId: 'g',
    tabId: 1,
    tabIds: [1],
    targetGroupId: 'g',
    targetGroupTabIndex: 0,
    targetOrderIndex: 0,
  }

  const exited = resolveSidebarDragPlacementDecision({
    currentGroupId: 'g',
    direction: 'down',
    draggedTabIds: [1],
    geometry: {
      groupBoundaries: boundary,
      projectedDraggedTabBottom: 133,
      projectedDraggedTabCenter: 116,
      projectedDraggedTabTop: 99,
    },
    leadingEdgePlacementSlot: outsideSlot,
    lookup: runtime,
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: sourcePending,
    policy: SIDEBAR_DRAG_POLICY,
    rawPlacementSlot: outsideSlot,
    sourceGroupId: 'g',
    tabGroups,
    tabOrder: runtime.normalFrameTabIds,
  })
  assert.deepEqual(exited.placement, { kind: 'normal', orderIndex: 0 })
  assert.deepEqual(exited.memory, {
    lastExitedGroupDirection: 'up',
    lastExitedGroupId: 'g',
  })

  const held = resolveSidebarDragPlacementDecision({
    currentGroupId: 'g',
    direction: 'down',
    draggedTabIds: [1],
    geometry: {
      groupBoundaries: boundary,
      projectedDraggedTabBottom: 135,
      projectedDraggedTabCenter: 118,
      projectedDraggedTabTop: 101,
    },
    leadingEdgePlacementSlot: groupSlot,
    lookup: runtime,
    memory: exited.memory,
    pendingMembership: {
      ...sourcePending,
      targetGroupId: null,
      targetGroupTabIndex: null,
    },
    policy: SIDEBAR_DRAG_POLICY,
    rawPlacementSlot: groupSlot,
    sourceGroupId: 'g',
    tabGroups,
    tabOrder: runtime.normalFrameTabIds,
  })
  assert.deepEqual(held.placement, { kind: 'normal', orderIndex: 0 })
  assert.equal(held.memory.lastExitedGroupId, 'g')

  const reentered = resolveSidebarDragPlacementDecision({
    currentGroupId: 'g',
    direction: 'down',
    draggedTabIds: [1],
    geometry: {
      groupBoundaries: boundary,
      projectedDraggedTabBottom: 147,
      projectedDraggedTabCenter: 130,
      projectedDraggedTabTop: 113,
    },
    leadingEdgePlacementSlot: groupSlot,
    lookup: runtime,
    memory: held.memory,
    pendingMembership: {
      ...sourcePending,
      targetGroupId: null,
      targetGroupTabIndex: null,
    },
    policy: SIDEBAR_DRAG_POLICY,
    rawPlacementSlot: groupSlot,
    sourceGroupId: 'g',
    tabGroups,
    tabOrder: runtime.normalFrameTabIds,
  })
  assert.deepEqual(reentered.placement, {
    groupId: 'g',
    kind: 'group',
    orderIndex: 0,
    tabIndex: 0,
  })
  assert.equal(reentered.memory.lastExitedGroupId, null)
})
