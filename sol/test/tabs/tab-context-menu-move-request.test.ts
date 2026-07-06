import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildTabContextMenuShowRequest,
} from '../../src/renderer/features/tabs/lib/tab-context-menu-request.ts'
import type { TabFinderTargetState } from '../../src/renderer/features/tabs/lib/tab-finder-target.ts'
import type { TabSlotView } from '../../src/renderer/features/tabs/lib/tab-slots.ts'

const emptyFinderTargetState: TabFinderTargetState = {
  conversationHistoryByScopeId: {},
  conversationsByScopeId: {},
  projectsById: {},
  tabExtrasById: {},
}

function tab(tabId: number, url = `https://example.com/${tabId}`): { tabId: number; url: string } {
  return { tabId, url }
}

function splitSlot(tabIds: readonly number[]): TabSlotView {
  return {
    active: true,
    leaves: tabIds.map((tabId) => ({ kind: 'leaf', id: `cell-${tabId}`, tabId })),
    root: {
      kind: 'split',
      id: 'split-test',
      axis: 'horizontal',
      children: tabIds.map((tabId) => ({ kind: 'leaf', id: `cell-${tabId}`, tabId })),
    },
    slotId: 'slot-test',
    split: tabIds.length > 1,
  }
}

test('tab context menu derives normal move flags from tab-strip order', () => {
  const tabs = [tab(1), tab(2), tab(3)]
  const first = buildTabContextMenuShowRequest({
    finderTargetState: emptyFinderTargetState,
    group: null,
    screenX: 10,
    screenY: 20,
    tab: tabs[0],
    tabId: 1,
    tabs,
  })
  const middle = buildTabContextMenuShowRequest({
    finderTargetState: emptyFinderTargetState,
    group: null,
    screenX: 10,
    screenY: 20,
    tab: tabs[1],
    tabId: 2,
    tabs,
  })
  const last = buildTabContextMenuShowRequest({
    finderTargetState: emptyFinderTargetState,
    group: null,
    screenX: 10,
    screenY: 20,
    tab: tabs[2],
    tabId: 3,
    tabs,
  })

  assert.equal(first.canMoveTabLeft, false)
  assert.equal(first.canMoveTabRight, true)
  assert.equal(first.canSeparateTabFromSplit, false)
  assert.equal(middle.canMoveTabLeft, true)
  assert.equal(middle.canMoveTabRight, true)
  assert.equal(last.canMoveTabLeft, true)
  assert.equal(last.canMoveTabRight, false)
})

test('tab context menu derives split move flags from visible split leaf order', () => {
  const tabs = [tab(1), tab(2), tab(3), tab(4)]
  const tabSlots = [splitSlot([2, 4, 1])]
  const firstSplitLeaf = buildTabContextMenuShowRequest({
    finderTargetState: emptyFinderTargetState,
    group: null,
    screenX: 10,
    screenY: 20,
    tab: tabs[1],
    tabId: 2,
    tabs,
    tabSlots,
  })
  const middleSplitLeaf = buildTabContextMenuShowRequest({
    finderTargetState: emptyFinderTargetState,
    group: null,
    screenX: 10,
    screenY: 20,
    tab: tabs[3],
    tabId: 4,
    tabs,
    tabSlots,
  })
  const lastSplitLeaf = buildTabContextMenuShowRequest({
    finderTargetState: emptyFinderTargetState,
    group: null,
    screenX: 10,
    screenY: 20,
    tab: tabs[0],
    tabId: 1,
    tabs,
    tabSlots,
  })

  assert.equal(firstSplitLeaf.canMoveTabLeft, false)
  assert.equal(firstSplitLeaf.canMoveTabRight, true)
  assert.equal(firstSplitLeaf.canSeparateTabFromSplit, true)
  assert.equal(middleSplitLeaf.canMoveTabLeft, true)
  assert.equal(middleSplitLeaf.canMoveTabRight, true)
  assert.equal(middleSplitLeaf.canSeparateTabFromSplit, true)
  assert.equal(lastSplitLeaf.canMoveTabLeft, true)
  assert.equal(lastSplitLeaf.canMoveTabRight, false)
  assert.equal(lastSplitLeaf.canSeparateTabFromSplit, true)
})
