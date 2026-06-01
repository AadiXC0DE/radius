import assert from 'node:assert/strict'
import test from 'node:test'

import {
  SIDEBAR_PINNED_BOUNDARY_EXIT_SLOP_PX,
  SIDEBAR_PINNED_EMPTY_DROP_ZONE_LIST_OVERLAP_PX,
  SIDEBAR_PINNED_EMPTY_DROP_ZONE_OUTSET_PX,
  SIDEBAR_PINNED_DROP_ZONE_EXIT_SLOP_PX,
  SIDEBAR_PINNED_GROUP_DROP_ZONE_EXIT_SLOP_PX,
  SIDEBAR_PINNED_GROUP_SLOT_HYSTERESIS_PX,
  isClientPointInsideSidebarPinnedDropZone,
  isSidebarPinnedBoundaryActive,
  isSidebarPinnedDropLeadingEdgeActive,
  isSidebarPinnedGroupSourceExitActive,
  resolveSidebarPinnedGroupBottomDropTarget,
  resolveSidebarPinnedGroupReleasePendingDrop,
  resolveSidebarPinnedGroupSourceExitBoundaryClientY,
  resolveSidebarPinnedBoundaryClientRect,
  resolveSidebarPinnedDropZoneClientRect,
  shouldCommitSidebarPinnedGroupDropOnRelease,
  shouldFadeSidebarPinnedGroupDivider,
  stabilizeSidebarPinnedGroupDropTarget,
} from '../../src/renderer/features/tabs/lib/sidebar-pinned-section-layout.ts'

function rect(top: number, bottom: number, left = 8, right = 248) {
  return { bottom, left, right, top }
}

test('empty pinned drop zone extends above the normal tab list and overlaps its first row', () => {
  const listRect = rect(120, 360)
  const sectionRect = rect(120, 120)
  const zone = resolveSidebarPinnedDropZoneClientRect({
    listRect,
    pinnedGroupsRect: null,
    pinnedTabSlotEntriesLength: 0,
    sectionRect,
    shouldCollapseSinglePinnedDragOut: false,
  })

  assert.deepEqual(zone, {
    bottom: listRect.top + SIDEBAR_PINNED_EMPTY_DROP_ZONE_LIST_OVERLAP_PX,
    left: sectionRect.left,
    right: sectionRect.right,
    top: listRect.top - SIDEBAR_PINNED_EMPTY_DROP_ZONE_OUTSET_PX,
  })
})

test('non-empty pinned drop zone keeps the rendered pinned section bounds', () => {
  const sectionRect = rect(64, 112)
  const zone = resolveSidebarPinnedDropZoneClientRect({
    listRect: rect(120, 360),
    pinnedGroupsRect: null,
    pinnedTabSlotEntriesLength: 2,
    sectionRect,
    shouldCollapseSinglePinnedDragOut: false,
  })

  assert.deepEqual(zone, sectionRect)
})

test('collapsed single pinned drag-out still leaves a pinned re-entry target', () => {
  const listRect = rect(120, 360)
  const sectionRect = rect(120, 120)
  const zone = resolveSidebarPinnedDropZoneClientRect({
    listRect,
    pinnedGroupsRect: null,
    pinnedTabSlotEntriesLength: 1,
    sectionRect,
    shouldCollapseSinglePinnedDragOut: true,
  })

  assert.equal(zone?.top, listRect.top - SIDEBAR_PINNED_EMPTY_DROP_ZONE_OUTSET_PX)
  assert.equal(zone?.bottom, listRect.top + SIDEBAR_PINNED_EMPTY_DROP_ZONE_LIST_OVERLAP_PX)
})

test('upward dragged tab activates pinned intent when its leading edge reaches the drop zone', () => {
  const zone = rect(64, 138)

  assert.equal(
    isClientPointInsideSidebarPinnedDropZone({ clientX: 80, clientY: 168 }, zone),
    false,
  )
  assert.equal(
    isSidebarPinnedDropLeadingEdgeActive(
      { clientX: 80, direction: 'up', leadingEdgeY: 137 },
      zone,
    ),
    true,
  )
})

test('dragged leading edge does not activate pinned intent while moving down', () => {
  const zone = rect(64, 138)

  assert.equal(
    isSidebarPinnedDropLeadingEdgeActive(
      { clientX: 80, direction: 'down', leadingEdgeY: 137 },
      zone,
    ),
    false,
  )
})

test('pinned drop zone supports a wider retained buffer after entering', () => {
  const zone = rect(64, 138)

  assert.equal(
    isClientPointInsideSidebarPinnedDropZone({ clientX: 80, clientY: 162 }, zone),
    false,
  )
  assert.equal(
    isClientPointInsideSidebarPinnedDropZone(
      { clientX: 80, clientY: 162 },
      zone,
      SIDEBAR_PINNED_DROP_ZONE_EXIT_SLOP_PX,
    ),
    true,
  )
})

test('pinned group drop zone supports a small retained bottom edge buffer', () => {
  const zone = rect(105, 194)

  assert.equal(
    isClientPointInsideSidebarPinnedDropZone({ clientX: 80, clientY: 205 }, zone, 0),
    false,
  )
  assert.equal(
    isClientPointInsideSidebarPinnedDropZone(
      { clientX: 80, clientY: 205 },
      zone,
      SIDEBAR_PINNED_GROUP_DROP_ZONE_EXIT_SLOP_PX,
    ),
    true,
  )
})

test('pinned boundary resolves to the normal list top', () => {
  const listRect = rect(120, 360)
  const boundary = resolveSidebarPinnedBoundaryClientRect({
    listRect,
    pinnedGroupsRect: null,
    sectionRect: rect(64, 64),
  })

  assert.deepEqual(boundary, {
    left: listRect.left,
    right: listRect.right,
    y: listRect.top,
  })
})

test('pinned boundary resolves above pinned groups when they exist', () => {
  const pinnedGroupsRect = rect(92, 172)
  const boundary = resolveSidebarPinnedBoundaryClientRect({
    listRect: rect(180, 420),
    pinnedGroupsRect,
    sectionRect: rect(52, 84),
  })

  assert.deepEqual(boundary, {
    left: pinnedGroupsRect.left,
    right: pinnedGroupsRect.right,
    y: pinnedGroupsRect.top,
  })
})

test('pinned boundary uses leading edge for normal tabs and pointer for pinned tabs', () => {
  const boundary = { left: 8, right: 248, y: 120 }

  assert.equal(
    isSidebarPinnedBoundaryActive(
      { clientX: 80, leadingEdgeY: 123, pointerY: 154, sourcePinned: false },
      boundary,
    ),
    true,
  )
  assert.equal(
    isSidebarPinnedBoundaryActive(
      { clientX: 80, leadingEdgeY: 100, pointerY: 154, sourcePinned: true },
      boundary,
    ),
    false,
  )
})

test('pinned boundary retention has a small explicit hysteresis', () => {
  const boundary = { left: 8, right: 248, y: 120 }

  assert.equal(
    isSidebarPinnedBoundaryActive(
      { clientX: 80, leadingEdgeY: 139, pointerY: 139, sourcePinned: false },
      boundary,
      SIDEBAR_PINNED_BOUNDARY_EXIT_SLOP_PX,
    ),
    false,
  )
  assert.equal(
    isSidebarPinnedBoundaryActive(
      { clientX: 80, leadingEdgeY: 138, pointerY: 138, sourcePinned: false },
      boundary,
      SIDEBAR_PINNED_BOUNDARY_EXIT_SLOP_PX,
    ),
    true,
  )
})

test('pinned group bottom target recovers after the normal group resolver exits', () => {
  const dropTarget = resolveSidebarPinnedGroupBottomDropTarget({
    dropTarget: { orderIndex: 3, targetGroup: null },
    pinnedGroupDropZoneRect: rect(80, 200),
    pointerClientY: 170,
    tabGroups: [
      { id: 'first', pinned: true, tabIds: [1, 2] },
      { id: 'second', pinned: true, tabIds: [3] },
      { id: 'normal', tabIds: [4] },
    ],
  })

  assert.deepEqual(dropTarget, {
    orderIndex: 3,
    targetGroup: { groupId: 'second', tabIndex: 1 },
  })
})

test('pinned group bottom target leaves non-bottom positions alone', () => {
  const originalTarget = {
    orderIndex: 2,
    targetGroup: { groupId: 'first', tabIndex: 2 },
  }
  const dropTarget = resolveSidebarPinnedGroupBottomDropTarget({
    dropTarget: originalTarget,
    pinnedGroupDropZoneRect: rect(80, 200),
    pointerClientY: 150,
    tabGroups: [
      { id: 'first', pinned: true, tabIds: [1, 2] },
      { id: 'second', pinned: true, tabIds: [3] },
    ],
  })

  assert.equal(dropTarget, originalTarget)
})

test('pinned group bottom target preserves explicit in-group positions near the bottom', () => {
  const originalTarget = {
    orderIndex: 0,
    targetGroup: { groupId: 'first', tabIndex: 0 },
  }
  const dropTarget = resolveSidebarPinnedGroupBottomDropTarget({
    dropTarget: originalTarget,
    pinnedGroupDropZoneRect: rect(49, 138),
    pointerClientY: 137,
    tabGroups: [
      { id: 'first', pinned: true, tabIds: [1] },
      { id: 'normal', tabIds: [2] },
    ],
  })

  assert.equal(dropTarget, originalTarget)
})

test('simulation: normal tab entering pinned group from below appends below the existing tab', () => {
  const dropTarget = resolveSidebarPinnedGroupBottomDropTarget({
    dropTarget: {
      orderIndex: 0,
      targetGroup: { groupId: 'first', tabIndex: 0 },
    },
    pinnedGroupDropZoneRect: rect(49, 138),
    preferBottomDropTarget: true,
    pointerClientY: 137,
    tabGroups: [
      { id: 'first', pinned: true, tabIds: [1] },
      { id: 'normal', tabIds: [2, 3, 4] },
    ],
  })

  assert.deepEqual(dropTarget, {
    orderIndex: 1,
    targetGroup: { groupId: 'first', tabIndex: 1 },
  })
})

test('simulation: release predicate selects the pinned-group commit path only for pinned targets', () => {
  const tabGroups = [
    { id: 'pinned-group', pinned: true, tabIds: [1] },
    { id: 'normal-group', tabIds: [3] },
  ]

  assert.equal(
    shouldCommitSidebarPinnedGroupDropOnRelease({
      pendingGroupDrop: {
        tabId: 2,
        targetGroupId: 'pinned-group',
      },
      stageAtRelease: 'reordering',
      tabGroups,
      tabId: 2,
    }),
    true,
  )
  assert.equal(
    shouldCommitSidebarPinnedGroupDropOnRelease({
      pendingGroupDrop: {
        tabId: 2,
        targetGroupId: 'pinned-group',
      },
      stageAtRelease: 'pressed',
      tabGroups,
      tabId: 2,
    }),
    false,
  )
  assert.equal(
    shouldCommitSidebarPinnedGroupDropOnRelease({
      pendingGroupDrop: {
        tabId: 2,
        targetGroupId: 'normal-group',
      },
      stageAtRelease: 'reordering',
      tabGroups,
      tabId: 2,
    }),
    false,
  )
  assert.equal(
    shouldCommitSidebarPinnedGroupDropOnRelease({
      pendingGroupDrop: {
        tabId: 9,
        targetGroupId: 'pinned-group',
      },
      stageAtRelease: 'reordering',
      tabGroups,
      tabId: 2,
    }),
    false,
  )
})

test('simulation: release predicate can use the last pinned-group preview when live pending was cleared', () => {
  const fallbackPendingGroupDrop = {
    tabId: 2,
    targetGroupId: 'pinned-group',
  }
  const tabGroups = [
    { id: 'pinned-group', pinned: true, tabIds: [1] },
    { id: 'normal-group', tabIds: [3] },
  ]

  assert.equal(
    resolveSidebarPinnedGroupReleasePendingDrop({
      fallbackPendingGroupDrop,
      pendingGroupDrop: null,
      tabGroups,
      tabId: 2,
    }),
    fallbackPendingGroupDrop,
  )
  assert.equal(
    shouldCommitSidebarPinnedGroupDropOnRelease({
      fallbackPendingGroupDrop,
      pendingGroupDrop: null,
      stageAtRelease: 'reordering',
      tabGroups,
      tabId: 2,
    }),
    true,
  )
  assert.equal(
    shouldCommitSidebarPinnedGroupDropOnRelease({
      fallbackPendingGroupDrop,
      pendingGroupDrop: {
        tabId: 2,
        targetGroupId: 'normal-group',
      },
      stageAtRelease: 'reordering',
      tabGroups,
      tabId: 2,
    }),
    false,
  )
})

test('pinned group source exit boundary ignores section spacer and padding', () => {
  const zone = rect(80, 200)

  assert.equal(resolveSidebarPinnedGroupSourceExitBoundaryClientY(zone), 184)
  assert.equal(
    isSidebarPinnedGroupSourceExitActive(
      {
        clientX: 80,
        direction: 'down',
        pointerY: 183.9,
        sourcePinnedGroup: true,
      },
      zone,
    ),
    false,
  )
  assert.equal(
    isSidebarPinnedGroupSourceExitActive(
      {
        clientX: 80,
        direction: 'down',
        pointerY: 184,
        sourcePinnedGroup: true,
      },
      zone,
    ),
    true,
  )
})

test('simulation: normal tab entry keeps pinned group retention while pinned group source exit does not', () => {
  const zone = rect(80, 200)
  const retainedPoint = { clientX: 80, clientY: 205 }

  assert.equal(
    isClientPointInsideSidebarPinnedDropZone(
      retainedPoint,
      zone,
      SIDEBAR_PINNED_GROUP_DROP_ZONE_EXIT_SLOP_PX,
    ),
    true,
  )
  assert.equal(
    isSidebarPinnedGroupSourceExitActive(
      {
        clientX: retainedPoint.clientX,
        direction: 'down',
        pointerY: retainedPoint.clientY,
        sourcePinnedGroup: true,
      },
      zone,
    ),
    true,
  )
  assert.equal(
    isSidebarPinnedGroupSourceExitActive(
      {
        clientX: retainedPoint.clientX,
        direction: 'down',
        pointerY: retainedPoint.clientY,
        sourcePinnedGroup: false,
      },
      zone,
    ),
    false,
  )
})

test('simulation: pinned group insertion advances after crossing the existing bottom tab midpoint', () => {
  const pendingMembership = {
    targetGroupId: 'pinned',
    targetGroupTabIndex: 0,
    targetOrderIndex: 0,
  }
  const dropTarget = {
    orderIndex: 1,
    targetGroup: { groupId: 'pinned', tabIndex: 1 },
  }
  const readGroupedDropSlotClientRect = (_groupId: string, tabIndex: number) => {
    assert.equal(tabIndex, 0)
    return { height: 34, y: 120 }
  }

  assert.deepEqual(
    stabilizeSidebarPinnedGroupDropTarget({
      dropTarget,
      isPinnedGroupId: (groupId) => groupId === 'pinned',
      pendingMembership,
      pointerClientY: 120 + 17 + SIDEBAR_PINNED_GROUP_SLOT_HYSTERESIS_PX - 0.1,
      preservePendingTarget: false,
      readGroupedDropSlotClientRect,
    }),
    {
      orderIndex: 0,
      targetGroup: { groupId: 'pinned', tabIndex: 0 },
    },
  )
  assert.equal(
    stabilizeSidebarPinnedGroupDropTarget({
      dropTarget,
      isPinnedGroupId: (groupId) => groupId === 'pinned',
      pendingMembership,
      pointerClientY: 120 + 17 + SIDEBAR_PINNED_GROUP_SLOT_HYSTERESIS_PX + 0.1,
      preservePendingTarget: false,
      readGroupedDropSlotClientRect,
    }),
    dropTarget,
  )
})

test('simulation: pinned group insertion retreats after crossing back above the existing tab midpoint', () => {
  const pendingMembership = {
    targetGroupId: 'pinned',
    targetGroupTabIndex: 1,
    targetOrderIndex: 1,
  }
  const dropTarget = {
    orderIndex: 0,
    targetGroup: { groupId: 'pinned', tabIndex: 0 },
  }
  const readGroupedDropSlotClientRect = (_groupId: string, tabIndex: number) => {
    assert.equal(tabIndex, 0)
    return { height: 34, y: 120 }
  }

  assert.deepEqual(
    stabilizeSidebarPinnedGroupDropTarget({
      dropTarget,
      isPinnedGroupId: (groupId) => groupId === 'pinned',
      pendingMembership,
      pointerClientY: 120 + 17 - SIDEBAR_PINNED_GROUP_SLOT_HYSTERESIS_PX + 0.1,
      preservePendingTarget: false,
      readGroupedDropSlotClientRect,
    }),
    {
      orderIndex: 1,
      targetGroup: { groupId: 'pinned', tabIndex: 1 },
    },
  )
  assert.equal(
    stabilizeSidebarPinnedGroupDropTarget({
      dropTarget,
      isPinnedGroupId: (groupId) => groupId === 'pinned',
      pendingMembership,
      pointerClientY: 120 + 17 - SIDEBAR_PINNED_GROUP_SLOT_HYSTERESIS_PX - 0.1,
      preservePendingTarget: false,
      readGroupedDropSlotClientRect,
    }),
    dropTarget,
  )
})

test('simulation: retained pinned group edge keeps the previous slot until the adjacent boundary clears', () => {
  const dropTarget = stabilizeSidebarPinnedGroupDropTarget({
    dropTarget: {
      orderIndex: 1,
      targetGroup: { groupId: 'pinned', tabIndex: 1 },
    },
    isPinnedGroupId: (groupId) => groupId === 'pinned',
    pendingMembership: {
      targetGroupId: 'pinned',
      targetGroupTabIndex: 0,
      targetOrderIndex: 0,
    },
    pointerClientY: 120 + 17 + SIDEBAR_PINNED_GROUP_SLOT_HYSTERESIS_PX - 0.1,
    preservePendingTarget: true,
    readGroupedDropSlotClientRect: (_groupId, tabIndex) => {
      assert.equal(tabIndex, 0)
      return { height: 34, y: 120 }
    },
  })

  assert.deepEqual(dropTarget, {
    orderIndex: 0,
    targetGroup: { groupId: 'pinned', tabIndex: 0 },
  })
})

test('simulation: retained pinned group edge allows adjacent reorder after the boundary clears', () => {
  const dropTarget = {
    orderIndex: 1,
    targetGroup: { groupId: 'pinned', tabIndex: 1 },
  }

  assert.equal(
    stabilizeSidebarPinnedGroupDropTarget({
      dropTarget,
      isPinnedGroupId: (groupId) => groupId === 'pinned',
      pendingMembership: {
        targetGroupId: 'pinned',
        targetGroupTabIndex: 0,
        targetOrderIndex: 0,
      },
      pointerClientY: 120 + 17 + SIDEBAR_PINNED_GROUP_SLOT_HYSTERESIS_PX + 0.1,
      preservePendingTarget: true,
      readGroupedDropSlotClientRect: (_groupId, tabIndex) => {
        assert.equal(tabIndex, 0)
        return { height: 34, y: 120 }
      },
    }),
    dropTarget,
  )
})

test('simulation: pinned group reorder can move back down after the preview row grows past the retained edge', () => {
  const dropTarget = stabilizeSidebarPinnedGroupDropTarget({
    dropTarget: {
      orderIndex: 1,
      targetGroup: { groupId: 'pinned', tabIndex: 2 },
    },
    isPinnedGroupId: (groupId) => groupId === 'pinned',
    pendingMembership: {
      targetGroupId: 'pinned',
      targetGroupTabIndex: 0,
      targetOrderIndex: 0,
    },
    pointerClientY: 999,
    preservePendingTarget: true,
    readGroupedDropSlotClientRect: () => {
      throw new Error('non-adjacent target should not need slot hysteresis')
    },
  })

  assert.deepEqual(dropTarget, {
    orderIndex: 1,
    targetGroup: { groupId: 'pinned', tabIndex: 2 },
  })
})

test('simulation: pinned group divider fades only for visible position shifts', () => {
  assert.equal(
    shouldFadeSidebarPinnedGroupDivider({ previousBottom: null, nextBottom: 160 }),
    false,
  )
  assert.equal(
    shouldFadeSidebarPinnedGroupDivider({ previousBottom: 160, nextBottom: 160.25 }),
    false,
  )
  assert.equal(
    shouldFadeSidebarPinnedGroupDivider({ previousBottom: 160, nextBottom: 198 }),
    true,
  )
})
