import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildSidebarLayoutSnapshot,
  buildSidebarSlotsWithPlaceholder,
  sidebarSlotTabIds,
  type SidebarLayoutSnapshot,
} from '../../src/renderer/features/tabs/lib/sidebar-layout-model.ts'
import {
  resolveSidebarSlotDropTarget,
  type SidebarTabGroupSlot,
  type TabGroup,
  type TabGroupMembershipTarget,
} from '../../src/renderer/features/tabs/groups/tab-groups.ts'
import {
  createSidebarCanonicalDragTarget,
  decideSidebarTabDrag,
  projectSidebarTabGroupsForPreview,
  resolvePinnedSourceNormalDropTarget,
  resolvePinnedSourceNormalHitTestY,
  resolveSidebarDragIntentDirection,
  resolveSidebarDragLeadingEdgeY,
  resolveSidebarExitedGroupMemoryState,
  resolveSidebarGroupAcceptedTargetReorder,
  resolveSidebarGroupBlockTargetResolveDirection,
  resolveSidebarGroupSourceBandCrossing,
  resolveSidebarGroupSourceBandReorder,
  resolveSidebarGroupTargetBandReverseDirection,
  resolveSidebarSlotMovementDirection,
  resolveSidebarSourceGroupPlaceholderSide,
  shouldHoldSidebarMembershipBoundaryTransition,
  shouldHoldSidebarNormalPendingReorder,
  type SidebarDragDirection,
  type SidebarDragMemory,
  type SidebarDragPolicy,
  type SidebarDragPreviewProjection,
  type SidebarDragPreviewState,
  type SidebarPendingGroupDrop,
  type SidebarTabPreviewShape,
} from '../../src/renderer/features/tabs/lib/sidebar-drag-model.ts'

const ROW_HEIGHT = 34
const ROW_GAP = 4
const GROUP_LAST_ROW_MARGIN = 8

const policy: SidebarDragPolicy = {
  bottomEntryCenterInsetPx: -14,
  bottomExitCenterOffsetPx: -12,
  bottomReentryCenterInsetPx: 24,
  topEntryCenterInsetPx: -18,
  topExitCenterInsetPx: 17,
  topPassThroughExitCenterInsetPx: 17,
  topReentryCenterInsetPx: 29,
}

test('exited-group memory requires a distinct inward crossing before reentry', () => {
  const groupBoundaries = new Map([['g', { bottom: 605, top: 457 }]])
  const outside = resolveSidebarExitedGroupMemoryState({
    direction: 'up',
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 631.00390625,
      projectedDraggedTabCenter: 614.00390625,
      projectedDraggedTabTop: 597.00390625,
    },
    memory: { lastExitedGroupDirection: 'down', lastExitedGroupId: 'g' },
    policy,
  })
  const reentered = resolveSidebarExitedGroupMemoryState({
    direction: 'up',
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 597,
      projectedDraggedTabCenter: 580,
      projectedDraggedTabTop: 563,
    },
    memory: { lastExitedGroupDirection: 'down', lastExitedGroupId: 'g' },
    policy,
  })

  assert.equal(outside.hasActiveExitedGroupMemory, true)
  assert.equal(outside.hasReenteredExitedGroup, false)
  assert.equal(reentered.hasActiveExitedGroupMemory, true)
  assert.equal(reentered.hasReenteredExitedGroup, true)
})

test('normal list drags use the movement leading edge', () => {
  assert.equal(
    resolveSidebarDragLeadingEdgeY({
      direction: 'down',
      projectedDraggedTabBottom: 134,
      projectedDraggedTabTop: 100,
      sourceArea: 'normal',
    }),
    134,
  )
  assert.equal(
    resolveSidebarDragLeadingEdgeY({
      direction: 'up',
      projectedDraggedTabBottom: 134,
      projectedDraggedTabTop: 100,
      sourceArea: 'normal',
    }),
    100,
  )
})

test('normal list drags can advance the movement edge for earlier reorders', () => {
  assert.equal(
    resolveSidebarDragLeadingEdgeY({
      direction: 'down',
      projectedDraggedTabBottom: 134,
      projectedDraggedTabTop: 100,
      reorderAdvancePx: 6,
      sourceArea: 'normal',
    }),
    140,
  )
  assert.equal(
    resolveSidebarDragLeadingEdgeY({
      direction: 'up',
      projectedDraggedTabBottom: 134,
      projectedDraggedTabTop: 100,
      reorderAdvancePx: 6,
      sourceArea: 'normal',
    }),
    94,
  )
})

test('pinned-area drags use the top edge when entering the normal list', () => {
  assert.equal(
    resolveSidebarDragLeadingEdgeY({
      direction: 'down',
      projectedDraggedTabBottom: 134,
      projectedDraggedTabTop: 100,
      sourceArea: 'pinned',
    }),
    100,
  )
})

test('pinned-source drags keep one center-based normal hit-test across preview frames', () => {
  assert.equal(
    resolvePinnedSourceNormalHitTestY({
      projectedDraggedTabHeight: 34,
      projectedDraggedTabTop: 100,
    }),
    117,
  )
  assert.equal(
    resolvePinnedSourceNormalHitTestY({
      projectedDraggedTabHeight: 34,
      projectedDraggedTabTop: 100,
    }),
    117,
  )
})

test('pinned-source normal drops snap around groups instead of joining them', () => {
  const tabGroups: TabGroup[] = [
    { id: 'g', name: 'Group', tabIds: [2, 3, 4], collapsed: false, createdAt: 1 },
  ]
  assert.deepEqual(
    resolvePinnedSourceNormalDropTarget({
      dropTarget: { orderIndex: 2, targetGroup: { groupId: 'g', tabIndex: 1 } },
      tabGroups,
      tabOrder: [1, 2, 3, 4, 5],
    }),
    { orderIndex: 1, targetGroup: null },
  )
  assert.deepEqual(
    resolvePinnedSourceNormalDropTarget({
      dropTarget: { orderIndex: 3, targetGroup: { groupId: 'g', tabIndex: 2 } },
      tabGroups,
      tabOrder: [1, 2, 3, 4, 5],
    }),
    { orderIndex: 4, targetGroup: null },
  )
})

test('slot movement direction follows target position instead of pointer jitter', () => {
  assert.equal(
    resolveSidebarSlotMovementDirection({
      currentInsertIndex: 2,
      fallbackDirection: 'down',
      targetOrderIndex: 0,
    }),
    'up',
  )
  assert.equal(
    resolveSidebarSlotMovementDirection({
      currentInsertIndex: 0,
      fallbackDirection: 'up',
      targetOrderIndex: 2,
    }),
    'down',
  )
})

test('group block target direction follows accepted side during pointer reversal', () => {
  assert.equal(
    resolveSidebarGroupBlockTargetResolveDirection({
      acceptedTargetIndex: 3,
      dragDirection: 'down',
      sourceOrderIndex: 5,
    }),
    'up',
    'a group accepted above source should keep using its top edge during a small downward reversal',
  )
  assert.equal(
    resolveSidebarGroupBlockTargetResolveDirection({
      acceptedTargetIndex: 7,
      dragDirection: 'up',
      sourceOrderIndex: 5,
    }),
    'down',
    'a group accepted below source should keep using its bottom edge during a small upward reversal',
  )
  assert.equal(
    resolveSidebarGroupBlockTargetResolveDirection({
      acceptedTargetIndex: 5,
      dragDirection: 'up',
      sourceOrderIndex: 5,
    }),
    'up',
  )
})

test('pinned-source group block target direction keeps accepted edge without a normal source slot', () => {
  assert.equal(
    resolveSidebarGroupBlockTargetResolveDirection({
      acceptedTargetIndex: 3,
      acceptedTargetResolveDirection: 'down',
      dragDirection: 'up',
      sourceOrderIndex: null,
    }),
    'down',
  )
  assert.equal(
    resolveSidebarGroupBlockTargetResolveDirection({
      acceptedTargetIndex: 1,
      acceptedTargetResolveDirection: 'up',
      dragDirection: 'down',
      sourceOrderIndex: null,
    }),
    'up',
  )
  assert.equal(
    resolveSidebarGroupBlockTargetResolveDirection({
      acceptedTargetIndex: null,
      acceptedTargetResolveDirection: 'down',
      dragDirection: 'up',
      sourceOrderIndex: null,
    }),
    'up',
  )
})

test('drag intent direction follows pointer after reaching a pending preview slot', () => {
  assert.equal(
    resolveSidebarDragIntentDirection({
      currentInsertIndex: 2,
      pendingMembership: {
        sourceGroupId: null,
        tabId: 6,
        targetGroupId: 'G1',
        targetGroupTabIndex: 0,
        targetOrderIndex: 2,
      },
      pointerDirection: 'down',
      sourceInsertIndex: 3,
      targetOrderIndex: 2,
    }),
    'down',
  )
})

test('normal pending preview slot resists tiny pointer reversal', () => {
  const pendingMembership: SidebarPendingGroupDrop = {
    sourceGroupId: null,
    tabId: 6,
    targetGroupId: null,
    targetGroupTabIndex: null,
    targetOrderIndex: 1,
  }

  assert.equal(
    resolveSidebarDragIntentDirection({
      currentInsertIndex: 1,
      pendingMembership,
      pointerDirection: 'down',
      sourceInsertIndex: 2,
      targetOrderIndex: 1,
    }),
    'up',
  )
  assert.equal(
    resolveSidebarDragIntentDirection({
      currentInsertIndex: 1,
      pendingMembership,
      pointerDirection: 'down',
      sourceInsertIndex: 2,
      targetOrderIndex: 2,
    }),
    'up',
  )
  assert.equal(
    resolveSidebarDragIntentDirection({
      currentInsertIndex: 1,
      pendingMembership,
      pointerDirection: 'down',
      sourceInsertIndex: 2,
      targetOrderIndex: 3,
    }),
    'down',
  )
})

test('normal pending preview slot resists tiny upward reversal after moving down', () => {
  const pendingMembership: SidebarPendingGroupDrop = {
    sourceGroupId: null,
    tabId: 6,
    targetGroupId: null,
    targetGroupTabIndex: null,
    targetOrderIndex: 3,
  }

  assert.equal(
    resolveSidebarDragIntentDirection({
      currentInsertIndex: 3,
      pendingMembership,
      pointerDirection: 'up',
      sourceInsertIndex: 2,
      targetOrderIndex: 2,
    }),
    'down',
  )
  assert.equal(
    resolveSidebarDragIntentDirection({
      currentInsertIndex: 3,
      pendingMembership,
      pointerDirection: 'up',
      sourceInsertIndex: 2,
      targetOrderIndex: 1,
    }),
    'up',
  )
})

test('normal pending preview holds adjacent upward swap during tiny reverse travel', () => {
  assert.equal(
    shouldHoldSidebarNormalPendingReorder({
      acceptedClientY: 247.07,
      candidateOrderIndex: 5,
      pendingTargetOrderIndex: 4,
      pointerClientY: 248.65,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 5,
    }),
    true,
  )
  assert.equal(
    shouldHoldSidebarNormalPendingReorder({
      acceptedClientY: 247.07,
      candidateOrderIndex: 5,
      pendingTargetOrderIndex: 4,
      pointerClientY: 260,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 5,
    }),
    false,
  )
})

test('normal pending preview holds adjacent downward swap during tiny reverse travel', () => {
  assert.equal(
    shouldHoldSidebarNormalPendingReorder({
      acceptedClientY: 120,
      candidateOrderIndex: 2,
      pendingTargetOrderIndex: 3,
      pointerClientY: 113,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 2,
    }),
    true,
  )
  assert.equal(
    shouldHoldSidebarNormalPendingReorder({
      acceptedClientY: 120,
      candidateOrderIndex: 2,
      pendingTargetOrderIndex: 3,
      pointerClientY: 104,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 2,
    }),
    false,
  )
})

test('normal pending preview does not hold after meaningful reverse travel', () => {
  assert.equal(
    shouldHoldSidebarNormalPendingReorder({
      acceptedClientY: 94.96,
      candidateOrderIndex: 1,
      pendingTargetOrderIndex: 0,
      pointerClientY: 122.84,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 5,
    }),
    false,
  )
})

test('group membership boundary holds same-index group-to-normal jitter', () => {
  const pendingTarget = {
    orderIndex: 2,
    targetGroup: { groupId: 'g', tabIndex: 2 },
  }

  assert.equal(
    shouldHoldSidebarMembershipBoundaryTransition({
      acceptedClientY: 694.96,
      candidateTarget: { orderIndex: 2, targetGroup: null },
      pendingTarget,
      pointerClientY: 694.34,
      reverseHysteresisPx: 12,
    }),
    true,
  )
  assert.equal(
    shouldHoldSidebarMembershipBoundaryTransition({
      acceptedClientY: 694.96,
      candidateTarget: { orderIndex: 2, targetGroup: null },
      pendingTarget,
      pointerClientY: 707.1,
      reverseHysteresisPx: 12,
    }),
    false,
  )
  assert.equal(
    shouldHoldSidebarMembershipBoundaryTransition({
      acceptedClientY: 683.31,
      candidateTarget: { orderIndex: 2, targetGroup: { groupId: 'g', tabIndex: 2 } },
      pendingTarget: { orderIndex: 2, targetGroup: null },
      pointerClientY: 679.94,
      reverseHysteresisPx: 12,
    }),
    true,
    'the reverse normal-to-group crossing uses the same latch',
  )
})

test('group membership boundary does not hold ordinary reorder or group-index changes', () => {
  assert.equal(
    shouldHoldSidebarMembershipBoundaryTransition({
      acceptedClientY: 100,
      candidateTarget: { orderIndex: 3, targetGroup: null },
      pendingTarget: { orderIndex: 2, targetGroup: null },
      pointerClientY: 101,
      reverseHysteresisPx: 12,
    }),
    false,
  )
  assert.equal(
    shouldHoldSidebarMembershipBoundaryTransition({
      acceptedClientY: 100,
      candidateTarget: { orderIndex: 2, targetGroup: { groupId: 'g', tabIndex: 2 } },
      pendingTarget: { orderIndex: 2, targetGroup: { groupId: 'g', tabIndex: 1 } },
      pointerClientY: 101,
      reverseHysteresisPx: 12,
    }),
    false,
  )
})

test('group accepted target treats source as a numeric slot before moving away again', () => {
  assert.deepEqual(
    resolveSidebarGroupAcceptedTargetReorder({
      acceptedClientY: 219.37,
      acceptedTargetIndex: 5,
      candidateTargetIndex: 6,
      pointerClientY: 223.34,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 5,
    }),
    {
      held: false,
      previewTargetIndex: 6,
      reverseDistancePx: null,
      targetIndex: 6,
    },
  )
})

test('group accepted target holds briefly only when reversing toward source', () => {
  assert.deepEqual(
    resolveSidebarGroupAcceptedTargetReorder({
      acceptedClientY: 210,
      acceptedTargetIndex: 4,
      candidateTargetIndex: 5,
      pointerClientY: 218,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 5,
    }),
    {
      held: true,
      previewTargetIndex: 4,
      reverseDistancePx: 8,
      targetIndex: 4,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupAcceptedTargetReorder({
      acceptedClientY: 210,
      acceptedTargetIndex: 4,
      candidateTargetIndex: 5,
      pointerClientY: 223,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 5,
    }),
    {
      held: false,
      previewTargetIndex: null,
      reverseDistancePx: 13,
      targetIndex: 5,
    },
  )
})

test('group accepted target accepts farther slots without reverse hysteresis', () => {
  assert.deepEqual(
    resolveSidebarGroupAcceptedTargetReorder({
      acceptedClientY: 180,
      acceptedTargetIndex: 3,
      candidateTargetIndex: 2,
      pointerClientY: 179,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 5,
    }),
    {
      held: false,
      previewTargetIndex: 2,
      reverseDistancePx: null,
      targetIndex: 2,
    },
  )
})

test('pinned-source accepted target holds briefly when reversing without a normal source slot', () => {
  assert.deepEqual(
    resolveSidebarGroupAcceptedTargetReorder({
      acceptedClientY: 240,
      acceptedTargetIndex: 3,
      acceptedTargetResolveDirection: 'down',
      candidateTargetIndex: 2,
      pointerClientY: 232,
      reverseHysteresisPx: 12,
      sourceOrderIndex: null,
    }),
    {
      held: true,
      previewTargetIndex: 3,
      reverseDistancePx: 8,
      targetIndex: 3,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupAcceptedTargetReorder({
      acceptedClientY: 240,
      acceptedTargetIndex: 3,
      acceptedTargetResolveDirection: 'down',
      candidateTargetIndex: 2,
      pointerClientY: 220,
      reverseHysteresisPx: 12,
      sourceOrderIndex: null,
    }),
    {
      held: false,
      previewTargetIndex: 2,
      reverseDistancePx: 20,
      targetIndex: 2,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupAcceptedTargetReorder({
      acceptedClientY: 240,
      acceptedTargetIndex: 3,
      acceptedTargetResolveDirection: 'down',
      candidateTargetIndex: 4,
      pointerClientY: 248,
      reverseHysteresisPx: 12,
      sourceOrderIndex: null,
    }),
    {
      held: false,
      previewTargetIndex: 4,
      reverseDistancePx: null,
      targetIndex: 4,
    },
  )
})

test('group source band holds after reversing up from a downward reorder', () => {
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 213.16,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'source',
      originTargetIndex: 5,
      pointerClientY: 211.53,
      rawPreviewTargetIndex: 3,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 4,
    }),
    {
      held: true,
      previewTargetIndex: null,
      reverseDistancePx: 1.6299999999999955,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 213.16,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'source',
      originTargetIndex: 5,
      pointerClientY: 200,
      rawPreviewTargetIndex: 3,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 4,
    }),
    {
      held: false,
      previewTargetIndex: 3,
      reverseDistancePx: 13.159999999999997,
    },
  )
})

test('group accepted target holds while reversing down into the source band', () => {
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 280,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'target',
      originTargetIndex: 4,
      pointerClientY: 288,
      rawPreviewTargetIndex: null,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 5,
    }),
    {
      held: true,
      previewTargetIndex: 4,
      reverseDistancePx: 8,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 280,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'target',
      originTargetIndex: 4,
      pointerClientY: 293,
      rawPreviewTargetIndex: null,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 5,
    }),
    {
      held: false,
      previewTargetIndex: null,
      reverseDistancePx: 13,
    },
  )
})

test('group accepted target follows the raw reverse target before source', () => {
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 280,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'target',
      originTargetIndex: 4,
      pointerClientY: 293,
      rawPreviewTargetIndex: 6,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 5,
    }),
    {
      held: false,
      previewTargetIndex: 6,
      reverseDistancePx: 13,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 210,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'target',
      originTargetIndex: 5,
      pointerClientY: 197,
      rawPreviewTargetIndex: 3,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 4,
    }),
    {
      held: false,
      previewTargetIndex: 3,
      reverseDistancePx: 13,
    },
  )
})

test('empty group accepted target releases one slot up after reversing from a downward reorder', () => {
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 210,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'target',
      originTargetIndex: 5,
      pointerClientY: 202,
      rawPreviewTargetIndex: 4,
      reverseReleaseMode: 'adjacent',
      reverseHysteresisPx: 12,
      sourceOrderIndex: 0,
    }),
    {
      held: true,
      previewTargetIndex: 5,
      reverseDistancePx: 8,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 210,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'target',
      originTargetIndex: 5,
      pointerClientY: 197,
      rawPreviewTargetIndex: 4,
      reverseReleaseMode: 'adjacent',
      reverseHysteresisPx: 12,
      sourceOrderIndex: 0,
    }),
    {
      held: false,
      previewTargetIndex: 4,
      reverseDistancePx: 13,
    },
  )
})

test('empty group accepted target releases one slot down after reversing from an upward reorder', () => {
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 280,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'target',
      originTargetIndex: 1,
      pointerClientY: 288,
      rawPreviewTargetIndex: 2,
      reverseReleaseMode: 'adjacent',
      reverseHysteresisPx: 12,
      sourceOrderIndex: 5,
    }),
    {
      held: true,
      previewTargetIndex: 1,
      reverseDistancePx: 8,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 280,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'target',
      originTargetIndex: 1,
      pointerClientY: 293,
      rawPreviewTargetIndex: 2,
      reverseReleaseMode: 'adjacent',
      reverseHysteresisPx: 12,
      sourceOrderIndex: 5,
    }),
    {
      held: false,
      previewTargetIndex: 2,
      reverseDistancePx: 13,
    },
  )
})

test('empty group adjacent release resolves to source only when raw geometry reaches source', () => {
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 264,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'target',
      originTargetIndex: 2,
      pointerClientY: 250,
      rawPreviewTargetIndex: 2,
      reverseReleaseMode: 'adjacent',
      reverseHysteresisPx: 12,
      sourceOrderIndex: 1,
    }),
    {
      held: true,
      previewTargetIndex: 2,
      reverseDistancePx: 14,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 264,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'target',
      originTargetIndex: 2,
      pointerClientY: 250,
      rawPreviewTargetIndex: null,
      reverseReleaseMode: 'adjacent',
      reverseHysteresisPx: 12,
      sourceOrderIndex: 1,
    }),
    {
      held: false,
      previewTargetIndex: null,
      reverseDistancePx: 14,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 188,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'target',
      originTargetIndex: 0,
      pointerClientY: 201,
      rawPreviewTargetIndex: 0,
      reverseReleaseMode: 'adjacent',
      reverseHysteresisPx: 12,
      sourceOrderIndex: 1,
    }),
    {
      held: true,
      previewTargetIndex: 0,
      reverseDistancePx: 13,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 188,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'target',
      originTargetIndex: 0,
      pointerClientY: 201,
      rawPreviewTargetIndex: null,
      reverseReleaseMode: 'adjacent',
      reverseHysteresisPx: 12,
      sourceOrderIndex: 1,
    }),
    {
      held: false,
      previewTargetIndex: null,
      reverseDistancePx: 13,
    },
  )
})

test('empty group accepted target does not synthesize the next adjacent target before raw geometry reaches it', () => {
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 253,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'target',
      originTargetIndex: 3,
      pointerClientY: 240,
      rawPreviewTargetIndex: 3,
      reverseReleaseMode: 'adjacent',
      reverseHysteresisPx: 12,
      sourceOrderIndex: 1,
    }),
    {
      held: true,
      previewTargetIndex: 3,
      reverseDistancePx: 13,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 253,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'target',
      originTargetIndex: 3,
      pointerClientY: 240,
      rawPreviewTargetIndex: 2,
      reverseReleaseMode: 'adjacent',
      reverseHysteresisPx: 12,
      sourceOrderIndex: 1,
    }),
    {
      held: false,
      previewTargetIndex: 2,
      reverseDistancePx: 13,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 188,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'target',
      originTargetIndex: 2,
      pointerClientY: 201,
      rawPreviewTargetIndex: 2,
      reverseReleaseMode: 'adjacent',
      reverseHysteresisPx: 12,
      sourceOrderIndex: 5,
    }),
    {
      held: true,
      previewTargetIndex: 2,
      reverseDistancePx: 13,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 188,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'target',
      originTargetIndex: 2,
      pointerClientY: 201,
      rawPreviewTargetIndex: 3,
      reverseReleaseMode: 'adjacent',
      reverseHysteresisPx: 12,
      sourceOrderIndex: 5,
    }),
    {
      held: false,
      previewTargetIndex: 3,
      reverseDistancePx: 13,
    },
  )
})

test('group accepted target releases to source only when raw geometry reaches source', () => {
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 255,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'target',
      originTargetIndex: 4,
      pointerClientY: 266,
      rawPreviewTargetIndex: 4,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 5,
    }),
    {
      held: true,
      previewTargetIndex: 4,
      reverseDistancePx: 11,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 255,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'target',
      originTargetIndex: 4,
      pointerClientY: 268,
      rawPreviewTargetIndex: 4,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 5,
    }),
    {
      held: true,
      previewTargetIndex: 4,
      reverseDistancePx: 13,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 255,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'target',
      originTargetIndex: 4,
      pointerClientY: 268,
      rawPreviewTargetIndex: null,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 5,
    }),
    {
      held: false,
      previewTargetIndex: null,
      reverseDistancePx: 13,
    },
  )
})

test('group source band waits for raw geometry to cross the adjacent target', () => {
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 291.66,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'source',
      originTargetIndex: 4,
      pointerClientY: 303.4,
      rawPreviewTargetIndex: null,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 5,
    }),
    {
      held: true,
      previewTargetIndex: null,
      reverseDistancePx: 11.739999999999952,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 291.66,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'source',
      originTargetIndex: 4,
      pointerClientY: 304,
      rawPreviewTargetIndex: null,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 5,
    }),
    {
      held: true,
      previewTargetIndex: null,
      reverseDistancePx: 12.339999999999975,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 291.66,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'source',
      originTargetIndex: 4,
      pointerClientY: 304,
      rawPreviewTargetIndex: 6,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 5,
    }),
    {
      held: false,
      previewTargetIndex: 6,
      reverseDistancePx: 12.339999999999975,
    },
  )
})

test('group source band ignores stale origin-side raw targets while crossing source', () => {
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 260,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'source',
      originTargetIndex: 4,
      pointerClientY: 259,
      rawPreviewTargetIndex: 4,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 3,
    }),
    {
      held: true,
      previewTargetIndex: null,
      reverseDistancePx: 1,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 260,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'source',
      originTargetIndex: 4,
      pointerClientY: 247,
      rawPreviewTargetIndex: 4,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 3,
    }),
    {
      held: true,
      previewTargetIndex: null,
      reverseDistancePx: 13,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 210,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'source',
      originTargetIndex: 3,
      pointerClientY: 218,
      rawPreviewTargetIndex: 3,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 4,
    }),
    {
      held: true,
      previewTargetIndex: null,
      reverseDistancePx: 8,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 210,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'source',
      originTargetIndex: 3,
      pointerClientY: 223,
      rawPreviewTargetIndex: 3,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 4,
    }),
    {
      held: true,
      previewTargetIndex: null,
      reverseDistancePx: 13,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 260,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'source',
      originTargetIndex: 4,
      pointerClientY: 247,
      rawPreviewTargetIndex: 2,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 3,
    }),
    {
      held: false,
      previewTargetIndex: 2,
      reverseDistancePx: 13,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 210,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'source',
      originTargetIndex: 3,
      pointerClientY: 223,
      rawPreviewTargetIndex: 5,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 4,
    }),
    {
      held: false,
      previewTargetIndex: 5,
      reverseDistancePx: 13,
    },
  )
})

test('group source band does not synthesize an out-of-range adjacent target', () => {
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 291.66,
      draggedTabCount: 1,
      maxTargetOrderIndex: 5,
      mode: 'source',
      originTargetIndex: 4,
      pointerClientY: 304,
      rawPreviewTargetIndex: null,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 5,
    }),
    {
      held: true,
      previewTargetIndex: null,
      reverseDistancePx: 12.339999999999975,
    },
  )
})

test('empty group source band keeps source until raw geometry crosses adjacent target', () => {
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 224,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'source',
      originTargetIndex: 3,
      pointerClientY: 210,
      rawPreviewTargetIndex: null,
      reverseReleaseMode: 'adjacent',
      reverseHysteresisPx: 12,
      sourceOrderIndex: 2,
    }),
    {
      held: true,
      previewTargetIndex: null,
      reverseDistancePx: 14,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 224,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'source',
      originTargetIndex: 3,
      pointerClientY: 210,
      rawPreviewTargetIndex: 1,
      reverseReleaseMode: 'adjacent',
      reverseHysteresisPx: 12,
      sourceOrderIndex: 2,
    }),
    {
      held: false,
      previewTargetIndex: 1,
      reverseDistancePx: 14,
    },
  )
})

test('group accepted target holds while reversing up into the source band', () => {
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 210,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'target',
      originTargetIndex: 5,
      pointerClientY: 202,
      rawPreviewTargetIndex: null,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 4,
    }),
    {
      held: true,
      previewTargetIndex: 5,
      reverseDistancePx: 8,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 210,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'target',
      originTargetIndex: 5,
      pointerClientY: 197,
      rawPreviewTargetIndex: null,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 4,
    }),
    {
      held: false,
      previewTargetIndex: null,
      reverseDistancePx: 13,
    },
  )
})

test('group accepted target uses pointer direction only when reversing toward source', () => {
  assert.equal(
    resolveSidebarGroupTargetBandReverseDirection({
      dragDirection: 'down',
      originTargetIndex: 4,
      sourceOrderIndex: 5,
    }),
    'down',
  )
  assert.equal(
    resolveSidebarGroupTargetBandReverseDirection({
      dragDirection: 'up',
      originTargetIndex: 4,
      sourceOrderIndex: 5,
    }),
    null,
  )
  assert.equal(
    resolveSidebarGroupTargetBandReverseDirection({
      dragDirection: 'up',
      originTargetIndex: 6,
      sourceOrderIndex: 5,
    }),
    'up',
  )
  assert.equal(
    resolveSidebarGroupTargetBandReverseDirection({
      dragDirection: 'down',
      originTargetIndex: 6,
      sourceOrderIndex: 5,
    }),
    null,
  )
})

test('group source band crossing keeps the origin-side edge while crossing source', () => {
  assert.deepEqual(
    resolveSidebarGroupSourceBandCrossing({
      originTargetIndex: 0,
      sourceOrderIndex: 1,
    }),
    {
      crossingPointerDirection: 'down',
      targetResolveDirection: 'up',
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandCrossing({
      originTargetIndex: 5,
      sourceOrderIndex: 4,
    }),
    {
      crossingPointerDirection: 'up',
      targetResolveDirection: 'down',
    },
  )
  assert.equal(
    resolveSidebarGroupSourceBandCrossing({
      originTargetIndex: 4,
      sourceOrderIndex: 4,
    }),
    null,
  )
})

test('group source band holds after reversing down from an upward reorder', () => {
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 210,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'source',
      originTargetIndex: 3,
      pointerClientY: 218,
      rawPreviewTargetIndex: 5,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 4,
    }),
    {
      held: true,
      previewTargetIndex: null,
      reverseDistancePx: 8,
    },
  )
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 210,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'source',
      originTargetIndex: 3,
      pointerClientY: 223,
      rawPreviewTargetIndex: 5,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 4,
    }),
    {
      held: false,
      previewTargetIndex: 5,
      reverseDistancePx: 13,
    },
  )
})

test('group source band does not hold when returning to the original side', () => {
  assert.deepEqual(
    resolveSidebarGroupSourceBandReorder({
      acceptedClientY: 213.16,
      draggedTabCount: 1,
      maxTargetOrderIndex: 6,
      mode: 'source',
      originTargetIndex: 5,
      pointerClientY: 225,
      rawPreviewTargetIndex: 5,
      reverseHysteresisPx: 12,
      sourceOrderIndex: 4,
    }),
    {
      held: false,
      previewTargetIndex: 5,
      reverseDistancePx: null,
    },
  )
})

test('canonical drag target is the single source for preview and pending projection fields', () => {
  const canonicalTarget = createSidebarCanonicalDragTarget({
    dropTarget: {
      orderIndex: 2,
      targetGroup: { groupId: 'G1', tabIndex: 1 },
    },
    previewState: {
      direction: 'down',
      kind: 'insideGroup',
      sourceGroupId: 'G0',
      targetGroupId: 'G1',
      targetGroupTabIndex: 1,
      targetOrderIndex: 2,
    },
    sourceGroupId: 'G0',
    sourceGroupPlaceholderSide: 'before-dragged-tab',
    tabId: 9,
    tabIds: [9, 10],
  })

  assert.equal(canonicalTarget.previewShape, 'grouped')
  assert.equal(canonicalTarget.targetGroupId, 'G1')
  assert.equal(canonicalTarget.targetGroupTabIndex, 1)
  assert.equal(canonicalTarget.targetOrderIndex, 2)
  assert.deepEqual(canonicalTarget.pendingGroupDrop, {
    previewState: {
      direction: 'down',
      kind: 'insideGroup',
      sourceGroupId: 'G0',
      targetGroupId: 'G1',
      targetGroupTabIndex: 1,
      targetOrderIndex: 2,
    },
    sourceGroupId: 'G0',
    sourceGroupPlaceholderSide: 'before-dragged-tab',
    tabId: 9,
    tabIds: [9, 10],
    targetGroupId: 'G1',
    targetGroupTabIndex: 1,
    targetOrderIndex: 2,
  })
})

type Slot =
  | { kind: 'group-title'; group: TabGroup; rect: Rect; tabIds: number[] }
  | { group: TabGroup; groupTabIndex: number; kind: 'group-tab'; rect: Rect; tabId: number; tabIds: number[] }
  | { kind: 'tab'; rect: Rect; tabId: number; tabIds: number[] }

type RawSlot =
  | { kind: 'group-title'; group: TabGroup; tabIds: number[] }
  | { group: TabGroup; groupTabIndex: number; kind: 'group-tab'; tabId: number; tabIds: number[] }
  | { kind: 'tab'; tabId: number; tabIds: number[] }

type Rect = {
  bottom: number
  height: number
  top: number
}

type DragConfig = {
  drag: number[]
  groups: TabGroup[]
  order: number[]
  sourceGroupId: string | null
  y: number[]
}

type DragItem = {
  id: string
  kind: 'group' | 'tab'
  tabIds: number[]
}

type TraceEntry = {
  key: string
  memory: SidebarDragMemory
  orderIndex: number
  order: number[]
  pending: SidebarPendingGroupDrop | null
  previewKind: SidebarDragPreviewState['kind']
  previewShape: SidebarTabPreviewShape
  targetGroup: TabGroupMembershipTarget
  y: number
}

type GeneratedBottomExitCase = {
  caseName: string
  currentGroupId: string | null
  draggedTabIds: number[]
  group: TabGroup
  groupBottom: number
  groupTop: number
  pendingMembership: SidebarPendingGroupDrop
  tabOrder: number[]
}

function range(start: number, end: number): number[] {
  const values: number[] = []
  if (start <= end) {
    for (let value = start; value <= end; value++) values.push(value)
  } else {
    for (let value = start; value >= end; value--) values.push(value)
  }
  return values
}

function cloneGroups(groups: readonly TabGroup[]): TabGroup[] {
  return groups.map((group) => ({ ...group, tabIds: [...group.tabIds] }))
}

function reorderBlock(order: readonly number[], draggedIds: readonly number[], targetIndex: number): number[] {
  const dragged = new Set(draggedIds)
  const rest = order.filter((tabId) => !dragged.has(tabId))
  const index = Math.max(0, Math.min(targetIndex, rest.length))
  return [...rest.slice(0, index), ...draggedIds, ...rest.slice(index)]
}

function visualGroups(groups: readonly TabGroup[], pending: SidebarDragPreviewProjection | null): TabGroup[] {
  return projectSidebarTabGroupsForPreview(groups, pending)
}

function buildSlots(order: readonly number[], groups: readonly TabGroup[]): Slot[] {
  const groupByTabId = new Map<number, TabGroup>()
  for (const group of groups) {
    for (const tabId of group.tabIds) groupByTabId.set(tabId, group)
  }

  const renderedGroupIds = new Set<string>()
  const rawSlots: RawSlot[] = []
  for (const tabId of order) {
    const group = groupByTabId.get(tabId)
    if (!group) {
      rawSlots.push({ kind: 'tab', tabId, tabIds: [tabId] })
      continue
    }
    if (renderedGroupIds.has(group.id)) continue
    renderedGroupIds.add(group.id)
    rawSlots.push({ group, kind: 'group-title', tabIds: group.collapsed ? group.tabIds : [] })
    if (!group.collapsed) {
      group.tabIds.forEach((groupTabId, groupTabIndex) => {
        rawSlots.push({
          group,
          groupTabIndex,
          kind: 'group-tab',
          tabId: groupTabId,
          tabIds: [groupTabId],
        })
      })
    }
  }

  const lastGroupTabKeys = new Set<string>()
  rawSlots.forEach((slot, index) => {
    if (slot.kind !== 'group-tab') return
    const next = rawSlots[index + 1]
    if (!next || next.kind !== 'group-tab' || next.group.id !== slot.group.id) {
      lastGroupTabKeys.add(`${slot.group.id}:${slot.tabId}`)
    }
  })

  let top = 0
  return rawSlots.map((slot) => {
    const rect = { bottom: top + ROW_HEIGHT, height: ROW_HEIGHT, top }
    const isLastGroupTab = slot.kind === 'group-tab' && lastGroupTabKeys.has(`${slot.group.id}:${slot.tabId}`)
    top += ROW_HEIGHT + ROW_GAP + (isLastGroupTab ? GROUP_LAST_ROW_MARGIN : 0)
    return { ...slot, rect } as Slot
  })
}

function groupBoundary(slots: readonly Slot[], groupId: string, draggedIds: readonly number[]) {
  const dragged = new Set(draggedIds)
  const groupSlots = slots.filter((slot) =>
    (slot.kind === 'group-title' || slot.kind === 'group-tab') && slot.group.id === groupId
  )
  const title = groupSlots.find((slot) => slot.kind === 'group-title')
  if (!title) return { bottom: null, top: null }
  return {
    bottom: Math.max(
      title.rect.bottom,
      ...groupSlots
        .filter((slot) => slot.kind === 'group-tab' && !dragged.has(slot.tabId))
        .map((slot) => slot.rect.bottom),
    ),
    top: title.rect.top,
  }
}

function resolveTarget(
  slots: readonly Slot[],
  draggedIds: readonly number[],
  pointerY: number,
  bottomExitGroupId: string | null,
) {
  const dragged = new Set(draggedIds)
  let orderIndex = 0
  let targetGroup: Exclude<TabGroupMembershipTarget, null> | null = null
  let previousRect: Rect | null = null
  const groupTabIndexByGroupId = new Map<string, number>()

  for (const slot of slots) {
    const slotGroupId = slot.kind === 'group-title' || slot.kind === 'group-tab' ? slot.group.id : null
    const visibleCount = slot.tabIds.filter((tabId) => !dragged.has(tabId)).length
    if (slot.tabIds.some((tabId) => dragged.has(tabId))) {
      if (targetGroup && slotGroupId === targetGroup.groupId) {
        previousRect = slot.rect
      } else if (targetGroup && pointerY >= slot.rect.top + 10) {
        targetGroup = null
      } else if (targetGroup) {
        previousRect = slot.rect
      }
      continue
    }
    if (
      targetGroup &&
      targetGroup.groupId === bottomExitGroupId &&
      slotGroupId !== targetGroup.groupId &&
      previousRect &&
      pointerY >= previousRect.bottom - 12
    ) {
      targetGroup = null
    }

    const midpoint = slot.rect.top + slot.rect.height / 2
    const topEntryBoundary = slot.kind === 'group-title' ? slot.rect.top - 18 : slot.rect.top
    if (slot.kind === 'group-title' && pointerY >= topEntryBoundary && pointerY < midpoint) {
      return { orderIndex, targetGroup: { groupId: slot.group.id, tabIndex: 0 } }
    }
    if (pointerY < midpoint) return { orderIndex, targetGroup }
    if (slot.kind === 'group-title') {
      groupTabIndexByGroupId.set(slot.group.id, 0)
      targetGroup = { groupId: slot.group.id, tabIndex: 0 }
      previousRect = slot.rect
      continue
    }

    orderIndex += visibleCount
    if (slot.kind === 'group-tab') {
      const nextIndex = (groupTabIndexByGroupId.get(slot.group.id) ?? slot.groupTabIndex) + visibleCount
      groupTabIndexByGroupId.set(slot.group.id, nextIndex)
      targetGroup = { groupId: slot.group.id, tabIndex: nextIndex }
    } else {
      targetGroup = null
    }
    previousRect = slot.rect
  }

  if (targetGroup && previousRect && pointerY >= previousRect.bottom - 12) targetGroup = null
  return { orderIndex, targetGroup }
}

function transitionKey(decision: { orderIndex: number; previewShape: string; targetGroup: TabGroupMembershipTarget }) {
  return `${decision.targetGroup ? `${decision.targetGroup.groupId}:${decision.targetGroup.tabIndex}` : 'none'}@${decision.orderIndex}/${decision.previewShape}`
}

function dragItems(order: readonly number[], groups: readonly TabGroup[]): DragItem[] {
  const groupByTabId = new Map<number, TabGroup>()
  for (const group of groups) {
    for (const tabId of group.tabIds) groupByTabId.set(tabId, group)
  }
  const visitedGroupIds = new Set<string>()
  const items: DragItem[] = []
  for (const tabId of order) {
    const group = groupByTabId.get(tabId)
    if (!group) {
      items.push({ id: `tab:${tabId}`, kind: 'tab', tabIds: [tabId] })
      continue
    }
    if (visitedGroupIds.has(group.id)) continue
    visitedGroupIds.add(group.id)
    items.push({
      id: `group:${group.id}`,
      kind: 'group',
      tabIds: order.filter((candidate) => group.tabIds.includes(candidate)),
    })
  }
  return items
}

function blockRect(order: readonly number[], groups: readonly TabGroup[], item: DragItem): Rect | null {
  const slots = buildSlots(order, groups)
  const rects = slots.flatMap((slot) => {
    if (item.kind === 'tab' && slot.kind === 'tab' && slot.tabId === item.tabIds[0]) return [slot.rect]
    if (
      item.kind === 'group' &&
      (slot.kind === 'group-title' || slot.kind === 'group-tab') &&
      slot.group.id === item.id.slice('group:'.length)
    ) {
      return [slot.rect]
    }
    return []
  })
  if (rects.length === 0) return null
  return {
    bottom: Math.max(...rects.map((rect) => rect.bottom)),
    height: Math.max(...rects.map((rect) => rect.bottom)) - Math.min(...rects.map((rect) => rect.top)),
    top: Math.min(...rects.map((rect) => rect.top)),
  }
}

function groupReorderTarget(
  order: readonly number[],
  groups: readonly TabGroup[],
  draggedGroupId: string,
  draggedBounds: Pick<Rect, 'bottom' | 'top'>,
  direction: SidebarDragDirection,
): number {
  let targetIndex = 0
  let slotsBeforePointer = 0
  for (const item of dragItems(order, groups)) {
    if (item.id === `group:${draggedGroupId}`) continue
    const rect = blockRect(order, groups, item)
    if (!rect) continue
    const midpoint = rect.top + rect.height / 2
    if (direction === 'up' && draggedBounds.top < midpoint) return slotsBeforePointer
    if (direction === 'down' && draggedBounds.bottom > midpoint) targetIndex = slotsBeforePointer + item.tabIds.length
    slotsBeforePointer += item.tabIds.length
  }
  return targetIndex
}

function assertSameMembers(actual: readonly number[], expected: readonly number[]) {
  assert.deepEqual([...actual].sort((left, right) => left - right), [...expected].sort((left, right) => left - right))
}

function assertGroupMembershipInvariant(groups: readonly TabGroup[], expectedGroupedTabIds: readonly number[]) {
  const groupedTabIds = groups.flatMap((group) => group.tabIds)
  assertSameMembers(groupedTabIds, expectedGroupedTabIds)
  assert.equal(new Set(groupedTabIds).size, groupedTabIds.length, 'grouped tab ids should be unique')
  for (const group of groups) {
    assert.ok(group.tabIds.length > 0, `group ${group.id} should not render empty`)
  }
}

function assertValidTarget(config: DragConfig, entry: TraceEntry) {
  assertSameMembers(entry.order, config.order)
  assert.equal(entry.previewShape, entry.targetGroup ? 'grouped' : 'normal')
  assert.equal(entry.key, transitionKey(entry))
  if (!entry.targetGroup) return

  const group = config.groups.find((candidate) => candidate.id === entry.targetGroup?.groupId)
  assert.ok(group, `target group ${entry.targetGroup.groupId} should exist`)
  const tabIndex = entry.targetGroup.tabIndex ?? group.tabIds.length
  assert.ok(tabIndex >= 0, `target index should be non-negative: ${entry.key}`)
  assert.ok(tabIndex <= group.tabIds.length, `target index should fit group ${group.id}: ${entry.key}`)
}

function targetGroupId(transition: string): string | null {
  const [target] = transition.split('@')
  if (target === 'none') return null
  return target.split(':')[0]
}

function assertNoDirectGroupHandoff(transitions: readonly string[]) {
  for (let index = 1; index < transitions.length; index++) {
    const previous = targetGroupId(transitions[index - 1])
    const current = targetGroupId(transitions[index])
    assert.ok(
      !previous || !current || previous === current,
      `expected neutral state between group handoff: ${transitions[index - 1]} -> ${transitions[index]}`,
    )
  }
}

function assertHasNeutralBetween(transitions: readonly string[], fromGroupId: string, toGroupId: string) {
  const fromIndex = transitions.findIndex((transition) => targetGroupId(transition) === fromGroupId)
  const toIndex = transitions.findIndex((transition, index) =>
    index > fromIndex && targetGroupId(transition) === toGroupId
  )
  assert.ok(fromIndex >= 0, `expected transition through ${fromGroupId}`)
  assert.ok(toIndex > fromIndex, `expected transition into ${toGroupId} after ${fromGroupId}`)
  assert.ok(
    transitions.slice(fromIndex + 1, toIndex).some((transition) => targetGroupId(transition) === null),
    `expected neutral transition between ${fromGroupId} and ${toGroupId}: ${transitions.join(' -> ')}`,
  )
}

function simulateTrace(config: DragConfig): TraceEntry[] {
  let direction: SidebarDragDirection = config.y[1] >= config.y[0] ? 'down' : 'up'
  let previousPointerY = config.y[0]
  const groups = cloneGroups(config.groups)
  let order = [...config.order]
  let memory: SidebarDragMemory = { lastExitedGroupDirection: null, lastExitedGroupId: null }
  let pending: SidebarDragPreviewProjection | null = null
  const trace: TraceEntry[] = []

  for (const pointerY of config.y) {
    if (pointerY > previousPointerY) {
      direction = 'down'
    } else if (pointerY < previousPointerY) {
      direction = 'up'
    }
    previousPointerY = pointerY
    const slots = buildSlots(order, visualGroups(groups, pending))
    const pointerOffset = ROW_HEIGHT / 2
    const projectedTop = pointerY - pointerOffset
    const projectedBottom = projectedTop + ROW_HEIGHT
    const projectedCenter = projectedTop + ROW_HEIGHT / 2
    const leadingY = direction === 'up' ? projectedTop : projectedBottom
    const effectiveCurrentGroupId = pending ? pending.targetGroupId : config.sourceGroupId
    const rawDropTarget = resolveTarget(slots, config.drag, projectedCenter, effectiveCurrentGroupId)
    const leadingEdgeDropTarget = resolveTarget(slots, config.drag, leadingY, effectiveCurrentGroupId)
    const groupBoundaries = new Map(
      groups.map((group) => [group.id, groupBoundary(slots, group.id, config.drag)] as const),
    )
    const decision = decideSidebarTabDrag({
      currentGroupId: pending ? pending.targetGroupId : config.sourceGroupId,
      direction,
      draggedTabIds: config.drag,
      geometry: {
        groupBoundaries,
        projectedDraggedTabBottom: projectedBottom,
        projectedDraggedTabCenter: projectedCenter,
        projectedDraggedTabTop: projectedTop,
      },
      leadingEdgeDropTarget,
      memory,
      pendingMembership: pending,
      policy,
      rawDropTarget,
      sourceGroupId: config.sourceGroupId,
      tabGroups: groups,
      tabOrder: order,
    })
    memory = decision.memory
    trace.push({
      key: transitionKey(decision),
      memory,
      orderIndex: decision.orderIndex,
      order: [...order],
      pending: pending ? { ...pending } : null,
      previewKind: decision.previewState.kind,
      previewShape: decision.previewShape,
      targetGroup: decision.targetGroup,
      y: pointerY,
    })

    const dragged = new Set(config.drag)
    const currentInsertIndex = order
      .slice(0, Math.max(0, order.findIndex((tabId) => dragged.has(tabId))))
      .filter((tabId) => !dragged.has(tabId))
      .length
    const sourceGroup = config.sourceGroupId ? groups.find((group) => group.id === config.sourceGroupId) ?? null : null
    const currentGroupIndex = sourceGroup ? sourceGroup.tabIds.indexOf(config.drag[0]) : -1
    const targetGroupId = decision.targetGroup?.groupId ?? null
    const targetGroupTabIndex = decision.targetGroup?.tabIndex ?? -1
    const effectiveGroupId: string | null = pending ? pending.targetGroupId : config.sourceGroupId
    const effectiveGroupIndex = pending ? pending.targetGroupTabIndex ?? -1 : currentGroupIndex
    if (decision.orderIndex !== currentInsertIndex || targetGroupId !== effectiveGroupId || targetGroupTabIndex !== effectiveGroupIndex) {
      order = reorderBlock(order, config.drag, decision.orderIndex)
      pending = (targetGroupId !== config.sourceGroupId || targetGroupId !== null)
        ? {
            previewState: decision.previewState,
            sourceGroupId: config.sourceGroupId,
            tabId: config.drag[0],
            targetGroupId,
            targetGroupTabIndex: decision.targetGroup?.tabIndex ?? null,
            targetOrderIndex: decision.orderIndex,
          }
        : null
    }
  }

  return trace
}

function simulate(config: DragConfig): string[] {
  const trace = simulateTrace(config)
  for (const entry of trace) assertValidTarget(config, entry)
  const transitions: string[] = []
  let previousKey: string | null = null
  for (const entry of trace) {
    if (entry.key !== previousKey) {
      transitions.push(entry.key)
      previousKey = entry.key
    }
  }
  assertNoDirectGroupHandoff(transitions)
  return transitions.filter((transition, index, all) => index === 0 || transition !== all[index - 1])
}

function assertGroupedSameStrokeReorder(trace: readonly TraceEntry[], groupId: string) {
  const firstGroupedIndex = trace.findIndex((entry) => entry.targetGroup?.groupId === groupId)
  assert.notEqual(firstGroupedIndex, -1, `expected drag to enter ${groupId}`)
  const afterEntry = trace.slice(firstGroupedIndex)
  assert.ok(
    afterEntry.every((entry) =>
      entry.previewKind === 'insideGroup' &&
      entry.previewShape === 'grouped' &&
      entry.targetGroup?.groupId === groupId
    ),
    `expected preview to remain grouped after entry: ${afterEntry.map((entry) => entry.key).join(' -> ')}`,
  )
  const targetIndexes = new Set(afterEntry.map((entry) => entry.targetGroup?.tabIndex ?? -1))
  assert.ok(
    targetIndexes.size >= 2,
    `expected internal reorder after group entry: ${afterEntry.map((entry) => entry.key).join(' -> ')}`,
  )
}

function* generatedBottomExitCases(): Generator<GeneratedBottomExitCase> {
  const groupSizes = [1, 2, 3, 5]
  const topOffsets = [0, 47, 128]
  const afterCounts = [0, 2]
  const sourceKinds = ['external-above', 'external-below', 'same-group'] as const

  for (const groupSize of groupSizes) {
    for (const groupTop of topOffsets) {
      for (const afterCount of afterCounts) {
        for (const sourceKind of sourceKinds) {
          const groupTabIds = Array.from({ length: groupSize }, (_, index) => index + 10)
          const afterTabIds = Array.from({ length: afterCount }, (_, index) => index + 100)
          const draggedTabId = sourceKind === 'same-group' ? groupTabIds[groupTabIds.length - 1] : 1
          const group: TabGroup = {
            id: 'G1',
            name: 'Group 1',
            tabIds: groupTabIds,
            collapsed: false,
            createdAt: 1,
          }
          const stableGroupTabCount = sourceKind === 'same-group' ? groupSize - 1 : groupSize
          const groupBottom =
            groupTop +
            ROW_HEIGHT +
            (
              stableGroupTabCount > 0
                ? ROW_GAP +
                  stableGroupTabCount * ROW_HEIGHT +
                  (stableGroupTabCount - 1) * ROW_GAP
                : 0
            )
          const draggedTabIds = [draggedTabId]
          const tabOrder = sourceKind === 'external-above'
            ? [draggedTabId, ...groupTabIds, ...afterTabIds]
            : sourceKind === 'external-below'
              ? [...groupTabIds, ...afterTabIds, draggedTabId]
              : [0, ...groupTabIds, ...afterTabIds]

          yield {
            caseName: `${sourceKind}, ${groupSize} group tabs, top ${groupTop}, ${afterCount} tabs after`,
            currentGroupId: sourceKind === 'same-group' ? group.id : null,
            draggedTabIds,
            group,
            groupBottom,
            groupTop,
            pendingMembership: {
              sourceGroupId: sourceKind === 'same-group' ? group.id : null,
              tabId: draggedTabId,
              targetGroupId: group.id,
              targetGroupTabIndex: groupSize,
              targetOrderIndex: groupSize,
            },
            tabOrder,
          }
        }
      }
    }
  }
}

test('upward drag through adjacent groups passes through an ungrouped state', () => {
  const transitions = simulate({
    drag: [5],
    groups: [
      { id: 'G1', name: 'Group 1', tabIds: [1, 2], collapsed: false, createdAt: 1 },
      { id: 'G2', name: 'Group 2', tabIds: [3, 4], collapsed: false, createdAt: 2 },
    ],
    order: [1, 2, 3, 4, 5],
    sourceGroupId: null,
    y: range(260, -40),
  })

  assert.deepEqual(transitions, [
    'none@4/normal',
    'G2:2@4/grouped',
    'G2:1@3/grouped',
    'G2:0@2/grouped',
    'none@2/normal',
    'G1:2@2/grouped',
    'G1:1@1/grouped',
    'G1:0@0/grouped',
    'none@0/normal',
  ])
  assertHasNeutralBetween(transitions, 'G2', 'G1')
})

test('downward drag through adjacent groups passes through an ungrouped state', () => {
  const transitions = simulate({
    drag: [0],
    groups: [
      { id: 'G1', name: 'Group 1', tabIds: [1, 2], collapsed: false, createdAt: 1 },
      { id: 'G2', name: 'Group 2', tabIds: [3, 4], collapsed: false, createdAt: 2 },
    ],
    order: [0, 1, 2, 3, 4],
    sourceGroupId: null,
    y: range(-30, 290),
  })

  assert.deepEqual(transitions, [
    'none@0/normal',
    'G1:0@0/grouped',
    'G1:1@1/grouped',
    'G1:2@2/grouped',
    'none@2/normal',
    'G2:0@2/grouped',
    'G2:1@3/grouped',
    'G2:2@4/grouped',
    'none@4/normal',
  ])
  assertHasNeutralBetween(transitions, 'G1', 'G2')
})

test('external tab entering group bottom can reorder internally in the same stroke', () => {
  const trace = simulateTrace({
    drag: [4],
    groups: [
      { id: 'G1', name: 'Group 1', tabIds: [1, 2, 3], collapsed: false, createdAt: 1 },
    ],
    order: [0, 1, 2, 3, 4, 5],
    sourceGroupId: null,
    y: [230, 214, 190, 166, 136, 166, 190],
  })

  assertGroupedSameStrokeReorder(trace, 'G1')
})

test('external tab entering group top can reorder internally in the same stroke', () => {
  const trace = simulateTrace({
    drag: [0],
    groups: [
      { id: 'G1', name: 'Group 1', tabIds: [1, 2, 3], collapsed: false, createdAt: 1 },
    ],
    order: [0, 1, 2, 3, 4],
    sourceGroupId: null,
    y: [6, 32, 58, 92, 126, 92],
  })

  assertGroupedSameStrokeReorder(trace, 'G1')
})

test('external top entry stays grouped across one-pixel downward moves', () => {
  const groups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [1, 2, 3], collapsed: false, createdAt: 1 },
  ]
  const groupBoundaries = new Map<string, { bottom: number; top: number }>([
    ['G1', { top: 100, bottom: 240 }],
  ])
  const firstEntryY = 100 + policy.topEntryCenterInsetPx
  const firstEntry = decideSidebarTabDrag({
    currentGroupId: null,
    direction: 'down',
    draggedTabIds: [0],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: firstEntryY + ROW_HEIGHT / 2,
      projectedDraggedTabCenter: firstEntryY,
      projectedDraggedTabTop: firstEntryY - ROW_HEIGHT / 2,
    },
    leadingEdgeDropTarget: { orderIndex: 0, targetGroup: { groupId: 'G1', tabIndex: 0 } },
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: null,
    policy,
    rawDropTarget: { orderIndex: 0, targetGroup: { groupId: 'G1', tabIndex: 0 } },
    sourceGroupId: null,
    tabGroups: groups,
    tabOrder: [0, 1, 2, 3, 4],
  })
  assert.deepEqual(firstEntry.targetGroup, { groupId: 'G1', tabIndex: 0 })

  const nextEntryY = firstEntryY + 1
  const nextEntry = decideSidebarTabDrag({
    currentGroupId: null,
    direction: 'down',
    draggedTabIds: [0],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: nextEntryY + ROW_HEIGHT / 2,
      projectedDraggedTabCenter: nextEntryY,
      projectedDraggedTabTop: nextEntryY - ROW_HEIGHT / 2,
    },
    leadingEdgeDropTarget: { orderIndex: 0, targetGroup: { groupId: 'G1', tabIndex: 0 } },
    memory: firstEntry.memory,
    pendingMembership: {
      sourceGroupId: null,
      tabId: 0,
      targetGroupId: 'G1',
      targetGroupTabIndex: 0,
      targetOrderIndex: 0,
    },
    policy,
    rawDropTarget: { orderIndex: 0, targetGroup: { groupId: 'G1', tabIndex: 0 } },
    sourceGroupId: null,
    tabGroups: groups,
    tabOrder: [0, 1, 2, 3, 4],
  })

  assert.deepEqual(nextEntry.targetGroup, { groupId: 'G1', tabIndex: 0 })
  assert.equal(nextEntry.memory.lastExitedGroupId, null)
})

test('external top membership stays grouped while dragging downward through hold zone', () => {
  const groups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [1, 2, 3], collapsed: false, createdAt: 1 },
  ]
  const groupBoundaries = new Map<string, { bottom: number; top: number }>([
    ['G1', { top: 100, bottom: 240 }],
  ])

  const decision = decideSidebarTabDrag({
    currentGroupId: null,
    direction: 'down',
    draggedTabIds: [0],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 122,
      projectedDraggedTabCenter: 105,
      projectedDraggedTabTop: 88,
    },
    leadingEdgeDropTarget: { orderIndex: 0, targetGroup: { groupId: 'G1', tabIndex: 0 } },
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: {
      sourceGroupId: null,
      tabId: 0,
      targetGroupId: 'G1',
      targetGroupTabIndex: 0,
      targetOrderIndex: 0,
    },
    policy,
    rawDropTarget: { orderIndex: 0, targetGroup: { groupId: 'G1', tabIndex: 0 } },
    sourceGroupId: null,
    tabGroups: groups,
    tabOrder: [0, 1, 2, 3, 4],
  })

  assert.deepEqual(decision.targetGroup, { groupId: 'G1', tabIndex: 0 })
  assert.equal(decision.memory.lastExitedGroupId, null)
})

test('external top membership still exits while dragging upward through hold zone', () => {
  const groups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [1, 2, 3], collapsed: false, createdAt: 1 },
  ]
  const groupBoundaries = new Map<string, { bottom: number; top: number }>([
    ['G1', { top: 100, bottom: 240 }],
  ])

  const decision = decideSidebarTabDrag({
    currentGroupId: null,
    direction: 'up',
    draggedTabIds: [0],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 122,
      projectedDraggedTabCenter: 105,
      projectedDraggedTabTop: 88,
    },
    leadingEdgeDropTarget: { orderIndex: 0, targetGroup: { groupId: 'G1', tabIndex: 0 } },
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: {
      sourceGroupId: null,
      tabId: 0,
      targetGroupId: 'G1',
      targetGroupTabIndex: 0,
      targetOrderIndex: 0,
    },
    policy,
    rawDropTarget: { orderIndex: 0, targetGroup: { groupId: 'G1', tabIndex: 0 } },
    sourceGroupId: null,
    tabGroups: groups,
    tabOrder: [0, 1, 2, 3, 4],
  })

  assert.equal(decision.targetGroup, null)
  assert.equal(decision.memory.lastExitedGroupId, 'G1')
  assert.equal(decision.memory.lastExitedGroupDirection, 'up')
})

test('same-group top placement stays grouped while dragging downward near group top', () => {
  const groups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [1, 2, 3], collapsed: false, createdAt: 1 },
  ]
  const groupBoundaries = new Map<string, { bottom: number; top: number }>([
    ['G1', { top: 100, bottom: 240 }],
  ])

  const decision = decideSidebarTabDrag({
    currentGroupId: 'G1',
    direction: 'down',
    draggedTabIds: [1],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 122,
      projectedDraggedTabCenter: 105,
      projectedDraggedTabTop: 88,
    },
    leadingEdgeDropTarget: { orderIndex: 1, targetGroup: { groupId: 'G1', tabIndex: 0 } },
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: {
      sourceGroupId: 'G1',
      tabId: 1,
      targetGroupId: 'G1',
      targetGroupTabIndex: 0,
      targetOrderIndex: 1,
    },
    policy,
    rawDropTarget: { orderIndex: 1, targetGroup: { groupId: 'G1', tabIndex: 0 } },
    sourceGroupId: 'G1',
    tabGroups: groups,
    tabOrder: [0, 1, 2, 3, 4],
  })

  assert.deepEqual(decision.targetGroup, { groupId: 'G1', tabIndex: 0 })
  assert.equal(decision.memory.lastExitedGroupId, null)
})

test('screenshot layout keeps a top tab ungrouped between Group 1 and Group 2', () => {
  const transitions = simulate({
    drag: [0],
    groups: [
      { id: 'G1', name: 'Group 1', tabIds: [1, 2, 3], collapsed: false, createdAt: 1 },
      { id: 'G2', name: 'Group 2', tabIds: [5], collapsed: false, createdAt: 2 },
    ],
    order: [0, 1, 2, 3, 4, 5, 6],
    sourceGroupId: null,
    y: range(-20, 260),
  })

  assert.deepEqual(transitions, [
    'none@0/normal',
    'G1:0@0/grouped',
    'G1:1@1/grouped',
    'G1:2@2/grouped',
    'G1:3@3/grouped',
    'none@3/normal',
    'none@4/normal',
    'G2:0@4/grouped',
  ])
  assertHasNeutralBetween(transitions, 'G1', 'G2')
})

test('same-group top exit happens when the dragged row top reaches group top', () => {
  const transitions = simulate({
    drag: [1],
    groups: [
      { id: 'G1', name: 'Group 1', tabIds: [1, 2, 3], collapsed: false, createdAt: 1 },
    ],
    order: [0, 1, 2, 3, 4],
    sourceGroupId: 'G1',
    y: range(120, -40),
  })

  assert.deepEqual(transitions.slice(0, 3), [
    'G1:0@1/grouped',
    'none@1/normal',
    'none@0/normal',
  ])
})

test('pass-through top exit matches same-group top exit timing', () => {
  const trace = simulateTrace({
    drag: [4],
    groups: [
      { id: 'G1', name: 'Group 1', tabIds: [1, 2, 3], collapsed: false, createdAt: 1 },
    ],
    order: [0, 1, 2, 3, 4],
    sourceGroupId: null,
    y: range(220, -40),
  })

  const firstTopMembershipIndex = trace.findIndex((entry) =>
    entry.targetGroup?.groupId === 'G1' &&
    entry.targetGroup.tabIndex === 0
  )
  assert.notEqual(firstTopMembershipIndex, -1)

  const firstTopExit = trace
    .slice(firstTopMembershipIndex + 1)
    .find((entry) => entry.targetGroup === null)
  assert.ok(firstTopExit)
  assert.equal(firstTopExit.orderIndex, 1)
  assert.deepEqual(firstTopExit.order, [0, 4, 1, 2, 3])
})

test('grouped source tab can top-exit a different pending target group', () => {
  const groups: TabGroup[] = [
    { id: 'A', name: 'Group A', tabIds: [1, 2], collapsed: false, createdAt: 1 },
    { id: 'B', name: 'Group B', tabIds: [3, 4], collapsed: false, createdAt: 2 },
  ]
  const groupBoundaries = new Map<string, { bottom: number; top: number }>([
    ['A', { top: 180, bottom: 290 }],
    ['B', { top: 40, bottom: 150 }],
  ])

  const decision = decideSidebarTabDrag({
    currentGroupId: 'B',
    direction: 'up',
    draggedTabIds: [1],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 50,
      projectedDraggedTabCenter: 56,
      projectedDraggedTabTop: 22,
    },
    leadingEdgeDropTarget: { orderIndex: 0, targetGroup: { groupId: 'B', tabIndex: 0 } },
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: {
      sourceGroupId: 'A',
      tabId: 1,
      targetGroupId: 'B',
      targetGroupTabIndex: 0,
      targetOrderIndex: 0,
    },
    policy,
    rawDropTarget: { orderIndex: 0, targetGroup: { groupId: 'B', tabIndex: 0 } },
    sourceGroupId: 'A',
    tabGroups: groups,
    tabOrder: [1, 2, 3, 4, 5],
  })

  assert.equal(decision.targetGroup, null)
  assert.equal(decision.neutralReason, 'exited-group')
  assert.equal(decision.previewState.kind, 'exitingGroup')
  assert.equal(decision.previewState.targetGroupId, 'B')
  assert.equal(decision.memory.lastExitedGroupId, 'B')
})

test('grouped source tab exits target group before entering another group above it', () => {
  const transitions = simulate({
    drag: [5],
    groups: [
      { id: 'A', name: 'Group A', tabIds: [5, 6], collapsed: false, createdAt: 1 },
      { id: 'B', name: 'Group B', tabIds: [3, 4], collapsed: false, createdAt: 2 },
      { id: 'C', name: 'Group C', tabIds: [1, 2], collapsed: false, createdAt: 3 },
    ],
    order: [1, 2, 3, 4, 5, 6, 7],
    sourceGroupId: 'A',
    y: range(250, -30),
  })

  assertHasNeutralBetween(transitions, 'B', 'C')
})

test('grouped source target top exit survives a small direction reversal', () => {
  const groups: TabGroup[] = [
    { id: 'A', name: 'Group A', tabIds: [1, 2], collapsed: false, createdAt: 1 },
    { id: 'B', name: 'Group B', tabIds: [3, 4], collapsed: false, createdAt: 2 },
  ]
  const groupBoundaries = new Map<string, { bottom: number; top: number }>([
    ['A', { top: 180, bottom: 290 }],
    ['B', { top: 40, bottom: 150 }],
  ])
  let memory: SidebarDragMemory = { lastExitedGroupDirection: null, lastExitedGroupId: null }
  const pendingMembership: SidebarPendingGroupDrop = {
    sourceGroupId: 'A',
    tabId: 1,
    targetGroupId: 'B',
    targetGroupTabIndex: 0,
    targetOrderIndex: 0,
  }

  const exited = decideSidebarTabDrag({
    currentGroupId: 'B',
    direction: 'up',
    draggedTabIds: [1],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 50,
      projectedDraggedTabCenter: 56,
      projectedDraggedTabTop: 22,
    },
    leadingEdgeDropTarget: { orderIndex: 0, targetGroup: { groupId: 'B', tabIndex: 0 } },
    memory,
    pendingMembership,
    policy,
    rawDropTarget: { orderIndex: 0, targetGroup: { groupId: 'B', tabIndex: 0 } },
    sourceGroupId: 'A',
    tabGroups: groups,
    tabOrder: [1, 2, 3, 4, 5],
  })
  memory = exited.memory

  const reversed = decideSidebarTabDrag({
    currentGroupId: 'B',
    direction: 'down',
    draggedTabIds: [1],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 53,
      projectedDraggedTabCenter: 55,
      projectedDraggedTabTop: 21,
    },
    leadingEdgeDropTarget: { orderIndex: 0, targetGroup: { groupId: 'B', tabIndex: 0 } },
    memory,
    pendingMembership,
    policy,
    rawDropTarget: { orderIndex: 0, targetGroup: { groupId: 'B', tabIndex: 0 } },
    sourceGroupId: 'A',
    tabGroups: groups,
    tabOrder: [1, 2, 3, 4, 5],
  })

  assert.equal(reversed.targetGroup, null)
  assert.equal(reversed.memory.lastExitedGroupId, 'B')
})

test('top-exit memory prevents immediate re-entry after pending membership clears', () => {
  const groups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [1, 2], collapsed: false, createdAt: 1 },
    { id: 'G2', name: 'Group 2', tabIds: [4, 5], collapsed: false, createdAt: 2 },
  ]
  const order = [1, 2, 3, 6, 4, 5]
  const slots = buildSlots(order, groups)
  const groupBoundaries = new Map(groups.map((group) => [group.id, groupBoundary(slots, group.id, [6])] as const))

  const decision = decideSidebarTabDrag({
    currentGroupId: null,
    direction: 'up',
    draggedTabIds: [6],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 350,
      projectedDraggedTabCenter: 333,
      projectedDraggedTabTop: 316,
    },
    leadingEdgeDropTarget: { orderIndex: 3, targetGroup: { groupId: 'G2', tabIndex: 0 } },
    memory: { lastExitedGroupDirection: 'up', lastExitedGroupId: 'G2' },
    pendingMembership: null,
    policy,
    rawDropTarget: { orderIndex: 3, targetGroup: { groupId: 'G2', tabIndex: 0 } },
    sourceGroupId: null,
    tabGroups: groups,
    tabOrder: order,
  })

  assert.equal(decision.targetGroup, null)
  assert.equal(decision.memory.lastExitedGroupId, 'G2')
})

test('cross-group exit memory clears after dragging fully past the exited group', () => {
  const groups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [1, 2], collapsed: false, createdAt: 1 },
    { id: 'G2', name: 'Group 2', tabIds: [6, 7], collapsed: false, createdAt: 2 },
  ]
  const groupBoundaries = new Map<string, { bottom: number; top: number }>([
    ['G1', { top: 200, bottom: 310 }],
    ['G2', { top: 436, bottom: 546 }],
  ])

  const decision = decideSidebarTabDrag({
    currentGroupId: null,
    direction: 'up',
    draggedTabIds: [8],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 322,
      projectedDraggedTabCenter: 305,
      projectedDraggedTabTop: 288,
    },
    leadingEdgeDropTarget: { orderIndex: 3, targetGroup: { groupId: 'G1', tabIndex: 2 } },
    memory: { lastExitedGroupDirection: 'up', lastExitedGroupId: 'G2' },
    pendingMembership: null,
    policy,
    rawDropTarget: { orderIndex: 3, targetGroup: { groupId: 'G1', tabIndex: 2 } },
    sourceGroupId: null,
    tabGroups: groups,
    tabOrder: [1, 2, 3, 4, 5, 8, 6, 7],
  })

  assert.deepEqual(decision.targetGroup, { groupId: 'G1', tabIndex: 2 })
  assert.equal(decision.memory.lastExitedGroupId, null)
})

test('bottom pass-through membership exits once the center clears the bottom resolver line', () => {
  const groups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [1, 2, 3], collapsed: false, createdAt: 1 },
  ]
  const groupBoundaries = new Map<string, { bottom: number; top: number }>([
    ['G1', { top: 100, bottom: 200 }],
  ])

  const decision = decideSidebarTabDrag({
    currentGroupId: null,
    direction: 'down',
    draggedTabIds: [4],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 228,
      projectedDraggedTabCenter: 211,
      projectedDraggedTabTop: 194,
    },
    leadingEdgeDropTarget: { orderIndex: 4, targetGroup: null },
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: {
      sourceGroupId: null,
      tabId: 4,
      targetGroupId: 'G1',
      targetGroupTabIndex: 3,
      targetOrderIndex: 3,
    },
    policy,
    rawDropTarget: { orderIndex: 4, targetGroup: null },
    sourceGroupId: null,
    tabGroups: groups,
    tabOrder: [1, 2, 3, 4, 5],
  })

  assert.equal(decision.targetGroup, null)
  assert.equal(decision.previewState.kind, 'exitingGroup')
})

test('external pending membership stays grouped while pointer remains inside group bounds', () => {
  const groups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [1, 2, 3], collapsed: false, createdAt: 1 },
  ]
  const groupBoundaries = new Map<string, { bottom: number; top: number }>([
    ['G1', { top: 100, bottom: 240 }],
  ])

  const decision = decideSidebarTabDrag({
    currentGroupId: null,
    direction: 'up',
    draggedTabIds: [4],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 230,
      projectedDraggedTabCenter: 213,
      projectedDraggedTabTop: 196,
    },
    leadingEdgeDropTarget: { orderIndex: 4, targetGroup: null },
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: {
      sourceGroupId: null,
      tabId: 4,
      targetGroupId: 'G1',
      targetGroupTabIndex: 2,
      targetOrderIndex: 3,
    },
    policy,
    rawDropTarget: { orderIndex: 4, targetGroup: null },
    sourceGroupId: null,
    tabGroups: groups,
    tabOrder: [1, 2, 4, 3, 5],
  })

  assert.deepEqual(decision.targetGroup, { groupId: 'G1', tabIndex: 2 })
})

test('bottom entry gate does not neutralize an already pending group membership', () => {
  const groups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [1, 2, 3], collapsed: false, createdAt: 1 },
  ]
  const groupBoundaries = new Map<string, { bottom: number; top: number }>([
    ['G1', { top: 100, bottom: 240 }],
  ])

  const decision = decideSidebarTabDrag({
    currentGroupId: null,
    direction: 'up',
    draggedTabIds: [4],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 271,
      projectedDraggedTabCenter: 254,
      projectedDraggedTabTop: 237,
    },
    leadingEdgeDropTarget: { orderIndex: 4, targetGroup: { groupId: 'G1', tabIndex: 3 } },
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: {
      sourceGroupId: null,
      tabId: 4,
      targetGroupId: 'G1',
      targetGroupTabIndex: 3,
      targetOrderIndex: 4,
    },
    policy,
    rawDropTarget: { orderIndex: 4, targetGroup: { groupId: 'G1', tabIndex: 3 } },
    sourceGroupId: null,
    tabGroups: groups,
    tabOrder: [1, 2, 3, 4, 5],
  })

  assert.deepEqual(decision.targetGroup, { groupId: 'G1', tabIndex: 3 })
})

test('external pending group tab uses leading edge to reorder downward after reversing upward', () => {
  const groups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [1], collapsed: false, createdAt: 1 },
  ]
  const groupBoundaries = new Map<string, { bottom: number; top: number }>([
    ['G1', { top: 100, bottom: 168 }],
  ])

  const decision = decideSidebarTabDrag({
    currentGroupId: null,
    direction: 'down',
    draggedTabIds: [2],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 168,
      projectedDraggedTabCenter: 151,
      projectedDraggedTabTop: 134,
    },
    leadingEdgeDropTarget: { orderIndex: 1, targetGroup: { groupId: 'G1', tabIndex: 1 } },
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: {
      sourceGroupId: null,
      tabId: 2,
      targetGroupId: 'G1',
      targetGroupTabIndex: 0,
      targetOrderIndex: 0,
    },
    policy,
    rawDropTarget: { orderIndex: 1, targetGroup: null },
    sourceGroupId: null,
    tabGroups: groups,
    tabOrder: [2, 1, 3],
  })

  assert.deepEqual(decision.targetGroup, { groupId: 'G1', tabIndex: 1 })
  assert.equal(decision.orderIndex, 1)
})

test('external pending top slot reorders down before it can bottom-exit the group', () => {
  const groups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [1], collapsed: false, createdAt: 1 },
  ]
  const groupBoundaries = new Map<string, { bottom: number; top: number }>([
    ['G1', { top: 177, bottom: 249 }],
  ])

  const decision = decideSidebarTabDrag({
    currentGroupId: null,
    direction: 'down',
    draggedTabIds: [6],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 287.25,
      projectedDraggedTabCenter: 270.25,
      projectedDraggedTabTop: 253.25,
    },
    leadingEdgeDropTarget: { orderIndex: 3, targetGroup: null },
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: {
      sourceGroupId: null,
      tabId: 6,
      targetGroupId: 'G1',
      targetGroupTabIndex: 0,
      targetOrderIndex: 2,
    },
    policy,
    rawDropTarget: { orderIndex: 3, targetGroup: { groupId: 'G1', tabIndex: 1 } },
    sourceGroupId: null,
    tabGroups: groups,
    tabOrder: [4, 2, 6, 1],
  })

  assert.deepEqual(decision.targetGroup, { groupId: 'G1', tabIndex: 1 })
  assert.equal(decision.previewState.kind, 'insideGroup')
})

test('external pending bottom slot can exit through the group bottom hysteresis line', () => {
  const groups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [1], collapsed: false, createdAt: 1 },
  ]
  const groupBoundaries = new Map<string, { bottom: number; top: number }>([
    ['G1', { top: 177, bottom: 249 }],
  ])

  const decision = decideSidebarTabDrag({
    currentGroupId: null,
    direction: 'down',
    draggedTabIds: [6],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 287.25,
      projectedDraggedTabCenter: 270.25,
      projectedDraggedTabTop: 253.25,
    },
    leadingEdgeDropTarget: { orderIndex: 3, targetGroup: null },
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: {
      sourceGroupId: null,
      tabId: 6,
      targetGroupId: 'G1',
      targetGroupTabIndex: 1,
      targetOrderIndex: 3,
    },
    policy,
    rawDropTarget: { orderIndex: 3, targetGroup: { groupId: 'G1', tabIndex: 1 } },
    sourceGroupId: null,
    tabGroups: groups,
    tabOrder: [4, 2, 1, 6],
  })

  assert.equal(decision.targetGroup, null)
  assert.equal(decision.previewState.kind, 'exitingGroup')
  assert.deepEqual(decision.memory, {
    lastExitedGroupDirection: 'down',
    lastExitedGroupId: 'G1',
  })
})

test('external bottom exit follows the slot resolver bottom line instead of bottom entry hysteresis', () => {
  const groupBottom = 240
  const groupBoundaries = new Map<string, { bottom: number; top: number }>([
    ['G1', { top: 100, bottom: groupBottom }],
  ])
  const groups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [1, 2, 3], collapsed: false, createdAt: 1 },
  ]
  const exitLine = groupBottom + policy.bottomExitCenterOffsetPx
  const lateEntryLine = groupBottom - policy.bottomEntryCenterInsetPx
  assert.ok(exitLine < lateEntryLine)

  const atLine = decideSidebarTabDrag({
    currentGroupId: null,
    direction: 'down',
    draggedTabIds: [4],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: exitLine + ROW_HEIGHT / 2,
      projectedDraggedTabCenter: exitLine,
      projectedDraggedTabTop: exitLine - ROW_HEIGHT / 2,
    },
    leadingEdgeDropTarget: { orderIndex: 3, targetGroup: null },
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: {
      sourceGroupId: null,
      tabId: 4,
      targetGroupId: 'G1',
      targetGroupTabIndex: 3,
      targetOrderIndex: 3,
    },
    policy,
    rawDropTarget: { orderIndex: 3, targetGroup: null },
    sourceGroupId: null,
    tabGroups: groups,
    tabOrder: [1, 2, 3, 4, 5],
  })
  const afterLine = decideSidebarTabDrag({
    currentGroupId: null,
    direction: 'down',
    draggedTabIds: [4],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: exitLine + 1 + ROW_HEIGHT / 2,
      projectedDraggedTabCenter: exitLine + 1,
      projectedDraggedTabTop: exitLine + 1 - ROW_HEIGHT / 2,
    },
    leadingEdgeDropTarget: { orderIndex: 3, targetGroup: null },
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: {
      sourceGroupId: null,
      tabId: 4,
      targetGroupId: 'G1',
      targetGroupTabIndex: 3,
      targetOrderIndex: 3,
    },
    policy,
    rawDropTarget: { orderIndex: 3, targetGroup: null },
    sourceGroupId: null,
    tabGroups: groups,
    tabOrder: [1, 2, 3, 4, 5],
  })

  assert.deepEqual(atLine.targetGroup, { groupId: 'G1', tabIndex: 3 })
  assert.equal(afterLine.targetGroup, null)
  assert.equal(afterLine.previewState.kind, 'exitingGroup')
})

test('captured reverse drag reorders from group top to bottom before exiting', () => {
  const groups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [1], collapsed: false, createdAt: 1 },
  ]
  const groupBoundaries = new Map<string, { bottom: number; top: number }>([
    ['G1', { top: 177, bottom: 249 }],
  ])
  let memory: SidebarDragMemory = { lastExitedGroupDirection: null, lastExitedGroupId: null }
  let pendingMembership: SidebarPendingGroupDrop | null = {
    sourceGroupId: null,
    tabId: 6,
    targetGroupId: 'G1',
    targetGroupTabIndex: 0,
    targetOrderIndex: 2,
  }

  const topHoldDecision = decideSidebarTabDrag({
    currentGroupId: null,
    direction: 'down',
    draggedTabIds: [6],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 285.93,
      projectedDraggedTabCenter: 268.93,
      projectedDraggedTabTop: 251.93,
    },
    leadingEdgeDropTarget: { orderIndex: 2, targetGroup: { groupId: 'G1', tabIndex: 0 } },
    memory,
    pendingMembership,
    policy,
    rawDropTarget: { orderIndex: 2, targetGroup: { groupId: 'G1', tabIndex: 0 } },
    sourceGroupId: null,
    tabGroups: groups,
    tabOrder: [4, 2, 6, 1],
  })
  assert.deepEqual(topHoldDecision.targetGroup, { groupId: 'G1', tabIndex: 0 })
  assert.equal(topHoldDecision.previewState.kind, 'insideGroup')
  memory = topHoldDecision.memory

  const bottomReorderDecision = decideSidebarTabDrag({
    currentGroupId: null,
    direction: 'down',
    draggedTabIds: [6],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 287.25,
      projectedDraggedTabCenter: 270.25,
      projectedDraggedTabTop: 253.25,
    },
    leadingEdgeDropTarget: { orderIndex: 3, targetGroup: null },
    memory,
    pendingMembership,
    policy,
    rawDropTarget: { orderIndex: 3, targetGroup: { groupId: 'G1', tabIndex: 1 } },
    sourceGroupId: null,
    tabGroups: groups,
    tabOrder: [4, 2, 6, 1],
  })
  assert.deepEqual(bottomReorderDecision.targetGroup, { groupId: 'G1', tabIndex: 1 })
  assert.equal(bottomReorderDecision.previewState.kind, 'insideGroup')
  memory = bottomReorderDecision.memory
  pendingMembership = {
    sourceGroupId: null,
    tabId: 6,
    targetGroupId: 'G1',
    targetGroupTabIndex: 1,
    targetOrderIndex: 3,
  }

  const exitDecision = decideSidebarTabDrag({
    currentGroupId: null,
    direction: 'down',
    draggedTabIds: [6],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 288.5,
      projectedDraggedTabCenter: 271.5,
      projectedDraggedTabTop: 254.5,
    },
    leadingEdgeDropTarget: { orderIndex: 3, targetGroup: null },
    memory,
    pendingMembership,
    policy,
    rawDropTarget: { orderIndex: 3, targetGroup: { groupId: 'G1', tabIndex: 1 } },
    sourceGroupId: null,
    tabGroups: groups,
    tabOrder: [4, 2, 1, 6],
  })
  assert.equal(exitDecision.targetGroup, null)
  assert.equal(exitDecision.previewState.kind, 'exitingGroup')
})

test('external pending membership stays grouped until it reaches the bottom slot', () => {
  const groups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [1, 2, 3, 5], collapsed: false, createdAt: 1 },
  ]
  const groupBoundaries = new Map<string, { bottom: number; top: number }>([
    ['G1', { top: 100, bottom: 240 }],
  ])

  const decision = decideSidebarTabDrag({
    currentGroupId: null,
    direction: 'down',
    draggedTabIds: [4],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 267,
      projectedDraggedTabCenter: 250,
      projectedDraggedTabTop: 233,
    },
    leadingEdgeDropTarget: { orderIndex: 4, targetGroup: null },
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: {
      sourceGroupId: null,
      tabId: 4,
      targetGroupId: 'G1',
      targetGroupTabIndex: 3,
      targetOrderIndex: 4,
    },
    policy,
    rawDropTarget: { orderIndex: 4, targetGroup: null },
    sourceGroupId: null,
    tabGroups: groups,
    tabOrder: [1, 2, 3, 4, 5, 6],
  })

  assert.deepEqual(decision.targetGroup, { groupId: 'G1', tabIndex: 3 })
  assert.equal(decision.previewState.kind, 'insideGroup')
})

test('same-group bottom exit uses the same prepared bottom exit line as external drags', () => {
  const stableGroupBottom = 180
  const bottomLine = stableGroupBottom + policy.bottomExitCenterOffsetPx
  const lateEntryLine = stableGroupBottom - policy.bottomEntryCenterInsetPx
  assert.ok(bottomLine < lateEntryLine)
  const groupBoundaries = new Map<string, { bottom: number; top: number }>([
    ['G1', { top: 100, bottom: stableGroupBottom }],
  ])
  const geometryAt = (projectedDraggedTabCenter: number) => ({
    groupBoundaries,
    projectedDraggedTabBottom: projectedDraggedTabCenter + ROW_HEIGHT / 2,
    projectedDraggedTabCenter,
    projectedDraggedTabTop: projectedDraggedTabCenter - ROW_HEIGHT / 2,
  })
  const externalGroups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [1], collapsed: false, createdAt: 1 },
  ]
  const sameGroupGroups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [1, 2], collapsed: false, createdAt: 1 },
  ]

  const externalAtLine = decideSidebarTabDrag({
    currentGroupId: null,
    direction: 'down',
    draggedTabIds: [2],
    geometry: geometryAt(bottomLine),
    leadingEdgeDropTarget: { orderIndex: 1, targetGroup: null },
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: {
      sourceGroupId: null,
      tabId: 2,
      targetGroupId: 'G1',
      targetGroupTabIndex: 1,
      targetOrderIndex: 1,
    },
    policy,
    rawDropTarget: { orderIndex: 1, targetGroup: null },
    sourceGroupId: null,
    tabGroups: externalGroups,
    tabOrder: [1, 2],
  })
  const externalAfterLine = decideSidebarTabDrag({
    currentGroupId: null,
    direction: 'down',
    draggedTabIds: [2],
    geometry: geometryAt(bottomLine + 1),
    leadingEdgeDropTarget: { orderIndex: 1, targetGroup: null },
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: {
      sourceGroupId: null,
      tabId: 2,
      targetGroupId: 'G1',
      targetGroupTabIndex: 1,
      targetOrderIndex: 1,
    },
    policy,
    rawDropTarget: { orderIndex: 1, targetGroup: null },
    sourceGroupId: null,
    tabGroups: externalGroups,
    tabOrder: [1, 2],
  })
  const sameGroupAtLine = decideSidebarTabDrag({
    currentGroupId: 'G1',
    direction: 'down',
    draggedTabIds: [2],
    geometry: geometryAt(bottomLine),
    leadingEdgeDropTarget: { orderIndex: 1, targetGroup: null },
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: null,
    policy,
    rawDropTarget: { orderIndex: 1, targetGroup: { groupId: 'G1', tabIndex: 1 } },
    sourceGroupId: 'G1',
    tabGroups: sameGroupGroups,
    tabOrder: [1, 2],
  })
  const sameGroupAfterLine = decideSidebarTabDrag({
    currentGroupId: 'G1',
    direction: 'down',
    draggedTabIds: [2],
    geometry: geometryAt(bottomLine + 1),
    leadingEdgeDropTarget: { orderIndex: 1, targetGroup: null },
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: null,
    policy,
    rawDropTarget: { orderIndex: 1, targetGroup: { groupId: 'G1', tabIndex: 1 } },
    sourceGroupId: 'G1',
    tabGroups: sameGroupGroups,
    tabOrder: [1, 2],
  })

  assert.deepEqual(externalAtLine.targetGroup, { groupId: 'G1', tabIndex: 1 })
  assert.equal(externalAfterLine.targetGroup, null)
  assert.deepEqual(sameGroupAtLine.targetGroup, { groupId: 'G1', tabIndex: 1 })
  assert.equal(sameGroupAfterLine.targetGroup, null)
  assert.equal(sameGroupAfterLine.memory.lastExitedGroupId, 'G1')
  assert.equal(sameGroupAfterLine.memory.lastExitedGroupDirection, 'down')
})

test('same-group bottom drag does not fall back when leading edge reaches outside band', () => {
  const stableGroupBottom = 156
  const groupBoundaries = new Map<string, { bottom: number; top: number }>([
    ['G1', { top: 8, bottom: stableGroupBottom }],
  ])
  const groups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [1, 2, 3], collapsed: false, createdAt: 1 },
  ]
  const bottomSlot = {
    orderIndex: 2,
    targetGroup: { groupId: 'G1', tabIndex: 2 },
  }
  const leadingEdgeOutsideBottom = {
    orderIndex: 2,
    targetGroup: null,
  }
  const geometry = {
    groupBoundaries,
    projectedDraggedTabBottom: 161,
    projectedDraggedTabCenter: 144,
    projectedDraggedTabTop: 127,
  }

  const fastDragDecision = decideSidebarTabDrag({
    currentGroupId: 'G1',
    direction: 'down',
    draggedTabIds: [2],
    geometry,
    leadingEdgeDropTarget: leadingEdgeOutsideBottom,
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: null,
    policy,
    rawDropTarget: bottomSlot,
    sourceGroupId: 'G1',
    tabGroups: groups,
    tabOrder: [1, 2, 3, 4],
  })
  const pendingBottomDecision = decideSidebarTabDrag({
    currentGroupId: 'G1',
    direction: 'down',
    draggedTabIds: [2],
    geometry,
    leadingEdgeDropTarget: leadingEdgeOutsideBottom,
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: {
      sourceGroupId: 'G1',
      tabId: 2,
      tabIds: [2],
      targetGroupId: 'G1',
      targetGroupTabIndex: 2,
      targetOrderIndex: 2,
    },
    policy,
    rawDropTarget: bottomSlot,
    sourceGroupId: 'G1',
    tabGroups: groups,
    tabOrder: [1, 2, 3, 4],
  })

  assert.deepEqual(fastDragDecision.targetGroup, { groupId: 'G1', tabIndex: 2 })
  assert.deepEqual(fastDragDecision.previewState, {
    direction: 'down',
    kind: 'insideGroup',
    sourceGroupId: 'G1',
    targetGroupId: 'G1',
    targetGroupTabIndex: 2,
    targetOrderIndex: 2,
  })
  assert.deepEqual(pendingBottomDecision.targetGroup, { groupId: 'G1', tabIndex: 2 })
  assert.deepEqual(pendingBottomDecision.previewState, {
    direction: 'down',
    kind: 'insideGroup',
    sourceGroupId: 'G1',
    targetGroupId: 'G1',
    targetGroupTabIndex: 2,
    targetOrderIndex: 2,
  })
})

test('same-group bottom drag keeps order index and group index paired at bottom edge', () => {
  const groupBoundaries = new Map<string, { bottom: number; top: number }>([
    ['G1', { top: 8, bottom: 156 }],
  ])
  const groups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [1, 2, 3], collapsed: false, createdAt: 1 },
  ]

  const decision = decideSidebarTabDrag({
    currentGroupId: 'G1',
    direction: 'down',
    draggedTabIds: [2],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 147,
      projectedDraggedTabCenter: 130,
      projectedDraggedTabTop: 113,
    },
    leadingEdgeDropTarget: {
      orderIndex: 2,
      targetGroup: null,
    },
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: {
      sourceGroupId: 'G1',
      tabId: 2,
      tabIds: [2],
      targetGroupId: 'G1',
      targetGroupTabIndex: 2,
      targetOrderIndex: 2,
    },
    policy,
    rawDropTarget: {
      orderIndex: 1,
      targetGroup: { groupId: 'G1', tabIndex: 1 },
    },
    sourceGroupId: 'G1',
    tabGroups: groups,
    tabOrder: [1, 2, 3, 4],
  })

  assert.deepEqual(decision.targetGroup, { groupId: 'G1', tabIndex: 2 })
  assert.deepEqual(decision.previewState, {
    direction: 'down',
    kind: 'insideGroup',
    sourceGroupId: 'G1',
    targetGroupId: 'G1',
    targetGroupTabIndex: 2,
    targetOrderIndex: 2,
  })
})

test('external bottom drag keeps order index and group index paired at bottom edge', () => {
  const groupBoundaries = new Map<string, { bottom: number; top: number }>([
    ['G1', { top: 46, bottom: 156 }],
  ])
  const groups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [2, 3], collapsed: false, createdAt: 1 },
  ]

  const decision = decideSidebarTabDrag({
    currentGroupId: null,
    direction: 'down',
    draggedTabIds: [1],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 147,
      projectedDraggedTabCenter: 130,
      projectedDraggedTabTop: 113,
    },
    leadingEdgeDropTarget: {
      orderIndex: 2,
      targetGroup: null,
    },
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: {
      sourceGroupId: null,
      tabId: 1,
      tabIds: [1],
      targetGroupId: 'G1',
      targetGroupTabIndex: 2,
      targetOrderIndex: 2,
    },
    policy,
    rawDropTarget: {
      orderIndex: 1,
      targetGroup: { groupId: 'G1', tabIndex: 1 },
    },
    sourceGroupId: null,
    tabGroups: groups,
    tabOrder: [1, 2, 3, 4],
  })

  assert.deepEqual(decision.targetGroup, { groupId: 'G1', tabIndex: 2 })
  assert.deepEqual(decision.previewState, {
    direction: 'down',
    kind: 'insideGroup',
    sourceGroupId: null,
    targetGroupId: 'G1',
    targetGroupTabIndex: 2,
    targetOrderIndex: 2,
  })
})

test('same-group top drag keeps the first in-group slot when leading edge reaches outside band', () => {
  const groupBoundaries = new Map<string, { bottom: number; top: number }>([
    ['G1', { top: 8, bottom: 156 }],
  ])
  const groups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [1, 2, 3], collapsed: false, createdAt: 1 },
  ]

  const decision = decideSidebarTabDrag({
    currentGroupId: 'G1',
    direction: 'up',
    draggedTabIds: [2],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 74,
      projectedDraggedTabCenter: 57,
      projectedDraggedTabTop: 40,
    },
    leadingEdgeDropTarget: {
      orderIndex: 1,
      targetGroup: null,
    },
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: {
      sourceGroupId: 'G1',
      tabId: 2,
      tabIds: [2],
      targetGroupId: 'G1',
      targetGroupTabIndex: 0,
      targetOrderIndex: 0,
    },
    policy,
    rawDropTarget: {
      orderIndex: 0,
      targetGroup: { groupId: 'G1', tabIndex: 0 },
    },
    sourceGroupId: 'G1',
    tabGroups: groups,
    tabOrder: [1, 2, 3, 4],
  })

  assert.deepEqual(decision.targetGroup, { groupId: 'G1', tabIndex: 0 })
  assert.deepEqual(decision.previewState, {
    direction: 'up',
    kind: 'insideGroup',
    sourceGroupId: 'G1',
    targetGroupId: 'G1',
    targetGroupTabIndex: 0,
    targetOrderIndex: 0,
  })
})

test('simulation: source-group bottom exit and re-entry use distinct live layout lines', () => {
  type LiveEntry = {
    leaves: { tabId: number }[]
    slotId: string
    tabId: number
  }
  type LiveFrame = {
    layout: SidebarLayoutSnapshot<LiveEntry>
    rectForSlot: (slot: SidebarTabGroupSlot<LiveEntry>) => Rect | null
    slots: SidebarTabGroupSlot<LiveEntry>[]
  }
  type LiveState = {
    groups: TabGroup[]
    memory: SidebarDragMemory
    order: number[]
    pending: SidebarDragPreviewProjection | null
    sourceGroupId: string
  }

  const draggedTabIds = [2]
  const draggedTabIdSet = new Set(draggedTabIds)
  const entryForTab = (tabId: number): LiveEntry => ({
    leaves: [{ tabId }],
    slotId: `e${tabId}`,
    tabId,
  })
  const rowKeyForSlot = (slot: SidebarTabGroupSlot<LiveEntry>) => {
    if (slot.kind === 'group-title-slot') return `group-header:${slot.group.id}`
    if (slot.kind === 'group-tab-slot') return `group-tab:${slot.group.id}:${slot.entry.slotId}`
    return `ungrouped-tab:${slot.entry.slotId}`
  }
  const buildLiveFrame = (state: LiveState): LiveFrame => {
    const entries = state.order.map(entryForTab)
    const slots = buildSidebarSlotsWithPlaceholder(
      entries,
      projectSidebarTabGroupsForPreview(state.groups, state.pending),
      (candidate) => candidate.tabId,
      (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
      null,
      'before-dragged-tab',
    )
    const layout = buildSidebarLayoutSnapshot({
      pendingGroupDrop: state.pending,
      slots,
    })
    const rowsByKey = new Map(layout.rows.map((row) => [row.key, row]))
    return {
      layout,
      rectForSlot: (slot) => {
        const row = rowsByKey.get(rowKeyForSlot(slot))
        return row
          ? {
              bottom: row.layout.top + row.layout.height,
              height: row.layout.height,
              top: row.layout.top,
            }
          : null
      },
      slots,
    }
  }
  const reorderLiveBlock = (order: readonly number[], targetOrderIndex: number) =>
    reorderBlock(order, draggedTabIds, targetOrderIndex)
  const groupBoundariesForFrame = (frame: LiveFrame, groups: readonly TabGroup[]) =>
    new Map(groups.map((candidate) => {
      let top: number | null = null
      let bottom: number | null = null
      for (const slot of frame.slots) {
        if (
          (slot.kind !== 'group-title-slot' && slot.kind !== 'group-tab-slot') ||
          slot.group.id !== candidate.id
        ) {
          continue
        }
        const rect = frame.rectForSlot(slot)
        if (!rect) continue
        if (slot.kind === 'group-title-slot') {
          top = rect.top
        }
        if (slot.kind === 'group-title-slot' || !draggedTabIdSet.has(slot.tabId)) {
          bottom = Math.max(bottom ?? Number.NEGATIVE_INFINITY, rect.bottom)
        }
      }
      return [candidate.id, { bottom, top }] as const
    }))
  const resolveLiveDropTarget = (
    frame: LiveFrame,
    pointerY: number,
    bottomExitGroupId: string | null,
  ) => resolveSidebarSlotDropTarget(
    frame.slots,
    draggedTabIds,
    pointerY,
    -12,
    (slot) => sidebarSlotTabIds(slot, (candidate) => candidate.leaves.map((leaf) => leaf.tabId)),
    frame.rectForSlot,
    {
      bottomExitGroupId,
      draggedSlotBoundaryOffsetPx: 10,
      groupTitleTopEntryInsetPx: policy.topEntryCenterInsetPx,
    },
  )
  const step = (state: LiveState, pointerY: number, direction: SidebarDragDirection) => {
    const frame = buildLiveFrame(state)
    const currentGroupId = state.groups.find((candidate) => candidate.tabIds.includes(2))?.id ?? null
    const effectiveCurrentGroupId = state.pending ? state.pending.targetGroupId : currentGroupId
    const rawDropTarget = resolveLiveDropTarget(frame, pointerY, effectiveCurrentGroupId)
    const leadingEdgeDropTarget = resolveLiveDropTarget(
      frame,
      direction === 'up' ? pointerY - ROW_HEIGHT / 2 : pointerY + ROW_HEIGHT / 2,
      effectiveCurrentGroupId,
    )
    const decision = decideSidebarTabDrag({
      currentGroupId,
      direction,
      draggedTabIds,
      geometry: {
        groupBoundaries: groupBoundariesForFrame(frame, state.groups),
        projectedDraggedTabBottom: pointerY + ROW_HEIGHT / 2,
        projectedDraggedTabCenter: pointerY,
        projectedDraggedTabTop: pointerY - ROW_HEIGHT / 2,
      },
      leadingEdgeDropTarget,
      memory: state.memory,
      pendingMembership: state.pending,
      policy,
      rawDropTarget,
      sourceGroupId: state.sourceGroupId,
      tabGroups: state.groups,
      tabOrder: state.order,
    })

    const currentInsertIndex = state.order
      .slice(0, Math.max(0, state.order.findIndex((tabId) => draggedTabIdSet.has(tabId))))
      .filter((tabId) => !draggedTabIdSet.has(tabId))
      .length
    const currentGroupIndex = currentGroupId
      ? state.groups.find((candidate) => candidate.id === currentGroupId)?.tabIds.indexOf(2) ?? -1
      : -1
    const effectiveGroupTabIndex = state.pending
      ? state.pending.targetGroupTabIndex ?? -1
      : currentGroupIndex
    const targetGroupId = decision.targetGroup?.groupId ?? null
    const targetGroupTabIndex = decision.targetGroup?.tabIndex ?? -1
    const groupChanged =
      targetGroupId !== effectiveCurrentGroupId ||
      targetGroupTabIndex !== effectiveGroupTabIndex

    state.memory = decision.memory
    if (decision.orderIndex !== currentInsertIndex || groupChanged) {
      state.order = reorderLiveBlock(state.order, decision.orderIndex)
      state.pending =
        targetGroupId !== state.sourceGroupId || targetGroupId !== null
          ? {
              previewState: decision.previewState,
              sourceGroupId: state.sourceGroupId,
              tabId: 2,
              targetGroupId,
              targetGroupTabIndex: decision.targetGroup?.tabIndex ?? null,
              targetOrderIndex: decision.orderIndex,
            }
          : null
    }

    return decision
  }

  const state: LiveState = {
    groups: [{ id: 'G1', name: 'Group 1', tabIds: [1, 2], collapsed: false, createdAt: 1 }],
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    order: [1, 2],
    pending: null,
    sourceGroupId: 'G1',
  }
  const initialFrame = buildLiveFrame(state)
  const initialBoundary = groupBoundariesForFrame(initialFrame, state.groups).get('G1')
  assert.ok(initialBoundary?.bottom !== null && initialBoundary?.bottom !== undefined)
  const bottomExitLine = initialBoundary.bottom + policy.bottomExitCenterOffsetPx

  assert.deepEqual(step(state, bottomExitLine, 'down').targetGroup, { groupId: 'G1', tabIndex: 1 })
  assert.equal(step(state, bottomExitLine + 1, 'down').targetGroup, null)
  assert.equal(step(state, bottomExitLine + 1, 'up').targetGroup, null)
  assert.equal(step(state, bottomExitLine, 'up').targetGroup, null)
  const reentryFrame = buildLiveFrame(state)
  const reentryBoundary = groupBoundariesForFrame(reentryFrame, state.groups).get('G1')
  assert.ok(reentryBoundary?.bottom !== null && reentryBoundary?.bottom !== undefined)
  const bottomReentryLine = reentryBoundary.bottom - policy.bottomReentryCenterInsetPx
  assert.deepEqual(step(state, bottomReentryLine, 'up').targetGroup, { groupId: 'G1', tabIndex: 0 })
})

test('simulation: empty last-tab placeholder only re-enters while held over the header', () => {
  type LiveEntry = {
    leaves: { tabId: number }[]
    slotId: string
    tabId: number
  }
  const sourceGroup: TabGroup = {
    id: 'G1',
    name: 'Group 1',
    tabIds: [2],
    collapsed: false,
    createdAt: 1,
  }
  const pending: SidebarDragPreviewProjection = {
    previewState: {
      direction: 'down',
      kind: 'outside',
      sourceGroupId: sourceGroup.id,
      targetGroupId: null,
      targetGroupTabIndex: null,
      targetOrderIndex: 1,
    },
    sourceGroupId: sourceGroup.id,
    tabId: 2,
    targetGroupId: null,
    targetGroupTabIndex: null,
    targetOrderIndex: 1,
  }
  const draggedTabIds = [2]
  const entries: LiveEntry[] = [1, 2, 3].map((tabId) => ({
    leaves: [{ tabId }],
    slotId: `e${tabId}`,
    tabId,
  }))
  const slots = buildSidebarSlotsWithPlaceholder(
    entries,
    projectSidebarTabGroupsForPreview([sourceGroup], pending),
    (candidate) => candidate.tabId,
    (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
    {
      draggedTabIds,
      group: sourceGroup,
      tabOrderIndex: 1,
    },
    'before-dragged-tab',
  )
  const layout = buildSidebarLayoutSnapshot({
    pendingGroupDrop: pending,
    slots,
  })
  const rowsByKey = new Map(layout.rows.map((row) => [row.key, row]))
  const rowKeyForSlot = (slot: SidebarTabGroupSlot<LiveEntry>) => {
    if (slot.kind === 'group-title-slot') return `group-header:${slot.group.id}`
    if (slot.kind === 'group-tab-slot') return `group-tab:${slot.group.id}:${slot.entry.slotId}`
    return `ungrouped-tab:${slot.entry.slotId}`
  }
  const rectForSlot = (slot: SidebarTabGroupSlot<LiveEntry>): Rect | null => {
    const row = rowsByKey.get(rowKeyForSlot(slot))
    return row
      ? {
          bottom: row.layout.top + row.layout.height,
          height: row.layout.height,
          top: row.layout.top,
        }
      : null
  }
  const groupHeader = layout.rows.find((row) => row.kind === 'group-header' && row.group.id === sourceGroup.id)
  assert.ok(groupHeader)
  const groupBoundaries = new Map<string, { bottom: number; top: number }>([
    [
      sourceGroup.id,
      {
        bottom: groupHeader.layout.top + groupHeader.layout.height,
        top: groupHeader.layout.top,
      },
    ],
  ])
  const resolveAt = (pointerY: number) => {
    const dropTarget = resolveSidebarSlotDropTarget(
      slots,
      draggedTabIds,
      pointerY,
      -12,
      (slot) => sidebarSlotTabIds(slot, (candidate) => candidate.leaves.map((leaf) => leaf.tabId)),
      rectForSlot,
      {
        bottomExitGroupId: pending.targetGroupId,
        draggedSlotBoundaryOffsetPx: 10,
        groupTitleTopEntryInsetPx: policy.topEntryCenterInsetPx,
      },
    )
    return decideSidebarTabDrag({
      currentGroupId: sourceGroup.id,
      direction: 'up',
      draggedTabIds,
      geometry: {
        groupBoundaries,
        projectedDraggedTabBottom: pointerY + ROW_HEIGHT / 2,
        projectedDraggedTabCenter: pointerY,
        projectedDraggedTabTop: pointerY - ROW_HEIGHT / 2,
      },
      leadingEdgeDropTarget: dropTarget,
      memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
      pendingMembership: pending,
      policy,
      rawDropTarget: dropTarget,
      sourceGroupId: sourceGroup.id,
      tabGroups: [sourceGroup],
      tabOrder: [1, 2, 3],
    })
  }
  const headerTop = groupHeader.layout.top
  const headerBottom = groupHeader.layout.top + groupHeader.layout.height

  assert.equal(resolveAt(headerTop - 1).targetGroup, null)
  assert.deepEqual(resolveAt(headerTop).targetGroup, { groupId: sourceGroup.id, tabIndex: 0 })
  assert.deepEqual(resolveAt(headerBottom - 1).targetGroup, { groupId: sourceGroup.id, tabIndex: 0 })
  assert.equal(resolveAt(headerBottom).targetGroup, null)
})

test('simulation: bottom-exited last-tab placeholder does not flip on a small upward reversal', () => {
  type LiveEntry = {
    leaves: { tabId: number }[]
    slotId: string
    tabId: number
  }
  type LiveState = {
    memory: SidebarDragMemory
    order: number[]
    pending: SidebarDragPreviewProjection
  }
  const sourceGroup: TabGroup = {
    id: 'G1',
    name: 'Group 1',
    tabIds: [1],
    collapsed: false,
    createdAt: 1,
  }
  const draggedTabIds = [1]
  const sourceTabOrderIndex = 0
  const entryForTab = (tabId: number): LiveEntry => ({
    leaves: [{ tabId }],
    slotId: `e${tabId}`,
    tabId,
  })
  const rowKeyForSlot = (slot: SidebarTabGroupSlot<LiveEntry>) => {
    if (slot.kind === 'group-title-slot') return `group-header:${slot.group.id}`
    if (slot.kind === 'group-tab-slot') return `group-tab:${slot.group.id}:${slot.entry.slotId}`
    return `ungrouped-tab:${slot.entry.slotId}`
  }
  const buildFrame = (state: LiveState) => {
    const visualGroups = projectSidebarTabGroupsForPreview([sourceGroup], state.pending)
    const slots = buildSidebarSlotsWithPlaceholder(
      state.order.map(entryForTab),
      visualGroups,
      (candidate) => candidate.tabId,
      (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
      visualGroups.some((group) => group.id === sourceGroup.id)
        ? null
        : {
            draggedTabIds,
            group: sourceGroup,
            tabOrderIndex: sourceTabOrderIndex,
          },
      state.pending.sourceGroupPlaceholderSide ?? 'before-dragged-tab',
    )
    const layout = buildSidebarLayoutSnapshot({
      pendingGroupDrop: state.pending,
      slots,
    })
    const rowsByKey = new Map(layout.rows.map((row) => [row.key, row]))
    return {
      layout,
      rectForSlot: (slot: SidebarTabGroupSlot<LiveEntry>): Rect | null => {
        const row = rowsByKey.get(rowKeyForSlot(slot))
        return row
          ? {
              bottom: row.layout.top + row.layout.height,
              height: row.layout.height,
              top: row.layout.top,
            }
          : null
      },
      slots,
    }
  }
  const groupBoundariesForFrame = (frame: ReturnType<typeof buildFrame>) => {
    const header = frame.layout.rows.find(
      (row) => row.kind === 'group-header' && row.group.id === sourceGroup.id,
    )
    assert.ok(header)
    return new Map<string, { bottom: number; top: number }>([
      [
        sourceGroup.id,
        {
          bottom: header.layout.top + header.layout.height,
          top: header.layout.top,
        },
      ],
    ])
  }
  const resolveLiveDropTarget = (frame: ReturnType<typeof buildFrame>, pointerY: number) =>
    resolveSidebarSlotDropTarget(
      frame.slots,
      draggedTabIds,
      pointerY,
      -12,
      (slot) => sidebarSlotTabIds(slot, (candidate) => candidate.leaves.map((leaf) => leaf.tabId)),
      frame.rectForSlot,
      {
        bottomExitGroupId: null,
        draggedSlotBoundaryOffsetPx: 10,
        groupTitleTopEntryInsetPx: policy.topEntryCenterInsetPx,
      },
    )
  const step = (state: LiveState, pointerY: number) => {
    const frame = buildFrame(state)
    const rawDropTarget = resolveLiveDropTarget(frame, pointerY)
    const leadingEdgeDropTarget = resolveLiveDropTarget(frame, pointerY - ROW_HEIGHT / 2)
    const decision = decideSidebarTabDrag({
      currentGroupId: sourceGroup.id,
      direction: 'up',
      draggedTabIds,
      geometry: {
        groupBoundaries: groupBoundariesForFrame(frame),
        projectedDraggedTabBottom: pointerY + ROW_HEIGHT / 2,
        projectedDraggedTabCenter: pointerY,
        projectedDraggedTabTop: pointerY - ROW_HEIGHT / 2,
      },
      leadingEdgeDropTarget,
      memory: state.memory,
      pendingMembership: state.pending,
      policy,
      rawDropTarget,
      sourceGroupId: sourceGroup.id,
      tabGroups: [sourceGroup],
      tabOrder: state.order,
    })
    const targetGroupId = decision.targetGroup?.groupId ?? null
    const sourceGroupPlaceholderSide = resolveSidebarSourceGroupPlaceholderSide({
      direction: 'up',
      previousSide: state.pending.sourceGroupPlaceholderSide ?? null,
      sourceGroupId: sourceGroup.id,
      sourceTabOrderIndex,
      targetGroupId,
      targetOrderIndex: decision.orderIndex,
    })
    const currentInsertIndex = state.order
      .slice(0, Math.max(0, state.order.findIndex((tabId) => draggedTabIds.includes(tabId))))
      .filter((tabId) => !draggedTabIds.includes(tabId))
      .length
    const targetGroupTabIndex = decision.targetGroup?.tabIndex ?? -1
    const effectiveGroupTabIndex = state.pending.targetGroupTabIndex ?? -1
    const groupChanged =
      targetGroupId !== state.pending.targetGroupId ||
      targetGroupTabIndex !== effectiveGroupTabIndex
    const sourceGroupPlaceholderSideChanged =
      (state.pending.sourceGroupPlaceholderSide ?? null) !== sourceGroupPlaceholderSide
    state.memory = decision.memory
    if (decision.orderIndex !== currentInsertIndex || groupChanged || sourceGroupPlaceholderSideChanged) {
      state.order = reorderBlock(state.order, draggedTabIds, decision.orderIndex)
      state.pending = {
        previewState: decision.previewState,
        sourceGroupId: sourceGroup.id,
        sourceGroupPlaceholderSide,
        tabId: 1,
        targetGroupId,
        targetGroupTabIndex: decision.targetGroup?.tabIndex ?? null,
        targetOrderIndex: decision.orderIndex,
      }
    }
    return decision
  }
  const state: LiveState = {
    memory: { lastExitedGroupDirection: 'down', lastExitedGroupId: sourceGroup.id },
    order: [1, 2],
    pending: {
      previewState: {
        direction: 'down',
        kind: 'outside',
        sourceGroupId: sourceGroup.id,
        targetGroupId: null,
        targetGroupTabIndex: null,
        targetOrderIndex: 0,
      },
      sourceGroupId: sourceGroup.id,
      sourceGroupPlaceholderSide: 'before-dragged-tab',
      tabId: 1,
      targetGroupId: null,
      targetGroupTabIndex: null,
      targetOrderIndex: 0,
    },
  }
  const firstFrame = buildFrame(state)
  const header = firstFrame.layout.rows.find((row) => row.kind === 'group-header' && row.group.id === sourceGroup.id)
  assert.ok(header)
  const pointerY = header.layout.top + header.layout.height + 8

  assert.deepEqual(firstFrame.layout.rows.map((row) => row.key), [
    'group-header:G1',
    'ungrouped-tab:e1',
    'ungrouped-tab:e2',
  ])
  assert.equal(step(state, pointerY).targetGroup, null)
  assert.equal(state.pending.sourceGroupPlaceholderSide, 'before-dragged-tab')
  assert.deepEqual(buildFrame(state).layout.rows.map((row) => row.key), [
    'group-header:G1',
    'ungrouped-tab:e1',
    'ungrouped-tab:e2',
  ])
  assert.equal(step(state, pointerY).targetGroup, null)
  assert.equal(state.pending.sourceGroupPlaceholderSide, 'before-dragged-tab')
})

test('generated bottom pass-through cases use the prepared bottom exit line', () => {
  const generatedCases = [...generatedBottomExitCases()]
  assert.equal(generatedCases.length, 72)

  for (const generatedCase of generatedCases) {
    const exitLine = generatedCase.groupBottom + policy.bottomExitCenterOffsetPx
    for (const centerOffset of [-1, 0, 1]) {
      const projectedDraggedTabCenter = exitLine + centerOffset
      const decision = decideSidebarTabDrag({
        currentGroupId: generatedCase.currentGroupId,
        direction: 'down',
        draggedTabIds: generatedCase.draggedTabIds,
        geometry: {
          groupBoundaries: new Map([
            [
              generatedCase.group.id,
              {
                bottom: generatedCase.groupBottom,
                top: generatedCase.groupTop,
              },
            ],
          ]),
          projectedDraggedTabBottom: projectedDraggedTabCenter + ROW_HEIGHT / 2,
          projectedDraggedTabCenter,
          projectedDraggedTabTop: projectedDraggedTabCenter - ROW_HEIGHT / 2,
        },
        leadingEdgeDropTarget: { orderIndex: generatedCase.pendingMembership.targetOrderIndex + 1, targetGroup: null },
        memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
        pendingMembership: generatedCase.pendingMembership,
        policy,
        rawDropTarget: { orderIndex: generatedCase.pendingMembership.targetOrderIndex + 1, targetGroup: null },
        sourceGroupId: generatedCase.pendingMembership.sourceGroupId,
        tabGroups: [generatedCase.group],
        tabOrder: generatedCase.tabOrder,
      })

      const context = `${generatedCase.caseName}, center ${projectedDraggedTabCenter}, line ${exitLine}`
      if (centerOffset <= 0) {
        assert.deepEqual(
          decision.targetGroup,
          { groupId: generatedCase.group.id, tabIndex: generatedCase.pendingMembership.targetGroupTabIndex ?? undefined },
          context,
        )
      } else {
        assert.equal(decision.targetGroup, null, context)
      }
    }
  }
})

test('collapsed group dwell is represented by resolver input before the drag model decides membership', () => {
  const groups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [1, 2], collapsed: true, createdAt: 1 },
  ]
  const order = [0, 1, 2, 3]
  const slots = buildSlots(order, groups)
  const groupBoundaries = new Map(groups.map((group) => [group.id, groupBoundary(slots, group.id, [3])] as const))
  const baseInput = {
    currentGroupId: null,
    direction: 'up' as const,
    draggedTabIds: [3],
    geometry: {
      groupBoundaries,
      projectedDraggedTabBottom: 68,
      projectedDraggedTabCenter: 51,
      projectedDraggedTabTop: 34,
    },
    leadingEdgeDropTarget: { orderIndex: 1, targetGroup: null },
    memory: { lastExitedGroupDirection: null, lastExitedGroupId: null },
    pendingMembership: null,
    policy,
    sourceGroupId: null,
    tabGroups: groups,
    tabOrder: order,
  }

  const beforeDwell = decideSidebarTabDrag({
    ...baseInput,
    rawDropTarget: { orderIndex: 1, targetGroup: null },
  })
  const afterDwell = decideSidebarTabDrag({
    ...baseInput,
    rawDropTarget: { orderIndex: 1, targetGroup: { groupId: 'G1', tabIndex: 0 } },
  })

  assert.deepEqual(beforeDwell.targetGroup, null)
  assert.deepEqual(afterDwell.targetGroup, { groupId: 'G1', tabIndex: 0 })
})

test('whole-group reorder moves the group as a block instead of using tab membership', () => {
  const groups: TabGroup[] = [
    { id: 'G1', name: 'Group 1', tabIds: [1, 2], collapsed: false, createdAt: 1 },
    { id: 'G2', name: 'Group 2', tabIds: [4, 5], collapsed: false, createdAt: 2 },
  ]
  const order = [0, 1, 2, 3, 4, 5, 6]
  const group = dragItems(order, groups).find((item) => item.id === 'group:G1')
  assert.ok(group)
  assert.deepEqual(group.tabIds, [1, 2])

  const targetIndex = groupReorderTarget(order, groups, 'G1', { top: 190, bottom: 300 }, 'down')
  const nextOrder = reorderBlock(order, group.tabIds, targetIndex)

  assert.equal(targetIndex, 4)
  assert.deepEqual(nextOrder, [0, 3, 4, 5, 1, 2, 6])
})

test('source placeholder side follows exit direction at the source index', () => {
  assert.equal(resolveSidebarSourceGroupPlaceholderSide({
    direction: 'up',
    sourceGroupId: 'G1',
    sourceTabOrderIndex: 1,
    targetGroupId: null,
    targetOrderIndex: 1,
  }), 'after-dragged-tab')

  assert.equal(resolveSidebarSourceGroupPlaceholderSide({
    direction: 'down',
    sourceGroupId: 'G1',
    sourceTabOrderIndex: 1,
    targetGroupId: null,
    targetOrderIndex: 1,
  }), 'before-dragged-tab')

  assert.equal(resolveSidebarSourceGroupPlaceholderSide({
    direction: 'down',
    sourceGroupId: 'G1',
    sourceTabOrderIndex: 1,
    targetGroupId: null,
    targetOrderIndex: 0,
  }), 'after-dragged-tab')

  assert.equal(resolveSidebarSourceGroupPlaceholderSide({
    direction: 'up',
    sourceGroupId: 'G1',
    sourceTabOrderIndex: 1,
    targetGroupId: null,
    targetOrderIndex: 2,
  }), 'before-dragged-tab')

  assert.equal(resolveSidebarSourceGroupPlaceholderSide({
    direction: 'down',
    sourceGroupId: 'G1',
    sourceTabOrderIndex: 1,
    targetGroupId: 'G1',
    targetOrderIndex: 1,
  }), null)
})

test('multi-leaf pending preview moves the whole dragged sidebar slot between groups', () => {
  const groups: TabGroup[] = [
    { id: 'source', name: 'Source', tabIds: [1, 2, 20, 3], collapsed: false, createdAt: 1 },
    { id: 'target', name: 'Target', tabIds: [4, 5], collapsed: false, createdAt: 2 },
  ]

  const visual = projectSidebarTabGroupsForPreview(groups, {
    previewState: {
      direction: 'down',
      kind: 'insideGroup',
      sourceGroupId: 'source',
      targetGroupId: 'target',
      targetGroupTabIndex: 1,
      targetOrderIndex: 4,
    },
    sourceGroupId: 'source',
    tabId: 2,
    tabIds: [2, 20],
    targetGroupId: 'target',
    targetGroupTabIndex: 1,
    targetOrderIndex: 4,
  })

  assert.deepEqual(visual.map((group) => [group.id, group.tabIds]), [
    ['source', [1, 3]],
    ['target', [4, 2, 20, 5]],
  ])
  assertGroupMembershipInvariant(visual, [1, 2, 3, 4, 5, 20])
})

test('multi-leaf pending preview reorders the whole dragged sidebar slot inside its source group', () => {
  const groups: TabGroup[] = [
    { id: 'source', name: 'Source', tabIds: [1, 2, 20, 3, 4], collapsed: false, createdAt: 1 },
  ]

  const visual = projectSidebarTabGroupsForPreview(groups, {
    previewState: {
      direction: 'down',
      kind: 'insideGroup',
      sourceGroupId: 'source',
      targetGroupId: 'source',
      targetGroupTabIndex: 3,
      targetOrderIndex: 3,
    },
    sourceGroupId: 'source',
    tabId: 2,
    tabIds: [2, 20],
    targetGroupId: 'source',
    targetGroupTabIndex: 3,
    targetOrderIndex: 3,
  })

  assert.deepEqual(visual.map((group) => [group.id, group.tabIds]), [
    ['source', [1, 3, 4, 2, 20]],
  ])
  assertGroupMembershipInvariant(visual, [1, 2, 3, 4, 20])
})

test('generated multi-leaf group previews preserve membership invariants', () => {
  const groups: TabGroup[] = [
    { id: 'a', name: 'Group A', tabIds: [1, 2, 20], collapsed: false, createdAt: 1 },
    { id: 'b', name: 'Group B', tabIds: [4, 5], collapsed: false, createdAt: 2 },
  ]
  const draggedTabIds = [2, 20]

  for (const targetGroupId of [null, 'a', 'b'] as const) {
    for (const targetGroupTabIndex of [0, 1, 2, 3, 4]) {
      const visual = projectSidebarTabGroupsForPreview(groups, {
        previewState: targetGroupId
          ? {
              direction: 'down',
              kind: 'insideGroup',
              sourceGroupId: 'a',
              targetGroupId,
              targetGroupTabIndex,
              targetOrderIndex: targetGroupTabIndex,
            }
          : {
              direction: 'down',
              kind: 'outside',
              sourceGroupId: 'a',
              targetGroupId: null,
              targetGroupTabIndex: null,
              targetOrderIndex: targetGroupTabIndex,
            },
        sourceGroupId: 'a',
        tabId: 2,
        tabIds: draggedTabIds,
        targetGroupId,
        targetGroupTabIndex: targetGroupId ? targetGroupTabIndex : null,
        targetOrderIndex: targetGroupTabIndex,
      })

      const expectedGroupedIds = targetGroupId ? [1, 2, 4, 5, 20] : [1, 4, 5]
      assertGroupMembershipInvariant(visual, expectedGroupedIds)
      if (targetGroupId) {
        const targetGroup = visual.find((group) => group.id === targetGroupId)
        assert.ok(targetGroup)
        const firstDraggedIndex = targetGroup.tabIds.indexOf(2)
        assert.equal(targetGroup.tabIds[firstDraggedIndex + 1], 20)
      }
    }
  }
})

test('simulation: repeated group boundary oscillation keeps transitions atomic', () => {
  const transitions = simulate({
    drag: [4],
    groups: [
      { id: 'G1', name: 'Group 1', tabIds: [1, 2, 3], collapsed: false, createdAt: 1 },
      { id: 'G2', name: 'Group 2', tabIds: [6, 7], collapsed: false, createdAt: 2 },
    ],
    order: [0, 1, 2, 3, 4, 5, 6, 7, 8],
    sourceGroupId: null,
    y: [210, 172, 135, 172, 210, 250, 292, 330, 292, 250, 210, 172, 135],
  })

  assertHasNeutralBetween(transitions, 'G1', 'G2')
  assertHasNeutralBetween(transitions.slice().reverse(), 'G1', 'G2')
})

test('simulation: source group exit and re-entry does not duplicate the dragged tab', () => {
  const trace = simulateTrace({
    drag: [2],
    groups: [
      { id: 'G1', name: 'Group 1', tabIds: [1, 2, 3], collapsed: false, createdAt: 1 },
    ],
    order: [0, 1, 2, 3, 4],
    sourceGroupId: 'G1',
    y: [104, 72, 36, 0, 36, 72, 104, 138, 172, 138, 104],
  })

  for (const entry of trace) {
    const visual = projectSidebarTabGroupsForPreview(
      [{ id: 'G1', name: 'Group 1', tabIds: [1, 2, 3], collapsed: false, createdAt: 1 }],
      entry.pending,
    )
    assertGroupMembershipInvariant(
      visual,
      entry.pending
        ? (entry.pending.targetGroupId ? [1, 2, 3] : [1, 3])
        : [1, 2, 3],
    )
  }
})
