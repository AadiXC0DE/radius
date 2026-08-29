import assert from 'node:assert/strict'
import test from 'node:test'

import {
  resolvePinnedTabCloseShortcutTarget,
  type PinnedTabCloseShortcutTab,
} from '../../src/renderer/features/tabs/lib/pinned-tab-close-shortcut.ts'
import {
  _resetSlotIdCounterForTests,
  splitFocusedCellWithTab,
  tabSlotsFromTabIds,
} from '../../src/renderer/features/tabs/lib/tab-slots.ts'

function tab(tabId: number, pinned = false): PinnedTabCloseShortcutTab {
  return { tabId, pinned }
}

test('unpinned active tabs fall through to normal close behavior', () => {
  const tabs = [tab(1), tab(2, true)]
  const slots = tabSlotsFromTabIds([1, 2], 1)

  assert.equal(resolvePinnedTabCloseShortcutTarget(tabs[0], tabs, slots), undefined)
})

test('command close on a pinned tab selects the next tab without closing it', () => {
  const tabs = [tab(1, true), tab(2), tab(3)]
  const slots = tabSlotsFromTabIds([1, 2, 3], 1)

  assert.equal(resolvePinnedTabCloseShortcutTarget(tabs[0], tabs, slots), 2)
})

test('command close on a pinned split tab closes the focused split leaf normally', () => {
  _resetSlotIdCounterForTests()

  const tabs = [tab(1, true), tab(2), tab(3, true)]
  let slots = tabSlotsFromTabIds([1, 2, 3], 1)
  slots = splitFocusedCellWithTab(slots, 3, 'right')

  assert.equal(resolvePinnedTabCloseShortcutTarget(tabs[0], tabs, slots), undefined)
})

test('command close on the only pinned tab leaves it selected', () => {
  const tabs = [tab(1, true)]
  const slots = tabSlotsFromTabIds([1], 1)

  assert.equal(resolvePinnedTabCloseShortcutTarget(tabs[0], tabs, slots), null)
})
