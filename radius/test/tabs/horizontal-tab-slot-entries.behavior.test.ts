import assert from 'node:assert/strict'
import test from 'node:test'

import type { BrowserTab } from '../../src/renderer/features/tabs/hooks/use-contentview-runtime'
import { buildHorizontalTabSlotEntries } from '../../src/renderer/features/tabs/lib/horizontal-tab-slot-entries'
import type { TabSlotView } from '../../src/renderer/features/tabs/lib/tab-slots'

// The horizontal tab strip rebuilds its slot entries on every tab switch. An
// entry whose slot, tab object and leaves did not change must come back as the
// same object, so memoized tab items skip re-rendering.

function tab(tabId: number): BrowserTab {
  return { tabId, url: `https://${tabId}.test/`, title: `Tab ${tabId}` } as unknown as BrowserTab
}

function slot(slotId: string, tabIds: number[], active = false): TabSlotView {
  const leaves = tabIds.map((tabId) => ({ id: `leaf-${tabId}`, tabId }))
  return { slotId, root: leaves[0], leaves, active, split: leaves.length > 1 } as unknown as TabSlotView
}

test('without slots each tab becomes one single entry in tab order', () => {
  const tabs = [tab(1), tab(2)]
  const entries = buildHorizontalTabSlotEntries(tabs, [])
  assert.deepEqual(entries.map((entry) => [entry.kind, entry.slotId, entry.tab.tabId]), [
    ['single', '1', 1],
    ['single', '2', 2],
  ])
})

test('split slots become split entries headed by their first leaf; slots without a live tab are dropped', () => {
  const tabs = [tab(1), tab(2), tab(3)]
  const entries = buildHorizontalTabSlotEntries(tabs, [slot('a', [1, 2]), slot('b', [3]), slot('gone', [99])])
  assert.deepEqual(entries.map((entry) => [entry.kind, entry.slotId, entry.tab.tabId, entry.leaves.length]), [
    ['split', 'a', 1, 2],
    ['single', 'b', 3, 1],
  ])
})

test('a switch-only rebuild returns the previous entry objects for unchanged slots', () => {
  const tabs = [tab(1), tab(2), tab(3)]
  const before = buildHorizontalTabSlotEntries(tabs, [slot('a', [1, 2], true), slot('b', [3])])
  // Activation flips `active` and rebuilds the slot views, but leaves and tab
  // objects are equal.
  const after = buildHorizontalTabSlotEntries(tabs, [slot('a', [1, 2]), slot('b', [3], true)], before)
  assert.equal(after[0], before[0])
  assert.equal(after[1], before[1])
})

test('entries are rebuilt when their tab object, leaves or kind change', () => {
  const tabs = [tab(1), tab(2), tab(3)]
  const before = buildHorizontalTabSlotEntries(tabs, [slot('a', [1]), slot('b', [3])])

  const retitled = [tabs[0], tabs[1], { ...tabs[2], title: 'Renamed' } as BrowserTab]
  const afterTitle = buildHorizontalTabSlotEntries(retitled, [slot('a', [1]), slot('b', [3])], before)
  assert.equal(afterTitle[0], before[0], 'untouched slot keeps its entry')
  assert.notEqual(afterTitle[1], before[1], 'a new tab object rebuilds the entry')
  assert.equal(afterTitle[1].tab.title, 'Renamed')

  const afterSplit = buildHorizontalTabSlotEntries(tabs, [slot('a', [1, 2]), slot('b', [3])], before)
  assert.notEqual(afterSplit[0], before[0], 'new leaves rebuild the entry')
  assert.equal(afterSplit[0].kind, 'split')
  assert.equal(afterSplit[1], before[1])
})
