import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildSidebarSectionsModel,
  resolveSidebarPinnedGroupBoundaryTop,
  shouldEnterSidebarPinnedGroupSectionByDirectionalEdge,
  shouldExitSidebarPinnedGroupSectionByDirectionalEdge,
} from '../../src/renderer/features/tabs/lib/sidebar-sections.ts'

test('sidebar sections hide the pinned group boundary when the section is empty and idle', () => {
  const sections = buildSidebarSectionsModel({
    groupDragPreviewActive: false,
    normalRowsLength: 4,
    pendingDropTargetsPinnedGroup: false,
    pinnedGroupHeight: 0,
    pinnedGroupRowsLength: 0,
    pinnedGroupSectionMounted: false,
  })

  assert.deepEqual(sections.pinnedTabGroups, {
    empty: true,
    height: 0,
    id: 'pinned-tab-groups',
    mounted: false,
    rowCount: 0,
  })
  assert.equal(sections.pinnedGroupBoundary.state, 'hidden')
  assert.equal(sections.pinnedGroupBoundary.motionKey, 'section-boundary:pinned-tab-groups:normal-tabs')
  assert.equal(sections.pinnedGroupBoundary.top, 0)
  assert.equal(sections.pinnedGroupBoundary.visible, false)
})

test('sidebar sections expose a preview boundary while a group crosses into pinned groups', () => {
  const sections = buildSidebarSectionsModel({
    groupDragPreviewActive: true,
    normalRowsLength: 5,
    pendingDropTargetsPinnedGroup: false,
    pinnedGroupHeight: 88,
    pinnedGroupRowsLength: 3,
    pinnedGroupSectionMounted: true,
  })

  assert.equal(sections.pinnedTabGroups.empty, false)
  assert.equal(sections.pinnedTabGroups.height, 88)
  assert.equal(sections.pinnedGroupBoundary.from, 'pinned-tab-groups')
  assert.equal(sections.pinnedGroupBoundary.to, 'normal-tabs')
  assert.equal(sections.pinnedGroupBoundary.state, 'preview')
  assert.equal(sections.pinnedGroupBoundary.previewActive, true)
  assert.equal(sections.pinnedGroupBoundary.top, 96)
  assert.equal(sections.pinnedGroupBoundary.visible, true)
})

test('sidebar sections prioritize pending-drop boundary state over passive visibility', () => {
  const sections = buildSidebarSectionsModel({
    groupDragPreviewActive: false,
    normalRowsLength: 5,
    pendingDropTargetsPinnedGroup: true,
    pinnedGroupHeight: 88,
    pinnedGroupRowsLength: 3,
    pinnedGroupSectionMounted: true,
  })

  assert.equal(sections.pinnedGroupBoundary.state, 'pending-drop')
  assert.equal(sections.pinnedGroupBoundary.pendingDropActive, true)
  assert.equal(sections.pinnedGroupBoundary.top, 96)
  assert.equal(sections.pinnedGroupBoundary.visible, true)
})

test('sidebar sections keep committed pinned groups behind an idle visible boundary', () => {
  const sections = buildSidebarSectionsModel({
    groupDragPreviewActive: false,
    normalRowsLength: 5,
    pendingDropTargetsPinnedGroup: false,
    pinnedGroupHeight: 88,
    pinnedGroupRowsLength: 3,
    pinnedGroupSectionMounted: true,
  })

  assert.equal(sections.pinnedGroupBoundary.state, 'idle')
  assert.equal(sections.pinnedGroupBoundary.previewActive, false)
  assert.equal(sections.pinnedGroupBoundary.top, 96)
  assert.equal(sections.pinnedGroupBoundary.visible, true)
})

test('pinned group boundary top collapses to the section origin when no rows render', () => {
  assert.equal(
    resolveSidebarPinnedGroupBoundaryTop({ pinnedGroupHeight: 88, pinnedGroupRowsLength: 0 }),
    0,
  )
  assert.equal(
    resolveSidebarPinnedGroupBoundaryTop({ pinnedGroupHeight: 88, pinnedGroupRowsLength: 3 }),
    96,
  )
})

test('pinned group section enter requires upward motion past the base boundary', () => {
  const baseBoundaryY = 136

  // Top edge just crossed the boundary: the group starts overlapping the
  // section, so the divider previews immediately.
  assert.equal(
    shouldEnterSidebarPinnedGroupSectionByDirectionalEdge(
      { active: false, direction: 'up', draggedBounds: { bottom: 207.5, top: 135.5 } },
      baseBoundaryY,
    ),
    true,
  )
  // Top edge has not crossed the boundary yet.
  assert.equal(
    shouldEnterSidebarPinnedGroupSectionByDirectionalEdge(
      { active: false, direction: 'up', draggedBounds: { bottom: 208.5, top: 136.5 } },
      baseBoundaryY,
    ),
    false,
  )
  // Downward motion never enters, even above the boundary.
  assert.equal(
    shouldEnterSidebarPinnedGroupSectionByDirectionalEdge(
      { active: false, direction: 'down', draggedBounds: { bottom: 120, top: 48 } },
      baseBoundaryY,
    ),
    false,
  )
  // Already active previews never re-enter.
  assert.equal(
    shouldEnterSidebarPinnedGroupSectionByDirectionalEdge(
      { active: true, direction: 'up', draggedBounds: { bottom: 120, top: 48 } },
      baseBoundaryY,
    ),
    false,
  )
  assert.equal(
    shouldEnterSidebarPinnedGroupSectionByDirectionalEdge(
      { active: false, direction: 'up', draggedBounds: { bottom: 120, top: 48 } },
      null,
    ),
    false,
  )
})

test('pinned group section exit requires downward motion past the current boundary', () => {
  const currentBoundaryY = 232

  assert.equal(
    shouldExitSidebarPinnedGroupSectionByDirectionalEdge(
      { active: true, direction: 'down', draggedBounds: { bottom: 232.5, top: 160.5 } },
      currentBoundaryY,
    ),
    true,
  )
  assert.equal(
    shouldExitSidebarPinnedGroupSectionByDirectionalEdge(
      { active: true, direction: 'down', draggedBounds: { bottom: 231.5, top: 159.5 } },
      currentBoundaryY,
    ),
    false,
  )
  // Upward motion never exits, even below the boundary.
  assert.equal(
    shouldExitSidebarPinnedGroupSectionByDirectionalEdge(
      { active: true, direction: 'up', draggedBounds: { bottom: 240, top: 168 } },
      currentBoundaryY,
    ),
    false,
  )
  assert.equal(
    shouldExitSidebarPinnedGroupSectionByDirectionalEdge(
      { active: false, direction: 'down', draggedBounds: { bottom: 240, top: 168 } },
      currentBoundaryY,
    ),
    false,
  )
})

test('pinned group section enter and exit boundaries are mutually consistent', () => {
  // Repro geometry from /tmp/sol-drag-debug.ndjson: base boundary at the
  // scroll content top (empty base section), preview boundary ~96px lower.
  const baseBoundaryY = 40
  const currentBoundaryYWithPreview = 136
  const enteredBounds = { bottom: 111.5, top: 39.5 }

  assert.equal(
    shouldEnterSidebarPinnedGroupSectionByDirectionalEdge(
      { active: false, direction: 'up', draggedBounds: enteredBounds },
      baseBoundaryY,
    ),
    true,
  )
  // Immediately after entering, the same bounds must not trigger an exit
  // against the post-preview boundary — this is the oscillation guard.
  assert.equal(
    shouldExitSidebarPinnedGroupSectionByDirectionalEdge(
      { active: true, direction: 'down', draggedBounds: enteredBounds },
      currentBoundaryYWithPreview,
    ),
    false,
  )

  const exitedBounds = { bottom: 136.5, top: 64.5 }
  assert.equal(
    shouldExitSidebarPinnedGroupSectionByDirectionalEdge(
      { active: true, direction: 'down', draggedBounds: exitedBounds },
      currentBoundaryYWithPreview,
    ),
    true,
  )
  // Immediately after exiting, the same bounds must not re-enter against
  // the collapsed base boundary.
  assert.equal(
    shouldEnterSidebarPinnedGroupSectionByDirectionalEdge(
      { active: false, direction: 'up', draggedBounds: exitedBounds },
      baseBoundaryY,
    ),
    false,
  )
})
