import assert from 'node:assert/strict'
import test from 'node:test'

import type { TabGroup } from '../../src/renderer/features/tabs/groups/tab-groups.ts'
import {
  buildPreparedSidebarDragPlacementSlotTable,
  resolvePreparedSidebarDragPlacementSlot,
} from '../../src/renderer/features/tabs/lib/sidebar-drag-placement.ts'
import {
  resolvePreparedSidebarSlotDropTarget,
  type PreparedSidebarRect,
  type PreparedSidebarSlot,
} from '../../src/renderer/features/tabs/lib/sidebar-layout-model.ts'

type Entry = {
  leaves: readonly { tabId: number }[]
  slotId: string
}

function group(options: Partial<TabGroup> & { id: string; tabIds: number[] }): TabGroup {
  return {
    collapsed: false,
    createdAt: 0,
    name: options.id,
    ...options,
  }
}

function rect(top: number, height = 34): PreparedSidebarRect {
  return {
    bottom: top + height,
    height,
    left: 0,
    right: 280,
    top,
    width: 280,
    x: 0,
    y: top,
  }
}

function entry(tabId: number): Entry {
  return {
    leaves: [{ tabId }],
    slotId: `slot-${tabId}`,
  }
}

function ungroupedSlot(tabId: number, top: number): PreparedSidebarSlot<Entry> {
  const slotEntry = entry(tabId)
  return {
    entry: slotEntry,
    key: `tab-slot:${slotEntry.slotId}`,
    kind: 'ungrouped-tab-slot',
    rect: rect(top),
    tabId,
    tabIds: [tabId],
  }
}

function groupTitleSlot(
  tabGroup: TabGroup,
  top: number,
  options: { collapsed?: boolean } = {},
): PreparedSidebarSlot<Entry> {
  const tabs = tabGroup.tabIds.map(entry)
  return {
    group: {
      ...tabGroup,
      collapsed: options.collapsed ?? tabGroup.collapsed,
    },
    key: `group-title:${tabGroup.id}`,
    kind: 'group-title-slot',
    rect: rect(top),
    representativeTab: tabs[0] ?? null,
    tabIds: options.collapsed ? [...tabGroup.tabIds] : [],
    tabs,
  }
}

function groupTabSlot(
  tabGroup: TabGroup,
  tabId: number,
  groupTabIndex: number,
  top: number,
): PreparedSidebarSlot<Entry> {
  const slotEntry = entry(tabId)
  return {
    entry: slotEntry,
    group: tabGroup,
    groupTabIndex,
    key: `tab-slot:${slotEntry.slotId}`,
    kind: 'group-tab-slot',
    rect: rect(top),
    tabId,
    tabIds: [tabId],
  }
}

const tableOptions = {
  bottomExitBufferPx: -8,
  draggedSlotBoundaryOffsetPx: 10,
  groupTitleTopEntryInsetPx: -18,
}

test('prepared placement table resolves group entry and bottom exit as canonical placements', () => {
  const tabGroup = group({ id: 'g', tabIds: [2, 3] })
  const slots: PreparedSidebarSlot<Entry>[] = [
    ungroupedSlot(1, 0),
    groupTitleSlot(tabGroup, 42),
    groupTabSlot(tabGroup, 2, 0, 80),
    groupTabSlot(tabGroup, 3, 1, 118),
    ungroupedSlot(4, 164),
  ]
  const table = buildPreparedSidebarDragPlacementSlotTable({
    ...tableOptions,
    bottomExitGroupId: 'g',
    draggedTabIds: [1],
    slots,
  })

  assert.deepEqual(resolvePreparedSidebarDragPlacementSlot(table, 132)?.placement, {
    groupId: 'g',
    kind: 'group',
    orderIndex: 1,
    tabIndex: 1,
  })
  assert.deepEqual(resolvePreparedSidebarDragPlacementSlot(table, 132)?.region, {
    groupId: 'g',
    kind: 'inside-group-index',
    tabIndex: 1,
  })
  assert.deepEqual(resolvePreparedSidebarDragPlacementSlot(table, 154)?.placement, {
    kind: 'normal',
    orderIndex: 2,
  })
  assert.deepEqual(resolvePreparedSidebarDragPlacementSlot(table, 154)?.region, {
    groupId: 'g',
    kind: 'after-group',
  })
  assert.equal(resolvePreparedSidebarDragPlacementSlot(table, 154)?.band, 'after-group')
})

test('prepared placement table matches the legacy slot resolver at selected boundaries', () => {
  const tabGroup = group({ id: 'g', tabIds: [2, 3] })
  const slots: PreparedSidebarSlot<Entry>[] = [
    ungroupedSlot(1, 0),
    groupTitleSlot(tabGroup, 42),
    groupTabSlot(tabGroup, 2, 0, 80),
    groupTabSlot(tabGroup, 3, 1, 118),
    ungroupedSlot(4, 164),
  ]
  const table = buildPreparedSidebarDragPlacementSlotTable({
    ...tableOptions,
    bottomExitGroupId: 'g',
    draggedTabIds: [1],
    slots,
  })

  for (const pointerClientY of [-20, 30, 50, 88, 132, 154, 190]) {
    assert.deepEqual(
      resolvePreparedSidebarDragPlacementSlot(table, pointerClientY)?.dropTarget,
      resolvePreparedSidebarSlotDropTarget({
        ...tableOptions,
        bottomExitGroupId: 'g',
        draggedTabIds: [1],
        pointerClientY,
        slots,
      }),
    )
  }
})

test('collapsed group placement only becomes inside-group after dwell exposes the group', () => {
  const tabGroup = group({ collapsed: true, id: 'g', tabIds: [2, 3] })
  const slots: PreparedSidebarSlot<Entry>[] = [
    ungroupedSlot(1, 0),
    groupTitleSlot(tabGroup, 42, { collapsed: true }),
    ungroupedSlot(4, 88),
  ]

  const closedTable = buildPreparedSidebarDragPlacementSlotTable({
    ...tableOptions,
    draggedTabIds: [1],
    slots,
  })
  assert.deepEqual(resolvePreparedSidebarDragPlacementSlot(closedTable, 50)?.placement, {
    kind: 'normal',
    orderIndex: 0,
  })
  assert.deepEqual(resolvePreparedSidebarDragPlacementSlot(closedTable, 50)?.region, {
    groupId: 'g',
    kind: 'group-header',
  })

  const openTable = buildPreparedSidebarDragPlacementSlotTable({
    ...tableOptions,
    allowedCollapsedGroupId: 'g',
    draggedTabIds: [1],
    slots,
  })
  assert.deepEqual(resolvePreparedSidebarDragPlacementSlot(openTable, 50)?.placement, {
    groupId: 'g',
    kind: 'group',
    orderIndex: 0,
    tabIndex: 0,
  })
  assert.deepEqual(resolvePreparedSidebarDragPlacementSlot(openTable, 50)?.region, {
    groupId: 'g',
    kind: 'group-header',
  })
})

test('placement table can mark group slots as pinned without changing drop geometry', () => {
  const pinnedGroup = group({ id: 'pg', pinned: true, tabIds: [2] })
  const slots: PreparedSidebarSlot<Entry>[] = [
    groupTitleSlot(pinnedGroup, 0),
    groupTabSlot(pinnedGroup, 2, 0, 38),
  ]
  const table = buildPreparedSidebarDragPlacementSlotTable({
    ...tableOptions,
    draggedTabIds: [1],
    isPinnedGroupId: (groupId) => groupId === 'pg',
    slots,
  })

  assert.deepEqual(resolvePreparedSidebarDragPlacementSlot(table, 46)?.placement, {
    groupId: 'pg',
    kind: 'pinned-group',
    orderIndex: 0,
    tabIndex: 0,
  })
  assert.deepEqual(resolvePreparedSidebarDragPlacementSlot(table, 46)?.region, {
    groupId: 'pg',
    kind: 'inside-group-index',
    tabIndex: 0,
  })
})
