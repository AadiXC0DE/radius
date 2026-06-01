import assert from 'node:assert/strict'
import test from 'node:test'

import {
  assertSidebarDragProjectionInvariant,
  assertSidebarRuntimeGroupBackgroundInvariant,
  createSidebarPendingDropProjection,
  createSidebarPinnedTabProjection,
  createSidebarTearoutProjection,
  resolveSidebarProjectionPendingGroupDrop,
  sidebarDragProjectionBackgroundGroupId,
  sidebarDragProjectionKey,
  sidebarDragProjectionPreviewShape,
} from '../../src/renderer/features/tabs/lib/sidebar-drag-projection.ts'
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

test('normal placement hides group background and commits through the derived adapter', () => {
  const projection = createSidebarPendingDropProjection({
    pendingGroupDrop: pendingDrop({
      sourceGroupId: 'source',
      targetOrderIndex: 3,
    }),
  })

  assert.deepEqual(projection.placement, { kind: 'normal', orderIndex: 3 })
  assert.equal(sidebarDragProjectionBackgroundGroupId(projection), null)
  assert.equal(sidebarDragProjectionPreviewShape(projection), 'normal')
  assert.equal(projection.fallbackReason, null)
  assert.equal(projection.pendingGroupDrop?.targetGroupId, null)
  assert.equal(projection.pendingGroupDrop?.targetOrderIndex, 3)
})

test('group placement is the only source for background and inside-group preview shape', () => {
  const projection = createSidebarPendingDropProjection({
    pendingGroupDrop: pendingDrop({
      targetGroupId: 'group',
      targetGroupTabIndex: 2,
      targetOrderIndex: 5,
    }),
  })

  assert.deepEqual(projection.placement, {
    groupId: 'group',
    kind: 'group',
    orderIndex: 5,
    tabIndex: 2,
  })
  assert.equal(sidebarDragProjectionBackgroundGroupId(projection), 'group')
  assert.equal(sidebarDragProjectionPreviewShape(projection), 'grouped')
  assert.equal(resolveSidebarProjectionPendingGroupDrop(projection, 1)?.targetGroupId, 'group')
})

test('pinned group placement is distinct from standalone pinned-tab placement', () => {
  const projection = createSidebarPendingDropProjection({
    isPinnedGroupId: (groupId) => groupId === 'pinned-group',
    pendingGroupDrop: pendingDrop({
      targetGroupId: 'pinned-group',
      targetGroupTabIndex: 1,
      targetOrderIndex: 2,
    }),
  })
  const pinnedTabProjection = createSidebarPinnedTabProjection({ targetIndex: 2 })

  assert.deepEqual(projection.placement, {
    groupId: 'pinned-group',
    kind: 'pinned-group',
    orderIndex: 2,
    tabIndex: 1,
  })
  assert.equal(sidebarDragProjectionBackgroundGroupId(projection), 'pinned-group')
  assert.deepEqual(pinnedTabProjection.placement, {
    index: 2,
    kind: 'pinned-tab',
  })
  assert.equal(sidebarDragProjectionBackgroundGroupId(pinnedTabProjection), null)
  assert.equal(sidebarDragProjectionPreviewShape(pinnedTabProjection), 'pinned')
})

test('outside placement has no hidden exiting-group semantic state', () => {
  const projection = createSidebarPendingDropProjection({
    pendingGroupDrop: pendingDrop({
      previewState: {
        direction: 'down',
        kind: 'exitingGroup',
        sourceGroupId: 'group',
        targetGroupId: 'group',
        targetGroupTabIndex: 3,
        targetOrderIndex: 6,
      },
      sourceGroupId: 'group',
      targetGroupId: null,
      targetGroupTabIndex: null,
      targetOrderIndex: 6,
    }),
  })

  assert.deepEqual(projection.placement, { kind: 'normal', orderIndex: 6 })
  assert.equal(sidebarDragProjectionBackgroundGroupId(projection), null)
  assert.equal(projection.pendingGroupDrop?.previewState?.kind, 'outside')
  assert.equal(sidebarDragProjectionKey(projection), 'normal:6')
})

test('tear-out projection has no sidebar adapter', () => {
  const projection = createSidebarTearoutProjection()

  assert.deepEqual(projection.placement, { kind: 'tearout' })
  assert.equal(projection.fallbackReason, 'tearout')
  assert.equal(projection.pendingGroupDrop, null)
  assert.equal(resolveSidebarProjectionPendingGroupDrop(projection, 1), null)
})

test('projection invariant rejects impossible placement and adapter combinations', () => {
  const projection = createSidebarPinnedTabProjection({ targetIndex: 1 })

  assert.throws(() => {
    assertSidebarDragProjectionInvariant({
      ...projection,
      pendingGroupDrop: pendingDrop({ targetOrderIndex: 1 }),
    })
  }, /Pinned-tab sidebar drag placement cannot own group preview state/)

  assert.throws(() => {
    assertSidebarDragProjectionInvariant({
      ...projection,
      hapticKey: 'group:group:0:1',
      pendingGroupDrop: null,
      placement: {
        groupId: 'group',
        kind: 'group',
        orderIndex: 1,
        tabIndex: 0,
      },
    })
  }, /background target diverged/)

  assert.throws(() => {
    assertSidebarDragProjectionInvariant({
      fallbackReason: null,
      hapticKey: 'normal:1',
      pendingGroupDrop: pendingDrop({
        previewState: {
          direction: 'down',
          kind: 'insideGroup',
          sourceGroupId: null,
          targetGroupId: 'group',
          targetGroupTabIndex: 0,
          targetOrderIndex: 1,
        },
        targetGroupId: null,
        targetGroupTabIndex: null,
        targetOrderIndex: 1,
      }),
      placement: { kind: 'normal', orderIndex: 1 },
      targetRect: null,
    })
  }, /must derive an outside preview adapter/)

  assert.throws(() => {
    assertSidebarDragProjectionInvariant({
      fallbackReason: null,
      hapticKey: 'group:group:0:1',
      pendingGroupDrop: pendingDrop({
        targetGroupId: 'other-group',
        targetGroupTabIndex: 0,
        targetOrderIndex: 1,
      }),
      placement: {
        groupId: 'group',
        kind: 'group',
        orderIndex: 1,
        tabIndex: 0,
      },
      targetRect: null,
    })
  }, /background target diverged/)
})

test('runtime group background invariant keeps background tied to placement', () => {
  assert.doesNotThrow(() => {
    assertSidebarRuntimeGroupBackgroundInvariant({
      backgroundGroupId: 'group',
      groupBackgroundHeights: new Map([['group', '120px']]),
    })
  })

  assert.throws(() => {
    assertSidebarRuntimeGroupBackgroundInvariant({
      backgroundGroupId: null,
      groupBackgroundHeights: new Map([['group', '120px']]),
    })
  }, /cannot exist without group placement/)

  assert.throws(() => {
    assertSidebarRuntimeGroupBackgroundInvariant({
      backgroundGroupId: 'group',
      groupBackgroundHeights: new Map([['other-group', '120px']]),
    })
  }, /must match placement group/)

  assert.throws(() => {
    assertSidebarRuntimeGroupBackgroundInvariant({
      backgroundGroupId: 'group',
      groupBackgroundHeights: new Map([
        ['group', '120px'],
        ['other-group', '90px'],
      ]),
    })
  }, /at most one group background/)
})
