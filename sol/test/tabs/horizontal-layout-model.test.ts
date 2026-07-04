import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildHorizontalDragSourceGroupPlaceholder,
  buildHorizontalLayoutSnapshot,
  buildPreparedHorizontalTabStripGeometry,
  estimateHorizontalGroupLabelWidth,
  getVisibleHorizontalGroupTabs,
  projectHorizontalReorderPreviewEntries,
  projectHorizontalTabGroupsForPreview,
  simulateHorizontalCssSizing,
  type HorizontalTopLevelItem,
} from '../../src/renderer/features/tabs/lib/horizontal-layout-model.ts'
import type { TabGroup } from '../../src/renderer/features/tabs/groups/tab-groups.ts'

type Entry = {
  leaves: { id?: string; tabId: number }[]
  slotId: string
  tabId: number
}

function entry(tabId: number, leaves: Entry['leaves'] = [{ tabId }]): Entry {
  return {
    leaves,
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

function layout(
  entries: Entry[],
  groups: TabGroup[],
  options: {
    activeCellId?: string | null
    activeTabId?: number | null
    hoverInsertionState?: { insertionIndex: number; slotSizePx?: number } | null
    pendingGroupDrop?: {
      sourceGroupId?: string | null
      sourceGroupPlaceholderSide?: 'after-dragged-tab' | 'before-dragged-tab' | null
      tabId: number
      targetGroupId: string | null
      targetGroupTabIndex?: number | null
    } | null
  } = {},
) {
  const sourceGroup = options.pendingGroupDrop?.sourceGroupId
    ? groups.find((candidate) => candidate.id === options.pendingGroupDrop?.sourceGroupId) ?? null
    : null
  const sourceEntry = options.pendingGroupDrop
    ? entries.find((candidate) => candidate.tabId === options.pendingGroupDrop?.tabId) ?? null
    : null
  return buildHorizontalLayoutSnapshot({
    entries,
    getEntryTabIds: (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
    getTabId: (candidate) => candidate.tabId,
    groups,
    hoverInsertionState: options.hoverInsertionState ?? null,
    isEntryActive: (candidate) =>
      candidate.leaves.some((leaf) =>
        leaf.tabId === options.activeTabId ||
        (options.activeCellId !== null && options.activeCellId !== undefined && leaf.id === options.activeCellId)
      ),
    pendingGroupDrop: options.pendingGroupDrop ?? null,
    sourceGroupPlaceholder: sourceGroup && sourceEntry
      ? buildHorizontalDragSourceGroupPlaceholder({
          entries,
          entry: sourceEntry,
          getEntryTabIds: (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
          getTabId: (candidate) => candidate.tabId,
          group: sourceGroup,
        })
      : null,
  })
}

function topLevelSummary(items: readonly HorizontalTopLevelItem<Entry>[]) {
  return items.map((item) => ({
    groupId: item.kind === 'group-run' ? item.group.id : null,
    kind: item.kind,
    tabIds: item.kind === 'group-run'
      ? item.tabs.map((candidate) => candidate.tabId)
      : [item.entry.tabId],
  }))
}

test('prepared horizontal geometry records slot midpoints and tab order indexes', () => {
  const geometry = buildPreparedHorizontalTabStripGeometry({
    containerWidth: 520,
    fixedWidth: 96,
    slots: [
      { key: 'tab:1', kind: 'tab', left: 10, tabIds: [1], width: 100 },
      { groupId: 'g', key: 'group:g', kind: 'group', left: 114, tabIds: [2, 3], width: 220 },
      { key: 'tab:4', kind: 'tab', left: 338, tabIds: [4], width: 120 },
    ],
    tabWidth: 110,
  })

  assert.deepEqual(geometry.slotIds, ['tab:1', 'group:g', 'tab:4'])
  assert.deepEqual(geometry.tabIds, [1, 2, 3, 4])
  assert.equal(geometry.slots[1].midpoint, 224)
  assert.equal(geometry.slots[1].right, 334)
  assert.equal(geometry.groupWidths.get('g'), 220)
  assert.equal(geometry.tabIdToOrderIndex.get(3), 2)
  assert.equal(geometry.fixedWidth, 96)
  assert.equal(geometry.tabWidth, 110)
})

test('horizontal reorder preview reorders entries without mutating tab order inputs', () => {
  const sourceEntries = [
    entry(1),
    entry(2, [{ tabId: 2 }, { tabId: 20 }]),
    entry(3),
    entry(4),
  ]

  const preview = projectHorizontalReorderPreviewEntries(
    sourceEntries,
    { draggedTabIds: [3], targetIndex: 1 },
    (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
  )

  assert.deepEqual(preview.map((candidate) => candidate.tabId), [1, 3, 2, 4])
  assert.deepEqual(sourceEntries.map((candidate) => candidate.tabId), [1, 2, 3, 4])
})

test('horizontal layout projects grouped runs and ungrouped tabs in tab order', () => {
  const result = layout(
    [entry(1), entry(2), entry(3), entry(4)],
    [group('g', [3, 2])],
  )

  assert.deepEqual(topLevelSummary(result.topLevelItems), [
    { groupId: null, kind: 'tab', tabIds: [1] },
    { groupId: 'g', kind: 'group-run', tabIds: [3, 2] },
    { groupId: null, kind: 'tab', tabIds: [4] },
  ])
  assert.equal(result.visibleTabSlotCount, 4)
  assert.deepEqual(result.groupedItems.map((item) => item.kind), ['tab', 'group', 'tab', 'tab', 'tab'])
})

test('collapsed groups expose only active tabs as visible horizontal slots', () => {
  const result = layout(
    [entry(1), entry(2), entry(3), entry(4)],
    [group('g', [2, 3], true)],
    { activeTabId: 3 },
  )
  const item = result.topLevelItems[1]
  assert.equal(item.kind, 'group-run')
  if (item.kind !== 'group-run') return

  assert.deepEqual(getVisibleHorizontalGroupTabs(item, (candidate) => candidate.tabId === 3).map((candidate) => candidate.tabId), [3])
  assert.equal(result.visibleTabSlotCount, 3)
})

test('split tabs remain one horizontal slot while active leaves drive collapsed group visibility', () => {
  const splitEntry = entry(2, [{ id: 'left', tabId: 2 }, { id: 'right', tabId: 20 }])
  const result = layout(
    [entry(1), splitEntry, entry(3)],
    [group('g', [20], true)],
    { activeCellId: 'right' },
  )

  assert.equal(result.visibleTabSlotCount, 3)
  assert.deepEqual(topLevelSummary(result.topLevelItems), [
    { groupId: null, kind: 'tab', tabIds: [1] },
    { groupId: 'g', kind: 'group-run', tabIds: [2] },
    { groupId: null, kind: 'tab', tabIds: [3] },
  ])
  assert.deepEqual(result.slots[1]?.tabIds, [2, 20])
  assert.deepEqual(result.slots[1]?.groupLayout?.visibleTabIds, [2, 20])
})

test('pending group previews move the dragged tab into the target group without mutating inputs', () => {
  const groups = [group('g', [2, 3])]
  const visualGroups = projectHorizontalTabGroupsForPreview(groups, {
    tabId: 1,
    targetGroupId: 'g',
    targetGroupTabIndex: 1,
  })

  assert.deepEqual(groups[0].tabIds, [2, 3])
  assert.deepEqual(visualGroups[0].tabIds, [2, 1, 3])
  assert.equal(visualGroups[0].collapsed, false)
})

test('left-edge pending group preview places the dragged tab before existing group tabs', () => {
  const result = layout(
    [entry(1), entry(2), entry(3), entry(4)],
    [group('g', [2, 3])],
    { pendingGroupDrop: { tabId: 1, targetGroupId: 'g', targetGroupTabIndex: 0 } },
  )

  assert.deepEqual(topLevelSummary(result.topLevelItems), [
    { groupId: 'g', kind: 'group-run', tabIds: [1, 2, 3] },
    { groupId: null, kind: 'tab', tabIds: [4] },
  ])
  assert.deepEqual(result.visualGroups[0].tabIds, [1, 2, 3])
})

test('pending group preview can move the dragged tab between existing group tabs', () => {
  const result = layout(
    [entry(1), entry(2), entry(3), entry(4)],
    [group('g', [2, 3, 4])],
    { pendingGroupDrop: { tabId: 1, targetGroupId: 'g', targetGroupTabIndex: 2 } },
  )

  assert.deepEqual(topLevelSummary(result.topLevelItems), [
    { groupId: 'g', kind: 'group-run', tabIds: [2, 3, 1, 4] },
  ])
  assert.deepEqual(result.visualGroups[0].tabIds, [2, 3, 1, 4])
})

test('last-tab source group stays as a compact placeholder while dragged outside', () => {
  const result = layout(
    [entry(1), entry(2), entry(3)],
    [group('g', [2])],
    {
      pendingGroupDrop: {
        sourceGroupId: 'g',
        sourceGroupPlaceholderSide: 'after-dragged-tab',
        tabId: 2,
        targetGroupId: null,
        targetGroupTabIndex: null,
      },
    },
  )

  assert.deepEqual(topLevelSummary(result.topLevelItems), [
    { groupId: null, kind: 'tab', tabIds: [1] },
    { groupId: null, kind: 'tab', tabIds: [2] },
    { groupId: 'g', kind: 'group-run', tabIds: [] },
    { groupId: null, kind: 'tab', tabIds: [3] },
  ])
  assert.deepEqual(result.groupedItems.map((item) => item.kind), ['tab', 'tab', 'group', 'tab'])
  assert.equal(result.topLevelItems[2]?.kind, 'group-run')
  if (result.topLevelItems[2]?.kind === 'group-run') {
    assert.equal(result.topLevelItems[2].group.collapsed, true)
  }
  assert.deepEqual(result.slots.map((slot) => [slot.kind, slot.tabIds]), [
    ['tab', [1]],
    ['tab', [2]],
    ['group', []],
    ['tab', [3]],
  ])
})

test('right-side last-tab drag keeps the compact source group before the dragged tab', () => {
  const result = layout(
    [entry(1), entry(2), entry(3)],
    [group('g', [2])],
    {
      pendingGroupDrop: {
        sourceGroupId: 'g',
        sourceGroupPlaceholderSide: 'before-dragged-tab',
        tabId: 2,
        targetGroupId: null,
        targetGroupTabIndex: null,
      },
    },
  )

  assert.deepEqual(topLevelSummary(result.topLevelItems), [
    { groupId: null, kind: 'tab', tabIds: [1] },
    { groupId: 'g', kind: 'group-run', tabIds: [] },
    { groupId: null, kind: 'tab', tabIds: [2] },
    { groupId: null, kind: 'tab', tabIds: [3] },
  ])
})

test('source placeholder is ignored when the source group is outside the layout groups', () => {
  const entries = [entry(1), entry(2), entry(3)]
  const sourceGroup = { ...group('pinned', [2]), pinned: true }
  const result = buildHorizontalLayoutSnapshot({
    entries,
    getTabId: (candidate) => candidate.tabId,
    groups: [],
    pendingGroupDrop: {
      sourceGroupId: sourceGroup.id,
      sourceGroupPlaceholderSide: 'after-dragged-tab',
      tabId: 2,
      targetGroupId: null,
    },
    sourceGroupPlaceholder: buildHorizontalDragSourceGroupPlaceholder({
      entries,
      entry: entries[1],
      getEntryTabIds: (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
      getTabId: (candidate) => candidate.tabId,
      group: sourceGroup,
    }),
  })

  assert.deepEqual(topLevelSummary(result.topLevelItems), [
    { groupId: null, kind: 'tab', tabIds: [1] },
    { groupId: null, kind: 'tab', tabIds: [2] },
    { groupId: null, kind: 'tab', tabIds: [3] },
  ])
})

test('source placeholder is ignored when the target group is outside the layout groups', () => {
  const entries = [entry(1), entry(2), entry(3)]
  const sourceGroup = group('source', [2])
  const result = buildHorizontalLayoutSnapshot({
    entries,
    getTabId: (candidate) => candidate.tabId,
    groups: [sourceGroup],
    pendingGroupDrop: {
      sourceGroupId: sourceGroup.id,
      sourceGroupPlaceholderSide: 'after-dragged-tab',
      tabId: 2,
      targetGroupId: 'pinned-target',
    },
    sourceGroupPlaceholder: buildHorizontalDragSourceGroupPlaceholder({
      entries,
      entry: entries[1],
      getEntryTabIds: (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
      getTabId: (candidate) => candidate.tabId,
      group: sourceGroup,
    }),
  })

  assert.deepEqual(topLevelSummary(result.topLevelItems), [
    { groupId: null, kind: 'tab', tabIds: [1] },
    { groupId: null, kind: 'tab', tabIds: [2] },
    { groupId: null, kind: 'tab', tabIds: [3] },
  ])
})

test('last-tab placeholder is removed when the drag previews re-entry into the source group', () => {
  const result = layout(
    [entry(1), entry(2), entry(3)],
    [group('g', [2])],
    { pendingGroupDrop: { sourceGroupId: 'g', tabId: 2, targetGroupId: 'g', targetGroupTabIndex: 0 } },
  )

  assert.deepEqual(topLevelSummary(result.topLevelItems), [
    { groupId: null, kind: 'tab', tabIds: [1] },
    { groupId: 'g', kind: 'group-run', tabIds: [2] },
    { groupId: null, kind: 'tab', tabIds: [3] },
  ])
  assert.deepEqual(result.visualGroups[0].tabIds, [2])
})

test('phantom insertion participates in render items and logical slots', () => {
  const result = layout(
    [entry(1), entry(2), entry(3)],
    [group('g', [2])],
    { hoverInsertionState: { insertionIndex: 1, slotSizePx: 96 } },
  )

  assert.deepEqual(result.groupedItemsWithPhantom.map((item) => item.kind), [
    'tab',
    'phantom',
    'group',
    'tab',
    'tab',
  ])
  assert.deepEqual(result.slots.map((slot) => [slot.kind, slot.layout.width]), [
    ['tab', 180],
    ['phantom', 96],
    ['group', 290],
    ['tab', 180],
  ])
})

test('css sizing simulation gives grouped and ungrouped tabs the same resolved width', () => {
  const result = layout(
    [entry(1), entry(2), entry(3), entry(4), entry(5)],
    [group('g', [2, 3])],
  )
  const sizing = simulateHorizontalCssSizing({
    containerWidth: 620,
    getTabId: (candidate) => candidate.tabId,
    topLevelItems: result.topLevelItems,
  })

  assert.equal(sizing.visibleTabSlotCount, 5)
  assert.equal(new Set(sizing.slots.map((slot) => slot.width)).size, 1)
  assert.deepEqual(sizing.slots.map((slot) => [slot.tabId, slot.groupId, slot.width]), [
    [1, null, 106],
    [2, 'g', 106],
    [3, 'g', 106],
    [4, null, 106],
    [5, null, 106],
  ])
})

test('css sizing simulation keeps group label compact and separate from tab width', () => {
  const short = estimateHorizontalGroupLabelWidth(group('g', [1]))
  const long = estimateHorizontalGroupLabelWidth({
    ...group('very-long-name', [1]),
    name: 'Very long project planning group name',
  })
  const result = layout(
    [entry(1), entry(2), entry(3), entry(4)],
    [{ ...group('compact', [2, 3]), name: 'Engineering' }],
  )
  const sizing = simulateHorizontalCssSizing({
    containerWidth: 540,
    getTabId: (candidate) => candidate.tabId,
    topLevelItems: result.topLevelItems,
  })

  assert.equal(short, 44)
  assert.equal(long, 104)
  assert.equal(sizing.groups[0].labelWidth, 104)
  assert.equal(new Set(sizing.slots.map((slot) => slot.width)).size, 1)
})

test('horizontal layout frame computes tab and group widths from available strip width', () => {
  const result = buildHorizontalLayoutSnapshot({
    containerWidth: 540,
    entries: [entry(1), entry(2), entry(3), entry(4)],
    getTabId: (candidate) => candidate.tabId,
    groups: [{ ...group('compact', [2, 3]), name: 'Engineering' }],
  })

  assert.equal(result.fixedWidth, 146)
  assert.equal(result.visibleTabSlotCount, 4)
  assert.equal(result.tabWidth, 98.5)
  assert.equal(result.totalWidth, 540)
  assert.deepEqual(result.slots.map((slot) => [slot.key, slot.layout.left, slot.layout.width]), [
    ['tab:1', 0, 98.5],
    ['group:compact', 102.5, 335],
    ['tab:4', 441.5, 98.5],
  ])
  assert.deepEqual(result.slots[1].groupLayout, {
    closeWidth: 30,
    labelWidth: 104,
    tabWidth: 98.5,
    visibleTabIds: [2, 3],
  })
})

test('horizontal layout frame clamps tab widths and treats phantom width as fixed chrome', () => {
  const result = buildHorizontalLayoutSnapshot({
    containerWidth: 180,
    entries: [entry(1), entry(2), entry(3), entry(4), entry(5)],
    getTabId: (candidate) => candidate.tabId,
    groups: [],
    hoverInsertionState: { insertionIndex: 2, slotSizePx: 40 },
  })

  assert.equal(result.tabWidth, 28)
  assert.equal(result.fixedWidth, 60)
  assert.equal(result.totalWidth, 200)
  assert.deepEqual(result.slots.map((slot) => [slot.key, slot.layout.left, slot.layout.width]), [
    ['tab:1', 0, 28],
    ['tab:2', 32, 28],
    ['phantom', 64, 40],
    ['tab:3', 108, 28],
    ['tab:4', 140, 28],
    ['tab:5', 172, 28],
  ])
})
