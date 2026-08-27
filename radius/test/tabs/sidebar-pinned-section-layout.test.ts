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
  isSidebarPinnedGroupDropGeometryCacheValid,
  isSidebarPinnedBoundaryActive,
  isSidebarPinnedDropLeadingEdgeActive,
  isSidebarPinnedGroupSourceExitActive,
  prepareSidebarPinnedTargetTable,
  resolvePreparedSidebarPinnedTarget,
  resolveSidebarPinnedGroupInteractionDropZoneRect,
  resolveSidebarPinnedGroupReorderTargetIndex,
  resolveSidebarPinnedGroupBottomDropTarget,
  resolveSidebarPinnedGroupReleasePendingDrop,
  resolveSidebarPinnedGroupSourceExitBoundaryClientY,
  resolveSidebarPinnedSectionAnchorMarginPx,
  resolveSidebarPinnedBoundaryClientRect,
  resolveSidebarPinnedDropZoneClientRect,
  resolveVisibleSidebarPinnedGroupDropZoneClientRect,
  shouldCommitSidebarPinnedGroupDropOnRelease,
  shouldPreferSidebarPinnedGroupBottomDropTarget,
  shouldUseSidebarPinnedDropZoneRelease,
  shouldFadeSidebarPinnedGroupDivider,
  shouldPrioritizePinnedGroupReorderInPinnedArea,
  stabilizeSidebarPinnedGroupDropTarget,
} from '../../src/renderer/features/tabs/lib/sidebar-pinned-section-layout.ts'
import {
  buildSidebarPinnedRuntimeTransformCommand,
} from '../../src/renderer/features/tabs/lib/sidebar-pinned-runtime-preview.ts'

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

test('pinned group geometry cache cannot reuse a missing rect for mounted rows', () => {
  assert.equal(
    isSidebarPinnedGroupDropGeometryCacheValid({
      hasCachedGroupDropZoneRect: false,
      hasRenderedPinnedGroupRows: true,
    }),
    false,
  )
  assert.equal(
    isSidebarPinnedGroupDropGeometryCacheValid({
      hasCachedGroupDropZoneRect: true,
      hasRenderedPinnedGroupRows: true,
    }),
    true,
  )
})

test('scrolled project groups only block drops inside their visible scroll viewport', () => {
  const visibleGroupDropZone = resolveVisibleSidebarPinnedGroupDropZoneClientRect({
    // Multiple project groups can leave the section spanning both far above
    // and below the viewport after scrolling.
    pinnedGroupsRect: rect(-240, 480),
    scrollViewportRect: rect(166, 640),
  })

  assert.deepEqual(visibleGroupDropZone, rect(166, 480))
  assert.equal(
    isClientPointInsideSidebarPinnedDropZone(
      { clientX: 80, clientY: 100 },
      visibleGroupDropZone,
      0,
    ),
    false,
    'the clipped project section must not cover the fixed pinned tiles',
  )
  assert.equal(
    isClientPointInsideSidebarPinnedDropZone(
      { clientX: 80, clientY: 220 },
      visibleGroupDropZone,
      0,
    ),
    true,
  )
})

test('fully scrolled-out project groups do not retain an invisible drop target', () => {
  const visibleGroupDropZone = resolveVisibleSidebarPinnedGroupDropZoneClientRect({
    pinnedGroupsRect: rect(-240, 120),
    scrollViewportRect: rect(166, 640),
  })

  assert.deepEqual(visibleGroupDropZone, rect(166, 166))
  assert.equal(
    isClientPointInsideSidebarPinnedDropZone(
      { clientX: 80, clientY: 166 },
      visibleGroupDropZone,
      SIDEBAR_PINNED_GROUP_DROP_ZONE_EXIT_SLOP_PX,
    ),
    false,
  )
})

test('pinned group pointer inside pinned group area keeps reorder ahead of unpin preview', () => {
  const groupDropZoneRect = {
    bottom: 300,
    height: 220,
    left: 8,
    right: 248,
    top: 80,
    width: 240,
    x: 8,
    y: 80,
    toJSON: () => ({}),
  } as DOMRect

  assert.equal(
    shouldPrioritizePinnedGroupReorderInPinnedArea({
      groupDropZoneRect,
      groupPinned: true,
      pointer: { clientX: 128, clientY: 210 },
    }),
    true,
  )
  assert.equal(
    shouldPrioritizePinnedGroupReorderInPinnedArea({
      groupDropZoneRect,
      groupPinned: true,
      pointer: { clientX: 128, clientY: 306 },
      slopPx: 4,
    }),
    false,
  )
  assert.equal(
    shouldPrioritizePinnedGroupReorderInPinnedArea({
      groupDropZoneRect,
      groupPinned: false,
      pointer: { clientX: 128, clientY: 210 },
    }),
    false,
  )
})

test('pinned group reorder uses dragged directional edges like normal group reorder', () => {
  const groups = [
    { id: 'first', pinned: true },
    { id: 'dragged', pinned: true },
    { id: 'last', pinned: true },
  ]
  const rects = new Map([
    ['first', { height: 100, top: 100 }],
    ['dragged', { height: 72, top: 220 }],
    ['last', { height: 100, top: 340 }],
  ])
  const readGroupClientRect = (groupId: string) => rects.get(groupId) ?? null

  assert.equal(
    resolveSidebarPinnedGroupReorderTargetIndex({
      direction: 'down',
      draggedBounds: { bottom: 388, top: 316 },
      draggedGroupId: 'dragged',
      readGroupClientRect,
      tabGroups: groups,
    }),
    null,
    'downward drag should not advance until the bottom edge crosses the next midpoint',
  )
  assert.equal(
    resolveSidebarPinnedGroupReorderTargetIndex({
      direction: 'down',
      draggedBounds: { bottom: 392, top: 320 },
      draggedGroupId: 'dragged',
      readGroupClientRect,
      tabGroups: groups,
    }),
    2,
  )
  assert.equal(
    resolveSidebarPinnedGroupReorderTargetIndex({
      direction: 'up',
      draggedBounds: { bottom: 154, top: 82 },
      draggedGroupId: 'dragged',
      readGroupClientRect,
      tabGroups: groups,
    }),
    0,
  )
})

test('prepared pinned target table resolves tile index and rect by lookup', () => {
  const table = prepareSidebarPinnedTargetTable({
    metrics: {
      paddingLeft: 8,
      paddingRight: 8,
      paddingTop: 8,
    },
    pinnedTabSlotEntriesLength: 3,
    sourcePinned: false,
    zoneRect: rect(64, 158, 8, 248),
  })

  assert.ok(table)
  assert.equal(table.columns, 4)
  assert.equal(table.nextPinnedCount, 4)
  assert.deepEqual(resolvePreparedSidebarPinnedTarget(table, {
    clientX: 190,
    clientY: 82,
  }), {
    index: 3,
    rect: {
      height: 40,
      left: 190,
      top: 72,
      width: 52,
    },
  })
})

test('prepared pinned target table keeps source-pinned drag count stable', () => {
  const table = prepareSidebarPinnedTargetTable({
    metrics: {
      paddingLeft: 8,
      paddingRight: 8,
      paddingTop: 8,
    },
    pinnedTabSlotEntriesLength: 3,
    sourcePinned: true,
    zoneRect: rect(64, 158, 8, 248),
  })

  assert.ok(table)
  assert.equal(table.nextPinnedCount, 3)
  assert.deepEqual(resolvePreparedSidebarPinnedTarget(table, {
    clientX: 1000,
    clientY: 1000,
  })?.index, 2)
})

test('pinned section anchor margin keeps normal rows on the row-step grid with an 8px gutter', () => {
  assert.equal(resolveSidebarPinnedSectionAnchorMarginPx(1), -4)
  assert.equal(resolveSidebarPinnedSectionAnchorMarginPx(2), -4)
})

test('pinned runtime preview projects normal-to-pinned insertion without structural fallback', () => {
  const currentTable = prepareSidebarPinnedTargetTable({
    metrics: {
      paddingLeft: 8,
      paddingRight: 8,
      paddingTop: 8,
    },
    pinnedTabSlotEntriesLength: 3,
    sourcePinned: true,
    zoneRect: rect(64, 158, 8, 248),
  })
  const previewTable = prepareSidebarPinnedTargetTable({
    metrics: {
      paddingLeft: 8,
      paddingRight: 8,
      paddingTop: 8,
    },
    pinnedTabSlotEntriesLength: 3,
    sourcePinned: false,
    zoneRect: rect(64, 158, 8, 248),
  })

  const command = buildSidebarPinnedRuntimeTransformCommand({
    currentTable,
    entries: [
      { leaves: [{ tabId: 1 }], slotId: 'a' },
      { leaves: [{ tabId: 2 }], slotId: 'b' },
      { leaves: [{ tabId: 3 }], slotId: 'c' },
    ],
    preview: {
      draggedTabId: 10,
      sourcePinned: false,
      targetIndex: 1,
    },
    previewTable,
  })

  assert.ok(command)
  assert.equal(command.sectionMarginBottomPx, -4)
  assert.equal(command.sectionMinHeightPx, 56)
  assert.deepEqual([...command.transforms], [
    ['pinned:b', 'translate3d(39px, 0px, 0)'],
    ['pinned:c', 'translate3d(20px, 0px, 0)'],
  ])
  assert.deepEqual([...command.widths], [
    ['pinned:a', 52],
    ['pinned:b', 52],
    ['pinned:c', 52],
  ])
})

test('pinned runtime preview precomputes source-pinned reorder shifts', () => {
  const table = prepareSidebarPinnedTargetTable({
    metrics: {
      paddingLeft: 8,
      paddingRight: 8,
      paddingTop: 8,
    },
    pinnedTabSlotEntriesLength: 4,
    sourcePinned: true,
    zoneRect: rect(64, 158, 8, 248),
  })

  const command = buildSidebarPinnedRuntimeTransformCommand({
    currentTable: table,
    entries: [
      { leaves: [{ tabId: 1 }], slotId: 'a' },
      { leaves: [{ tabId: 2 }], slotId: 'b' },
      { leaves: [{ tabId: 3 }], slotId: 'c' },
      { leaves: [{ tabId: 4 }], slotId: 'd' },
    ],
    preview: {
      draggedTabId: 2,
      sourcePinned: true,
      targetIndex: 3,
    },
    previewTable: table,
  })

  assert.ok(command)
  assert.equal(command.sectionMarginBottomPx, -4)
  assert.deepEqual([...command.transforms], [
    ['pinned:c', 'translate3d(-58px, 0px, 0)'],
    ['pinned:d', 'translate3d(-58px, 0px, 0)'],
  ])
  assert.deepEqual([...command.widths], [])
})

test('pinned runtime preview reserves a new row without structural fallback', () => {
  const currentTable = prepareSidebarPinnedTargetTable({
    metrics: {
      paddingLeft: 8,
      paddingRight: 8,
      paddingTop: 8,
    },
    pinnedTabSlotEntriesLength: 4,
    sourcePinned: true,
    zoneRect: rect(64, 158, 8, 248),
  })
  const previewTable = prepareSidebarPinnedTargetTable({
    metrics: {
      paddingLeft: 8,
      paddingRight: 8,
      paddingTop: 8,
    },
    pinnedTabSlotEntriesLength: 4,
    sourcePinned: false,
    zoneRect: rect(64, 158, 8, 248),
  })

  const command = buildSidebarPinnedRuntimeTransformCommand({
    currentTable,
    entries: [
      { leaves: [{ tabId: 1 }], slotId: 'a' },
      { leaves: [{ tabId: 2 }], slotId: 'b' },
      { leaves: [{ tabId: 3 }], slotId: 'c' },
      { leaves: [{ tabId: 4 }], slotId: 'd' },
    ],
    preview: {
      draggedTabId: 10,
      sourcePinned: false,
      targetIndex: 4,
    },
    previewTable,
  })

  assert.ok(command)
  assert.equal(command.sectionMarginBottomPx, -4)
  assert.equal(command.sectionMinHeightPx, 102)
  assert.deepEqual([...command.transforms], [])
  assert.deepEqual([...command.widths], [])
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

test('empty pinned boundary overlaps the normal list like the empty drop zone', () => {
  const listRect = rect(120, 360)
  const boundary = resolveSidebarPinnedBoundaryClientRect({
    listRect,
    pinnedGroupsRect: null,
    pinnedTabSlotEntriesLength: 0,
    sectionRect: rect(64, 64),
  })

  assert.deepEqual(boundary, {
    left: listRect.left,
    right: listRect.right,
    y: listRect.top + SIDEBAR_PINNED_EMPTY_DROP_ZONE_LIST_OVERLAP_PX,
  })
})

test('non-empty pinned boundary resolves to the rendered pinned section edge', () => {
  const listRect = rect(120, 360)
  const boundary = resolveSidebarPinnedBoundaryClientRect({
    listRect,
    pinnedGroupsRect: null,
    pinnedTabSlotEntriesLength: 2,
    sectionRect: rect(64, 104),
  })

  assert.deepEqual(boundary, {
    left: listRect.left,
    right: listRect.right,
    y: 120,
  })
})

test('pinned boundary resolves above pinned groups when they exist', () => {
  const pinnedGroupsRect = rect(92, 172)
  const boundary = resolveSidebarPinnedBoundaryClientRect({
    listRect: rect(180, 420),
    pinnedGroupsRect,
    pinnedTabSlotEntriesLength: 0,
    sectionRect: rect(52, 84),
  })

  assert.deepEqual(boundary, {
    left: pinnedGroupsRect.left,
    right: pinnedGroupsRect.right,
    y: pinnedGroupsRect.top,
  })
})

test('empty pinned geometry stays anchored when pinned groups scroll behind the fixed section', () => {
  const sectionRect = rect(64, 64)
  const resolveGeometry = (scrollTop: number) => {
    const pinnedGroupsRect = rect(92 - scrollTop, 172 - scrollTop)
    const listRect = rect(180 - scrollTop, 420 - scrollTop)
    return {
      boundary: resolveSidebarPinnedBoundaryClientRect({
        listRect,
        pinnedGroupsRect,
        pinnedTabSlotEntriesLength: 0,
        sectionRect,
      }),
      zone: resolveSidebarPinnedDropZoneClientRect({
        listRect,
        pinnedGroupsRect,
        pinnedTabSlotEntriesLength: 0,
        sectionRect,
        shouldCollapseSinglePinnedDragOut: false,
      }),
    }
  }

  const onceScrolledBehind = resolveGeometry(120)
  const deeplyScrolled = resolveGeometry(300)

  assert.deepEqual(onceScrolledBehind, {
    boundary: {
      left: sectionRect.left,
      right: sectionRect.right,
      y: sectionRect.bottom,
    },
    zone: {
      bottom: sectionRect.bottom,
      left: sectionRect.left,
      right: sectionRect.right,
      top: sectionRect.bottom - SIDEBAR_PINNED_EMPTY_DROP_ZONE_OUTSET_PX,
    },
  })
  assert.deepEqual(deeplyScrolled, onceScrolledBehind)
})

test('pinned boundary clamps to sticky pinned section when normal rows scroll underneath', () => {
  const boundary = resolveSidebarPinnedBoundaryClientRect({
    listRect: rect(12, 360),
    pinnedGroupsRect: null,
    sectionRect: rect(64, 120),
  })

  assert.deepEqual(boundary, {
    left: 8,
    right: 248,
    y: 120,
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

test('outside reorder preview still prefers the pinned group bottom when entering from below', () => {
  assert.equal(
    shouldPreferSidebarPinnedGroupBottomDropTarget({
      direction: 'up',
      pendingTargetGroupId: null,
      sourcePinned: false,
      sourcePinnedGroup: false,
    }),
    true,
  )
  assert.equal(
    shouldPreferSidebarPinnedGroupBottomDropTarget({
      direction: 'up',
      pendingTargetGroupId: 'pinned',
      sourcePinned: false,
      sourcePinnedGroup: false,
    }),
    false,
  )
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

test('simulation: normal preview suppresses standalone pinned release commit', () => {
  const tabGroups = [
    { id: 'pinned-group', pinned: true, tabIds: [1] },
    { id: 'normal-group', tabIds: [3] },
  ]

  assert.equal(
    shouldUseSidebarPinnedDropZoneRelease({
      pendingGroupDrop: null,
      releasedInPinnedDropZone: true,
      tabGroups,
      tabId: 2,
    }),
    true,
  )
  assert.equal(
    shouldUseSidebarPinnedDropZoneRelease({
      pendingGroupDrop: {
        tabId: 2,
        targetGroupId: null,
      },
      releasedInPinnedDropZone: true,
      tabGroups,
      tabId: 2,
    }),
    false,
  )
  assert.equal(
    shouldUseSidebarPinnedDropZoneRelease({
      pendingGroupDrop: {
        tabId: 2,
        targetGroupId: 'normal-group',
      },
      releasedInPinnedDropZone: true,
      tabGroups,
      tabId: 2,
    }),
    false,
  )
  assert.equal(
    shouldUseSidebarPinnedDropZoneRelease({
      pendingGroupDrop: {
        tabId: 2,
        targetGroupId: 'pinned-group',
      },
      releasedInPinnedDropZone: true,
      tabGroups,
      tabId: 2,
    }),
    true,
  )
  assert.equal(
    shouldUseSidebarPinnedDropZoneRelease({
      pendingGroupDrop: {
        tabId: 2,
        targetGroupId: null,
      },
      releasedInPinnedDropZone: false,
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

test('pinned group source re-entry follows the live projected section after exit', () => {
  const frozenRect = rect(75, 285)
  const liveRect = rect(75, 247)

  assert.equal(
    resolveSidebarPinnedGroupInteractionDropZoneRect({
      frozenRect,
      liveRect,
      pendingTargetGroupId: null,
      sourcePinnedGroup: true,
    }),
    liveRect,
  )
  assert.equal(
    resolveSidebarPinnedGroupInteractionDropZoneRect({
      frozenRect,
      liveRect,
      pendingTargetGroupId: 'project-group',
      sourcePinnedGroup: true,
    }),
    frozenRect,
  )
  assert.equal(
    resolveSidebarPinnedGroupInteractionDropZoneRect({
      frozenRect,
      liveRect,
      pendingTargetGroupId: null,
      sourcePinnedGroup: false,
    }),
    frozenRect,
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
    readGroupedDropSlotClientRect: (_groupId, tabIndex) => {
      assert.equal(tabIndex, 1)
      return { height: 34, y: 158 }
    },
  })

  assert.deepEqual(dropTarget, {
    orderIndex: 1,
    targetGroup: { groupId: 'pinned', tabIndex: 2 },
  })
})

test('simulation: retained pinned group edge rejects a preview-reflow jump from bottom to top', () => {
  const dropTarget = stabilizeSidebarPinnedGroupDropTarget({
    dropTarget: {
      orderIndex: 1,
      targetGroup: { groupId: 'pinned', tabIndex: 0 },
    },
    isPinnedGroupId: (groupId) => groupId === 'pinned',
    pendingMembership: {
      targetGroupId: 'pinned',
      targetGroupTabIndex: 4,
      targetOrderIndex: 5,
    },
    pointerClientY: 421,
    preservePendingTarget: true,
    readGroupedDropSlotClientRect: (_groupId, tabIndex) => {
      assert.equal(tabIndex, 0)
      return { height: 34, y: 247 }
    },
  })

  assert.deepEqual(dropTarget, {
    orderIndex: 5,
    targetGroup: { groupId: 'pinned', tabIndex: 4 },
  })
})

test('simulation: upward pinned-group drag cannot regress into a lower group after preview reflow', () => {
  const dropTarget = stabilizeSidebarPinnedGroupDropTarget({
    direction: 'up',
    dropTarget: {
      orderIndex: 1,
      targetGroup: { groupId: 'lower', tabIndex: 0 },
    },
    isPinnedGroupId: () => true,
    pendingMembership: {
      targetGroupId: 'upper',
      targetGroupTabIndex: 1,
      targetOrderIndex: 1,
    },
    pointerClientY: 183,
    preservePendingTarget: false,
    readGroupedDropSlotClientRect: (groupId) => ({
      height: 34,
      y: groupId === 'upper' ? 125 : 247,
    }),
  })

  assert.deepEqual(dropTarget, {
    orderIndex: 1,
    targetGroup: { groupId: 'upper', tabIndex: 1 },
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
