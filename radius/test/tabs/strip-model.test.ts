import assert from 'node:assert/strict'
import test from 'node:test'

import type { TabGroup } from '../../src/renderer/features/tabs/groups/tab-groups.ts'
import { buildCanonicalStripModel } from '../../src/renderer/features/tabs/lib/strip-model.ts'

type Entry = {
  leaves: readonly number[]
  slotId: string
  tabId: number
}

function entry(tabId: number, leaves: readonly number[] = [tabId]): Entry {
  return {
    leaves,
    slotId: `slot-${tabId}`,
    tabId,
  }
}

function group(id: string, tabIds: readonly number[]): TabGroup {
  return {
    collapsed: false,
    createdAt: 1,
    id,
    name: id,
    tabIds: [...tabIds],
  }
}

function build(entries: readonly Entry[], groups: readonly TabGroup[]) {
  return buildCanonicalStripModel({
    entries,
    getEntryId: (candidate) => candidate.slotId,
    getEntryTabIds: (candidate) => candidate.leaves,
    getPrimaryTabId: (candidate) => candidate.tabId,
    groups,
  })
}

test('canonical strip keeps split entries atomic while flattening all leaves', () => {
  const model = build(
    [
      entry(1),
      entry(2, [2, 20]),
      entry(3),
    ],
    [group('g', [20])],
  )

  assert.deepEqual(model.items.map((item) => item.kind), ['entry', 'group', 'entry'])
  assert.deepEqual(model.items[1]?.tabIds, [2, 20])
  assert.deepEqual(model.tabIds, [1, 2, 20, 3])
})

test('canonical strip orders grouped entries by group tab order', () => {
  const model = build(
    [
      entry(1),
      entry(2, [2, 20]),
      entry(3),
      entry(4),
    ],
    [group('g', [4, 2])],
  )

  const groupItem = model.items.find((item) => item.kind === 'group')
  assert.ok(groupItem)
  assert.deepEqual(groupItem.entries.map((candidate) => candidate.primaryTabId), [4, 2])
  assert.deepEqual(groupItem.tabIds, [4, 2, 20])
})

test('canonical strip emits one group item at the first grouped entry position', () => {
  const model = build(
    [
      entry(1),
      entry(2),
      entry(3),
      entry(4),
    ],
    [group('g', [4, 2])],
  )

  assert.deepEqual(
    model.items.map((item) => item.kind === 'group' ? `group:${item.group.id}` : `entry:${item.entry.primaryTabId}`),
    ['entry:1', 'group:g', 'entry:3'],
  )
})
