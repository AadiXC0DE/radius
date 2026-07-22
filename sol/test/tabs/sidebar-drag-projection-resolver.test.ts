import assert from 'node:assert/strict'
import test from 'node:test'

import {
  resolveSidebarGroupEdgeBand,
  resolveSidebarTabDragProjection,
} from '../../src/renderer/features/tabs/lib/sidebar-drag-projection-resolver.ts'
import {
  prepareSidebarDragRuntime,
} from '../../src/renderer/features/tabs/lib/sidebar-drag-runtime.ts'
import type { TabGroup } from '../../src/renderer/features/tabs/groups/tab-groups.ts'

const SIDEBAR_DRAG_POLICY = {
  bottomEntryCenterInsetPx: -14,
  bottomExitCenterOffsetPx: -12,
  bottomReentryCenterInsetPx: 24,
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

test('group edge band classifies explicit group boundary zones', () => {
  assert.equal(resolveSidebarGroupEdgeBand({
    boundary: { bottom: 200, top: 100 },
    bottomEntryLine: 186,
    bottomExitLine: 188,
    pointerCenterY: 90,
    targetGroupId: 'group',
    targetGroupTabIndex: 0,
    topEntryLine: 82,
    topExitLine: 117,
  }), 'before-group')

  assert.equal(resolveSidebarGroupEdgeBand({
    boundary: { bottom: 200, top: 100 },
    bottomEntryLine: 186,
    bottomExitLine: 188,
    pointerCenterY: 110,
    targetGroupId: 'group',
    targetGroupTabIndex: 0,
    topEntryLine: 82,
    topExitLine: 117,
  }), 'exit-top')

  assert.equal(resolveSidebarGroupEdgeBand({
    boundary: { bottom: 200, top: 100 },
    bottomEntryLine: 186,
    bottomExitLine: 188,
    pointerCenterY: 205,
    targetGroupId: 'group',
    targetGroupTabIndex: 2,
    topEntryLine: 82,
    topExitLine: 117,
  }), 'after-group')

  assert.equal(resolveSidebarGroupEdgeBand({
    boundary: { bottom: 200, top: 100 },
    bottomEntryLine: 186,
    bottomExitLine: 188,
    pointerCenterY: 150,
    targetGroupId: null,
    targetGroupTabIndex: null,
    topEntryLine: 82,
    topExitLine: 117,
  }), 'outside')
})

test('normal placement is explicit when a group edge resolves outside', () => {
  const tabGroups = [
    group({ id: 'group', tabIds: [2, 3] }),
  ]
  const runtime = prepareSidebarDragRuntime({
    draggedTabIds: [1],
    tabGroups,
    tabs: [{ tabId: 1 }, { tabId: 2 }, { tabId: 3 }],
  })
  const resolution = resolveSidebarTabDragProjection({
    currentGroupId: null,
    currentGroupIndex: null,
    currentInsertIndex: 0,
    direction: 'down',
    draggedTabIds: [1],
    effectiveCurrentGroupId: null,
    effectiveCurrentGroupTabIndex: null,
    geometry: {
      groupBoundaries: new Map([['group', { bottom: 220, top: 100 }]]),
      projectedDraggedTabBottom: 240,
      projectedDraggedTabCenter: 222,
      projectedDraggedTabTop: 204,
    },
    leadingEdgeDropTarget: {
      orderIndex: 3,
      targetGroup: null,
    },
    lookup: runtime,
    memory: {
      lastExitedGroupDirection: null,
      lastExitedGroupId: null,
    },
    pendingMembership: null,
    policy: SIDEBAR_DRAG_POLICY,
    previousPendingGroupDrop: null,
    rawDropTarget: {
      orderIndex: 3,
      targetGroup: null,
    },
    sourceGroupId: null,
    sourceTabOrderIndex: null,
    tabGroups,
    tabId: 1,
    tabOrder: runtime.normalFrameTabIds,
  })

  assert.deepEqual(resolution.placement, { kind: 'normal', orderIndex: 3 })
  assert.equal(resolution.pendingGroupDrop.previewState?.kind, 'outside')
  assert.equal(resolution.projection.pendingGroupDrop?.previewState?.kind, 'outside')
})

test('resolver produces one projection for entering a normal group', () => {
  const tabGroups = [
    group({ id: 'group', tabIds: [2, 3] }),
  ]
  const runtime = prepareSidebarDragRuntime({
    draggedTabIds: [1],
    tabGroups,
    tabs: [{ tabId: 1 }, { tabId: 2 }, { tabId: 3 }, { tabId: 4 }],
  })
  const resolution = resolveSidebarTabDragProjection({
    currentGroupId: null,
    currentGroupIndex: null,
    currentInsertIndex: 0,
    direction: 'down',
    draggedTabIds: [1],
    effectiveCurrentGroupId: null,
    effectiveCurrentGroupTabIndex: null,
    geometry: {
      groupBoundaries: new Map([['group', { bottom: 220, top: 100 }]]),
      projectedDraggedTabBottom: 154,
      projectedDraggedTabCenter: 136,
      projectedDraggedTabTop: 118,
    },
    leadingEdgeDropTarget: {
      orderIndex: 1,
      targetGroup: { groupId: 'group', tabIndex: 0 },
    },
    lookup: runtime,
    memory: {
      lastExitedGroupDirection: null,
      lastExitedGroupId: null,
    },
    pendingMembership: null,
    policy: SIDEBAR_DRAG_POLICY,
    previousPendingGroupDrop: null,
    rawDropTarget: {
      orderIndex: 1,
      targetGroup: { groupId: 'group', tabIndex: 0 },
    },
    rawPlacementSlot: {
      band: 'inside-group-index',
      dropTarget: {
        orderIndex: 1,
        targetGroup: { groupId: 'group', tabIndex: 1 },
      },
      fromY: 118,
      key: 'group:group:1:1',
      placement: {
        groupId: 'group',
        kind: 'group',
        orderIndex: 1,
        tabIndex: 1,
      },
      region: {
        groupId: 'group',
        kind: 'inside-group-index',
        tabIndex: 1,
      },
      sampleY: 136,
      toY: 154,
    },
    sourceGroupId: null,
    sourceTabOrderIndex: null,
    tabGroups,
    tabId: 1,
    tabOrder: runtime.normalFrameTabIds,
  })

  assert.deepEqual(resolution.placement, {
    groupId: 'group',
    kind: 'group',
    orderIndex: 1,
    tabIndex: 1,
  })
  assert.equal(resolution.pendingGroupDrop.targetGroupId, 'group')
  assert.equal(resolution.pendingGroupDrop.targetGroupTabIndex, 1)
  assert.equal(resolution.pendingGroupDrop.previewState?.kind, 'insideGroup')
  assert.equal(resolution.edgeBand, 'inside-group-index')
  assert.equal(resolution.hapticKey, resolution.projection.hapticKey)
})
