import assert from 'node:assert/strict'
import test from 'node:test'

import { projectSidebarTabGroupsForPreview } from '../../src/renderer/features/tabs/lib/sidebar-drag-model.ts'
import {
  buildSidebarLayoutSnapshot,
  buildSidebarSlotsWithPlaceholder,
  filterSidebarEntriesForPinnedPreview,
  sidebarSlotTabIds,
  type SidebarRenderRow,
  type SidebarSourceGroupPlaceholder,
} from '../../src/renderer/features/tabs/lib/sidebar-layout-model.ts'
import {
  resolveSidebarEffectiveHoverInsertionState,
  type SidebarHoverInsertionState,
} from '../../src/renderer/features/tabs/lib/sidebar-hover-insertion.ts'
import {
  resolveSidebarSlotDropTarget,
  type TabGroup,
} from '../../src/renderer/features/tabs/groups/tab-groups.ts'

type Entry = {
  leaves: { tabId: number }[]
  slotId: string
  tabId: number
}

function entry(tabId: number): Entry {
  return {
    leaves: [{ tabId }],
    slotId: `e${tabId}`,
    tabId,
  }
}

function group(id: string, tabIds: number[], collapsed = false): TabGroup {
  return {
    collapsed,
    createdAt: 1,
    id,
    name: id,
    tabIds,
  }
}

function snapshotRows(rows: readonly SidebarRenderRow<Entry>[]) {
  return rows.map((row) => ({
    groupId:
      row.kind === 'group-header' || row.kind === 'group-tab'
        ? row.group.id
        : row.kind === 'group-spacer'
          ? row.groupId
          : null,
    height: row.layout.height,
    key: row.key,
    kind: row.kind,
    pending: row.kind === 'group-tab' ? row.isPendingDrop : false,
    tabId: row.kind === 'group-tab' || row.kind === 'ungrouped-tab' ? row.tabId : null,
    top: row.layout.top,
  }))
}

function layout(
  entries: Entry[],
  groups: TabGroup[],
  options: {
    hoverInsertionState?: { insertionIndex: number; slotSizePx: number } | null
    pendingGroupDrop?: { tabId: number; targetGroupId: string | null } | null
    placeholder?: SidebarSourceGroupPlaceholder | null
    placeholderSide?: 'after-dragged-tab' | 'before-dragged-tab'
  } = {},
) {
  const slots = buildSidebarSlotsWithPlaceholder(
    entries,
    groups,
    (candidate) => candidate.tabId,
    (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
    options.placeholder ?? null,
    options.placeholderSide ?? 'before-dragged-tab',
  )
  return buildSidebarLayoutSnapshot({
    hoverInsertionState: options.hoverInsertionState ?? null,
    pendingGroupDrop: options.pendingGroupDrop ?? null,
    slots,
  })
}

test('sidebar layout projects grouped and ungrouped rows with deterministic geometry', () => {
  const result = layout(
    [entry(1), entry(2), entry(3), entry(4)],
    [group('g', [2, 3])],
  )

  assert.deepEqual(snapshotRows(result.rows), [
    { groupId: null, height: 34, key: 'ungrouped-tab:e1', kind: 'ungrouped-tab', pending: false, tabId: 1, top: 8 },
    { groupId: 'g', height: 34, key: 'group-header:g', kind: 'group-header', pending: false, tabId: null, top: 46 },
    { groupId: 'g', height: 34, key: 'group-tab:g:e2', kind: 'group-tab', pending: false, tabId: 2, top: 84 },
    { groupId: 'g', height: 34, key: 'group-tab:g:e3', kind: 'group-tab', pending: false, tabId: 3, top: 122 },
    { groupId: 'g', height: 4, key: 'group-spacer:g', kind: 'group-spacer', pending: false, tabId: null, top: 160 },
    { groupId: null, height: 34, key: 'ungrouped-tab:e4', kind: 'ungrouped-tab', pending: false, tabId: 4, top: 168 },
  ])
  assert.equal(result.totalHeight, 202)
})

test('collapsed groups hide member rows behind a single title row', () => {
  const result = layout(
    [entry(1), entry(2), entry(3), entry(4)],
    [group('g', [2, 3], true)],
  )

  assert.deepEqual(snapshotRows(result.rows), [
    { groupId: null, height: 34, key: 'ungrouped-tab:e1', kind: 'ungrouped-tab', pending: false, tabId: 1, top: 8 },
    { groupId: 'g', height: 34, key: 'group-header:g', kind: 'group-header', pending: false, tabId: null, top: 46 },
    { groupId: null, height: 34, key: 'ungrouped-tab:e4', kind: 'ungrouped-tab', pending: false, tabId: 4, top: 84 },
  ])
})

test('pending group drops mark only the projected target tab row', () => {
  const groups = [group('g', [2, 3])]
  const pending = {
    sourceGroupId: null,
    tabId: 1,
    targetGroupId: 'g',
    targetGroupTabIndex: 1,
    targetOrderIndex: 1,
  }
  const visualGroups = projectSidebarTabGroupsForPreview(groups, pending)
  const result = layout(
    [entry(2), entry(1), entry(3)],
    visualGroups,
    { pendingGroupDrop: pending },
  )

  assert.deepEqual(
    snapshotRows(result.rows).map((row) => [row.key, row.pending]),
    [
      ['group-header:g', false],
      ['group-tab:g:e2', false],
      ['group-tab:g:e1', true],
      ['group-tab:g:e3', false],
      ['group-spacer:g', false],
    ],
  )
})

test('source placeholders and phantom rows participate in the same layout snapshot', () => {
  const result = layout(
    [entry(1), entry(3)],
    [],
    {
      hoverInsertionState: { insertionIndex: 1, slotSizePx: 40 },
      placeholder: {
        draggedTabIds: [2],
        group: group('g', [2]),
        tabOrderIndex: 1,
      },
    },
  )

  assert.deepEqual(snapshotRows(result.rows), [
    { groupId: null, height: 34, key: 'ungrouped-tab:e1', kind: 'ungrouped-tab', pending: false, tabId: 1, top: 8 },
    { groupId: null, height: 40, key: 'phantom', kind: 'phantom', pending: false, tabId: null, top: 46 },
    { groupId: 'g', height: 34, key: 'group-header:g', kind: 'group-header', pending: false, tabId: null, top: 90 },
    { groupId: null, height: 34, key: 'ungrouped-tab:e3', kind: 'ungrouped-tab', pending: false, tabId: 3, top: 128 },
  ])
})

test('simulation: pinned preview suppresses stale normal-list phantom gap', () => {
  const staleNormalHover: SidebarHoverInsertionState = {
    insertionIndex: 1,
    previewSessionId: 'local-drag-preview',
    slotSizePx: 34,
    tab: {
      active: false,
      favicon: '',
      tabId: 2,
      title: 'New Tab',
      url: 'about:blank',
    },
  }
  const unsuppressed = layout(
    [entry(3), entry(4)],
    [],
    { hoverInsertionState: staleNormalHover },
  )
  assert.deepEqual(snapshotRows(unsuppressed.rows), [
    { groupId: null, height: 34, key: 'ungrouped-tab:e3', kind: 'ungrouped-tab', pending: false, tabId: 3, top: 8 },
    { groupId: null, height: 34, key: 'phantom', kind: 'phantom', pending: false, tabId: null, top: 46 },
    { groupId: null, height: 34, key: 'ungrouped-tab:e4', kind: 'ungrouped-tab', pending: false, tabId: 4, top: 84 },
  ])

  const suppressedHover = resolveSidebarEffectiveHoverInsertionState({
    hoverInsertionState: staleNormalHover,
    localHoverInsertionState: null,
    suppressHoverInsertion: true,
  })
  const suppressed = layout(
    [entry(3), entry(4)],
    [],
    { hoverInsertionState: suppressedHover },
  )

  assert.deepEqual(snapshotRows(suppressed.rows), [
    { groupId: null, height: 34, key: 'ungrouped-tab:e3', kind: 'ungrouped-tab', pending: false, tabId: 3, top: 8 },
    { groupId: null, height: 34, key: 'ungrouped-tab:e4', kind: 'ungrouped-tab', pending: false, tabId: 4, top: 46 },
  ])
})

test('simulation: standalone pinned preview removes the dragged normal row', () => {
  const previous = layout([entry(3), entry(4)], [])
  const visualEntries = filterSidebarEntriesForPinnedPreview(
    [entry(3), entry(4)],
    [3],
  )
  const next = layout(visualEntries, [])

  assert.deepEqual(snapshotRows(next.rows), [
    { groupId: null, height: 34, key: 'ungrouped-tab:e4', kind: 'ungrouped-tab', pending: false, tabId: 4, top: 8 },
  ])
  assert.equal(previous.totalHeight - next.totalHeight, 38)
})

test('simulation: last-tab source placeholder moves after the dragged slot at the source index', () => {
  const sourceGroup = group('g', [1])
  const pending = {
    sourceGroupId: sourceGroup.id,
    sourceGroupPlaceholderSide: 'after-dragged-tab' as const,
    tabId: 1,
    targetGroupId: null,
    targetGroupTabIndex: null,
    targetOrderIndex: 1,
  }
  const visualGroups = projectSidebarTabGroupsForPreview([sourceGroup], pending)
  const entries = [entry(0), entry(1), entry(2)]
  const slots = buildSidebarSlotsWithPlaceholder(
    entries,
    visualGroups,
    (candidate) => candidate.tabId,
    (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
    {
      draggedTabIds: [1],
      group: sourceGroup,
      tabOrderIndex: 1,
    },
    'after-dragged-tab',
  )
  const sourceSlot = slots.find((slot) => slot.kind === 'group-title-slot' && slot.group.id === sourceGroup.id)

  assert.equal(visualGroups.some((candidate) => candidate.id === sourceGroup.id), false)
  assert.equal(slots[2]?.kind, 'group-title-slot')
  assert.ok(sourceSlot?.kind === 'group-title-slot')
  assert.deepEqual(sourceSlot.group.tabIds, [])
  assert.equal(sourceSlot.group.collapsed, false)

  const result = buildSidebarLayoutSnapshot({
    pendingGroupDrop: pending,
    slots,
  })
  assert.deepEqual(
    snapshotRows(result.rows).map((row) => row.key),
    [
      'ungrouped-tab:e0',
      'ungrouped-tab:e1',
      'group-header:g',
      'ungrouped-tab:e2',
    ],
  )

  const rects = new Map(
    slots.map((slot, index) => [
      slot,
      {
        bottom: index * 38 + 34,
        height: 34,
        top: index * 38,
      },
    ]),
  )
  const dropTarget = resolveSidebarSlotDropTarget(
    slots,
    [1],
    80,
    -12,
    (slot) => sidebarSlotTabIds(slot, (candidate) => candidate.leaves.map((leaf) => leaf.tabId)),
    (slot) => rects.get(slot) ?? null,
    {
      draggedSlotBoundaryOffsetPx: 10,
      groupTitleTopEntryInsetPx: -18,
    },
  )

  assert.deepEqual(dropTarget, {
    orderIndex: 1,
    targetGroup: { groupId: sourceGroup.id, tabIndex: 0 },
  })
})

test('simulation: downward last-tab source placeholder stays before the dragged slot at the source index', () => {
  const sourceGroup = group('g', [1])
  const pending = {
    sourceGroupId: sourceGroup.id,
    sourceGroupPlaceholderSide: 'before-dragged-tab' as const,
    tabId: 1,
    targetGroupId: null,
    targetGroupTabIndex: null,
    targetOrderIndex: 1,
  }
  const result = layout(
    [entry(0), entry(1), entry(2)],
    projectSidebarTabGroupsForPreview([sourceGroup], pending),
    {
      pendingGroupDrop: pending,
      placeholder: {
        draggedTabIds: [1],
        group: sourceGroup,
        tabOrderIndex: 1,
      },
      placeholderSide: 'before-dragged-tab',
    },
  )

  assert.deepEqual(
    snapshotRows(result.rows).map((row) => row.key),
    [
      'ungrouped-tab:e0',
      'group-header:g',
      'ungrouped-tab:e1',
      'ungrouped-tab:e2',
    ],
  )
})

test('simulation: last-tab source placeholder stays at its source position for later slots', () => {
  const sourceGroup = group('g', [1])
  const visualGroups = projectSidebarTabGroupsForPreview([sourceGroup], {
    sourceGroupId: sourceGroup.id,
    sourceGroupPlaceholderSide: 'before-dragged-tab',
    tabId: 1,
    targetGroupId: null,
    targetGroupTabIndex: null,
    targetOrderIndex: 2,
  })
  const result = layout(
    [entry(0), entry(2), entry(1)],
    visualGroups,
    {
      placeholder: {
        draggedTabIds: [1],
        group: sourceGroup,
        tabOrderIndex: 1,
      },
      placeholderSide: 'before-dragged-tab',
    },
  )

  assert.deepEqual(
    snapshotRows(result.rows).map((row) => row.key),
    [
      'ungrouped-tab:e0',
      'group-header:g',
      'ungrouped-tab:e2',
      'ungrouped-tab:e1',
    ],
  )
})
