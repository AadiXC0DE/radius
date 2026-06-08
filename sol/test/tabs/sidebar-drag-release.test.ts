import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createSidebarPendingDropProjection,
  createSidebarPinnedTabProjection,
} from '../../src/renderer/features/tabs/lib/sidebar-drag-projection.ts'
import {
  assertSidebarDragReleasePlanInvariant,
  resolveSidebarDragReleasePlan,
} from '../../src/renderer/features/tabs/lib/sidebar-drag-release.ts'
import type { SidebarPendingGroupDropProjection } from '../../src/renderer/features/tabs/lib/sidebar-pending-group-drop.ts'

function pendingDrop(
  options: Partial<SidebarPendingGroupDropProjection> = {},
): SidebarPendingGroupDropProjection {
  return {
    sourceGroupId: null,
    tabId: 1,
    tabIds: [1],
    targetGroupId: null,
    targetGroupTabIndex: null,
    targetOrderIndex: 0,
    targetRect: null,
    ...options,
  }
}

test('release plan commits the projected sidebar slot before pointer fallbacks', () => {
  const pendingGroupDrop = pendingDrop({
    targetOrderIndex: 3,
  })
  const projection = createSidebarPendingDropProjection({ pendingGroupDrop })
  const projectedPendingGroupDrop = projection.pendingGroupDrop

  assert.deepEqual(resolveSidebarDragReleasePlan({
    effectiveReleasedInPinnedDropZone: false,
    finalPinnedDropIndex: null,
    projection,
    releasePinnedGroupPendingDrop: null,
    shouldReorderPinnedTab: false,
    sourcePinned: false,
    stageAtRelease: 'reordering',
    tabId: 1,
    visitedPinnedDropSurface: false,
  }), {
    holdNormalRowsForPinnedHandoff: false,
    kind: 'sidebar-slot',
    pendingGroupDrop: projectedPendingGroupDrop,
    shouldUnpinSourcePinnedTab: false,
  })
})

test('release plan keeps standalone pinned projection ahead of stale pinned-group fallback', () => {
  const pendingGroupDrop = pendingDrop({
    targetGroupId: 'pinned-group',
    targetGroupTabIndex: 0,
    targetOrderIndex: 1,
  })

  assert.deepEqual(resolveSidebarDragReleasePlan({
    effectiveReleasedInPinnedDropZone: true,
    finalPinnedDropIndex: 2,
    projection: createSidebarPinnedTabProjection({ targetIndex: 2 }),
    releasePinnedGroupPendingDrop: pendingGroupDrop,
    shouldReorderPinnedTab: true,
    sourcePinned: false,
    stageAtRelease: 'reordering',
    tabId: 1,
    visitedPinnedDropSurface: true,
  }), {
    kind: 'pinned-tab',
    shouldPinTab: true,
    shouldReorderPinnedTab: false,
    shouldUnpinTab: false,
    targetIndex: 2,
  })
})

test('release plan commits a projected pinned group through the group path', () => {
  const pendingGroupDrop = pendingDrop({
    targetGroupId: 'pinned-group',
    targetGroupTabIndex: 0,
    targetOrderIndex: 1,
  })
  const projection = createSidebarPendingDropProjection({
    isPinnedGroupId: (groupId) => groupId === 'pinned-group',
    pendingGroupDrop,
  })

  assert.deepEqual(resolveSidebarDragReleasePlan({
    effectiveReleasedInPinnedDropZone: true,
    finalPinnedDropIndex: 2,
    projection,
    releasePinnedGroupPendingDrop: null,
    shouldReorderPinnedTab: true,
    sourcePinned: false,
    stageAtRelease: 'reordering',
    tabId: 1,
    visitedPinnedDropSurface: true,
  }), {
    kind: 'pinned-group',
    pendingGroupDrop: projection.pendingGroupDrop,
  })
})

test('release plan commits standalone pinned projection through the pinned path', () => {
  assert.deepEqual(resolveSidebarDragReleasePlan({
    effectiveReleasedInPinnedDropZone: true,
    finalPinnedDropIndex: 1,
    projection: createSidebarPinnedTabProjection({ targetIndex: 1 }),
    releasePinnedGroupPendingDrop: null,
    shouldReorderPinnedTab: false,
    sourcePinned: false,
    stageAtRelease: 'reordering',
    tabId: 1,
    visitedPinnedDropSurface: false,
  }), {
    kind: 'pinned-tab',
    shouldPinTab: true,
    shouldReorderPinnedTab: false,
    shouldUnpinTab: false,
    targetIndex: 1,
  })
})

test('release plan does not let pinned geometry override a normal projection', () => {
  const pendingGroupDrop = pendingDrop({
    targetOrderIndex: 2,
  })
  const projection = createSidebarPendingDropProjection({ pendingGroupDrop })

  assert.deepEqual(resolveSidebarDragReleasePlan({
    effectiveReleasedInPinnedDropZone: true,
    finalPinnedDropIndex: 0,
    projection,
    releasePinnedGroupPendingDrop: null,
    shouldReorderPinnedTab: true,
    sourcePinned: false,
    stageAtRelease: 'reordering',
    tabId: 1,
    visitedPinnedDropSurface: true,
  }), {
    holdNormalRowsForPinnedHandoff: true,
    kind: 'sidebar-slot',
    pendingGroupDrop: projection.pendingGroupDrop,
    shouldUnpinSourcePinnedTab: false,
  })
})

test('release plan commits projected normal placement even when source started pinned', () => {
  const pendingGroupDrop = pendingDrop({
    targetOrderIndex: 2,
  })
  const projection = createSidebarPendingDropProjection({ pendingGroupDrop })

  assert.deepEqual(resolveSidebarDragReleasePlan({
    effectiveReleasedInPinnedDropZone: false,
    finalPinnedDropIndex: null,
    projection,
    releasePinnedGroupPendingDrop: null,
    shouldReorderPinnedTab: false,
    sourcePinned: true,
    stageAtRelease: 'reordering',
    tabId: 1,
    visitedPinnedDropSurface: true,
  }), {
    holdNormalRowsForPinnedHandoff: true,
    kind: 'sidebar-slot',
    pendingGroupDrop: projection.pendingGroupDrop,
    shouldUnpinSourcePinnedTab: true,
  })
})

test('release invariant rejects commit plans that differ from projected placement', () => {
  const projection = createSidebarPendingDropProjection({
    pendingGroupDrop: pendingDrop({ targetOrderIndex: 2 }),
  })

  assert.throws(() => {
    assertSidebarDragReleasePlanInvariant({
      effectiveReleasedInPinnedDropZone: true,
      finalPinnedDropIndex: 0,
      projection,
      releasePinnedGroupPendingDrop: null,
      shouldReorderPinnedTab: true,
      sourcePinned: false,
      stageAtRelease: 'reordering',
      tabId: 1,
      visitedPinnedDropSurface: true,
    }, {
      kind: 'pinned-tab',
      shouldPinTab: true,
      shouldReorderPinnedTab: false,
      shouldUnpinTab: false,
      targetIndex: 0,
    })
  }, /must commit normal\/group placement through sidebar slot path/)
})

test('release plan preserves pinned handoff row hold for sidebar-slot cleanup', () => {
  assert.deepEqual(resolveSidebarDragReleasePlan({
    effectiveReleasedInPinnedDropZone: false,
    finalPinnedDropIndex: null,
    projection: null,
    releasePinnedGroupPendingDrop: null,
    shouldReorderPinnedTab: false,
    sourcePinned: false,
    stageAtRelease: 'reordering',
    tabId: 1,
    visitedPinnedDropSurface: true,
  }), {
    holdNormalRowsForPinnedHandoff: true,
    kind: 'sidebar-slot',
    pendingGroupDrop: null,
    shouldUnpinSourcePinnedTab: false,
  })
})
