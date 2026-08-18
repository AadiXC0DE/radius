import assert from 'node:assert/strict'
import test from 'node:test'

import {
  resolveSidebarPendingGroupDropSuppressedGroupId,
  resolveSidebarPendingGroupDropVisualGroupId,
  resolveSidebarPendingDropRequiresStructuralProjection,
  shouldUseTransformOnlySidebarPendingDrop,
  type SidebarPendingGroupDropProjection,
} from '../../src/renderer/features/tabs/lib/sidebar-pending-group-drop.ts'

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

test('ungrouped same-scope reorder remains transform-only eligible', () => {
  assert.equal(
    shouldUseTransformOnlySidebarPendingDrop({
      pendingDraggedEntryInNormalLayout: true,
      pendingDropTargetsNormalArea: true,
      pendingGroupDrop: pendingDrop({
        sourceGroupId: null,
        targetGroupId: null,
      }),
    }),
    true,
  )
})

test('group boundary drags keep structural projection after exiting back outside', () => {
  const enteredGroup = pendingDrop({
    requiresStructuralProjection: resolveSidebarPendingDropRequiresStructuralProjection({
      previousPendingGroupDrop: null,
      sourceGroupId: null,
      targetGroupId: 'G1',
    }),
    targetGroupId: 'G1',
    targetGroupTabIndex: 0,
  })

  assert.equal(enteredGroup.requiresStructuralProjection, true)
  assert.equal(
    resolveSidebarPendingDropRequiresStructuralProjection({
      previousPendingGroupDrop: enteredGroup,
      sourceGroupId: null,
      targetGroupId: null,
    }),
    true,
  )
  assert.equal(
    shouldUseTransformOnlySidebarPendingDrop({
      pendingDraggedEntryInNormalLayout: true,
      pendingDropTargetsNormalArea: true,
      pendingGroupDrop: pendingDrop({
        requiresStructuralProjection: true,
        sourceGroupId: null,
        targetGroupId: null,
        targetOrderIndex: 3,
      }),
    }),
    false,
  )
})

test('same-group reorder stays transform-only but exiting the source group is structural', () => {
  assert.equal(
    resolveSidebarPendingDropRequiresStructuralProjection({
      previousPendingGroupDrop: null,
      sourceGroupId: 'G1',
      targetGroupId: 'G1',
    }),
    false,
  )
  assert.equal(
    resolveSidebarPendingDropRequiresStructuralProjection({
      previousPendingGroupDrop: pendingDrop({
        sourceGroupId: 'G1',
        targetGroupId: 'G1',
      }),
      sourceGroupId: 'G1',
      targetGroupId: null,
    }),
    true,
  )
})

test('pending group visual id follows transform-only group preview states', () => {
  assert.equal(
    resolveSidebarPendingGroupDropVisualGroupId(pendingDrop({
      previewState: {
        direction: 'down',
        kind: 'insideGroup',
        sourceGroupId: null,
        targetGroupId: 'G1',
        targetGroupTabIndex: 1,
        targetOrderIndex: 2,
      },
      targetGroupId: 'G1',
      targetGroupTabIndex: 1,
      targetOrderIndex: 2,
    })),
    'G1',
  )
  assert.equal(
    resolveSidebarPendingGroupDropVisualGroupId(pendingDrop({
      previewState: {
        direction: 'down',
        kind: 'exitingGroup',
        sourceGroupId: null,
        targetGroupId: 'G1',
        targetGroupTabIndex: 3,
        targetOrderIndex: 4,
      },
      targetGroupId: null,
      targetGroupTabIndex: null,
      targetOrderIndex: 4,
    })),
    'G1',
  )
  assert.equal(
    resolveSidebarPendingGroupDropVisualGroupId(pendingDrop({
      previewState: {
        direction: 'down',
        kind: 'outside',
        sourceGroupId: null,
        targetGroupId: null,
        targetGroupTabIndex: null,
        targetOrderIndex: 5,
      },
      targetGroupId: 'G1',
      targetGroupTabIndex: 2,
      targetOrderIndex: 5,
    })),
    null,
  )
})

test('source group exits suppress the source background instead of showing it', () => {
  const exitingSourceGroup = pendingDrop({
    previewState: {
      direction: 'down',
      kind: 'exitingGroup',
      sourceGroupId: 'G1',
      targetGroupId: 'G1',
      targetGroupTabIndex: 2,
      targetOrderIndex: 3,
    },
    sourceGroupId: 'G1',
    targetGroupId: null,
    targetGroupTabIndex: null,
    targetOrderIndex: 3,
  })
  const sameGroupReorder = pendingDrop({
    previewState: {
      direction: 'down',
      kind: 'insideGroup',
      sourceGroupId: 'G1',
      targetGroupId: 'G1',
      targetGroupTabIndex: 1,
      targetOrderIndex: 2,
    },
    sourceGroupId: 'G1',
    targetGroupId: 'G1',
    targetGroupTabIndex: 1,
    targetOrderIndex: 2,
  })

  assert.equal(resolveSidebarPendingGroupDropVisualGroupId(exitingSourceGroup), null)
  assert.equal(resolveSidebarPendingGroupDropSuppressedGroupId(exitingSourceGroup), 'G1')
  assert.equal(resolveSidebarPendingGroupDropVisualGroupId(sameGroupReorder), 'G1')
  assert.equal(resolveSidebarPendingGroupDropSuppressedGroupId(sameGroupReorder), null)
})
