import assert from 'node:assert/strict'
import test from 'node:test'

import {
  findActiveTabSlotLeaf,
  getTabSlotVisibleActiveState,
  isTabGroupVisiblyActive,
  isTabSlotEntryActive,
  isTabSlotEntryVisiblyActive,
  isTabSlotLeafActive,
} from '../../src/renderer/features/tabs/lib/tab-slot-active-state.ts'

const splitLeaves = [
  { id: 'pinned-left', tabId: 1 },
  { id: 'pinned-right', tabId: 2 },
] as const

test('active tab id is authoritative when active cell id is stale', () => {
  assert.equal(
    isTabSlotEntryActive(splitLeaves, { activeCellId: 'pinned-left', activeTabId: 3 }),
    false,
  )
  assert.equal(
    isTabSlotLeafActive(splitLeaves[0], { activeCellId: 'pinned-left', activeTabId: 3 }),
    false,
  )
})

test('active cell id is used as a fallback before an active tab is known', () => {
  assert.equal(
    isTabSlotEntryActive(splitLeaves, { activeCellId: 'pinned-left', activeTabId: null }),
    true,
  )
  assert.equal(
    findActiveTabSlotLeaf(splitLeaves, { activeCellId: 'pinned-right', activeTabId: null }),
    splitLeaves[1],
  )
})

test('active leaf resolves from active tab id even when another cell is focused', () => {
  assert.equal(
    findActiveTabSlotLeaf(splitLeaves, { activeCellId: 'pinned-left', activeTabId: 2 }),
    splitLeaves[1],
  )
})

test('visible active state suppresses the dragged tab while drag preview rows are mounted', () => {
  const state = {
    activeCellId: 'pinned-left',
    activeTabId: 1,
    draggingTabId: 1,
    isTabDragInProgress: true,
  }

  assert.equal(isTabSlotEntryActive(splitLeaves, state), true)
  assert.equal(isTabSlotEntryVisiblyActive(splitLeaves, state), false)
  assert.deepEqual(getTabSlotVisibleActiveState(splitLeaves, state), {
    activeCellId: null,
    activeTabId: null,
  })
})

test('visible group active state suppresses the active dragged tab', () => {
  assert.equal(
    isTabGroupVisiblyActive([1, 2], {
      activeCellId: null,
      activeTabId: 1,
      draggingTabId: 1,
      isTabDragInProgress: true,
    }),
    false,
  )
  assert.equal(
    isTabGroupVisiblyActive([1, 2], {
      activeCellId: null,
      activeTabId: 2,
      draggingTabId: 1,
      isTabDragInProgress: true,
    }),
    true,
  )
})
