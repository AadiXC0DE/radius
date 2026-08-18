import test from 'node:test'
import assert from 'node:assert/strict'

import { buildSidebarOverlayTabs } from '../../src/renderer/features/sidebar-overlay/lib/build-sidebar-overlay-tabs.ts'
import type { TabSlotLeaf, TabSlotView } from '../../src/renderer/features/tabs/lib/tab-slots.ts'

const SAMPLE_TABS = [
  { tabId: 1, title: 'GitHub', url: 'https://github.com', favicons: ['data:image/png;base64,1'] },
  { tabId: 2, title: '', url: '', favicons: [] },
  { tabId: 3, title: 'Notion', url: 'https://notion.so', favicons: ['data:image/png;base64,3'] },
]

function slotView(leaves: Array<{ id: string; tabId: number }>): TabSlotView {
  const slotLeaves: TabSlotLeaf[] = leaves.map((leaf) => ({ ...leaf, kind: 'leaf' }))
  return {
    active: false,
    leaves: slotLeaves,
    root: slotLeaves.length === 1
      ? slotLeaves[0]
      : { axis: 'horizontal', children: slotLeaves, id: `split:${leaves.map((leaf) => leaf.id).join(':')}`, kind: 'split' },
    slotId: `slot:${leaves.map((leaf) => leaf.id).join(':')}`,
    split: slotLeaves.length > 1,
  }
}

test('with no slots, every tab becomes a flat entry without leaves', () => {
  const entries = buildSidebarOverlayTabs([], SAMPLE_TABS, /* activeTabId */ 2, /* activeCellId */ null)
  assert.equal(entries.length, 3)
  assert.deepEqual(entries[0], {
    tabId: 1,
    title: 'GitHub',
    url: 'https://github.com',
    faviconDataUri: 'data:image/png;base64,1',
    active: false,
  })
  // Untitled / urlless tab gets the placeholder labels.
  assert.equal(entries[1].title, 'New Tab')
  assert.equal(entries[1].url, '')
  assert.equal(entries[1].active, true)
  assert.equal(entries[1].faviconDataUri, null)
})

test('display title overrides raw tab title for overlay chrome', () => {
  const entries = buildSidebarOverlayTabs([], [
    {
      tabId: 4,
      title: 'Chat',
      displayTitle: 'Refactor PR Review',
      displayTitleSource: 'chat',
      url: 'radius://chat/?id=chat-4',
      favicons: [],
    },
  ], 4, null)

  assert.equal(entries[0].title, 'Refactor PR Review')
})

test('a single-leaf slot becomes a non-split entry with one leaf', () => {
  const slots = [
    slotView([{ id: 'cell-A', tabId: 1 }]),
  ]
  const entries = buildSidebarOverlayTabs(slots, SAMPLE_TABS, /* activeTabId */ 1, /* activeCellId */ 'cell-A')
  assert.equal(entries.length, 1)
  assert.equal(entries[0].tabId, 1)
  assert.equal(entries[0].split, false)
  assert.equal(entries[0].active, true)
  assert.equal(entries[0].leaves?.length, 1)
  assert.equal(entries[0].leaves?.[0].cellId, 'cell-A')
})

test('a multi-leaf slot becomes a split entry whose surface comes from the first leaf', () => {
  const slots = [
    slotView([{ id: 'cell-A', tabId: 1 }, { id: 'cell-B', tabId: 3 }]),
  ]
  const entries = buildSidebarOverlayTabs(slots, SAMPLE_TABS, /* activeTabId */ 3, /* activeCellId */ null)
  assert.equal(entries.length, 1)
  const entry = entries[0]
  assert.equal(entry.split, true)
  // Surface fields come from the first leaf.
  assert.equal(entry.tabId, 1)
  assert.equal(entry.title, 'GitHub')
  // active is true because at least one leaf is the active tab.
  assert.equal(entry.active, true)
  assert.equal(entry.leaves?.length, 2)
  assert.deepEqual(entry.leaves?.map((leaf) => leaf.tabId), [1, 3])
})

test('a slot referencing a missing tab is skipped (no surface, no entry)', () => {
  const slots = [
    slotView([{ id: 'cell-A', tabId: 999 }]),
  ]
  const entries = buildSidebarOverlayTabs(slots, SAMPLE_TABS, null, null)
  assert.equal(entries.length, 0)
})

test('slots with mixed missing and present leaves drop the missing ones but keep the rest', () => {
  const slots = [
    slotView([{ id: 'gone', tabId: 999 }, { id: 'cell-A', tabId: 1 }]),
  ]
  const entries = buildSidebarOverlayTabs(slots, SAMPLE_TABS, 1, null)
  assert.equal(entries.length, 1)
  assert.equal(entries[0].leaves?.length, 1)
  assert.equal(entries[0].leaves?.[0].tabId, 1)
  // After dropping the missing leaf the slot is single-leaf (split=false).
  assert.equal(entries[0].split, false)
})
