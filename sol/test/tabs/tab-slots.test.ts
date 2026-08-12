import assert from 'node:assert/strict'
import test from 'node:test'

import {
  _resetSlotIdCounterForTests,
  cloneTabSlotsState,
  closeTabsPreservingActiveSlotIdentity,
  detachTabsPreservingSplitSlots,
  expandTabIdsToContainingSplitSlots,
  flattenLeaves,
  moveTabIdBlock,
  removeTabFromSlots,
  setActiveCell,
  splitFocusedCellPlacingFocusedTab,
  splitFocusedCellWithTab,
  splitTabWithAnchorTab,
  tabSlotsFromTabIds,
  tabToActivateAfterClosingTabSlot,
  visibleTabIds,
} from '../../src/renderer/features/tabs/lib/tab-slots.ts'

test('splitting a normal tab creates a horizontal two-leaf slot', () => {
  _resetSlotIdCounterForTests()

  const initial = tabSlotsFromTabIds([1, 2], 1)
  const focused = initial.focusedCellId
  assert.ok(focused)

  const next = splitFocusedCellWithTab(initial, 2, 'right')

  assert.equal(next.slots.length, 1)
  assert.equal(next.slots[0].root.kind, 'split')
  assert.equal(next.slots[0].root.kind === 'split' ? next.slots[0].root.axis : null, 'horizontal')
  assert.deepEqual(visibleTabIds(next.slots[0].root), [1, 2])
  assert.notEqual(next.focusedCellId, focused)
})

test('splitFocusedCellPlacingFocusedTab keeps the focused tab on the requested drop side', () => {
  _resetSlotIdCounterForTests()

  // Dropping the dragged tab on the left keeps it (tab 1) on the left and puts
  // the new blank partner (tab 2) on the right.
  const leftDrop = tabSlotsFromTabIds([1], 1)
  const afterLeftDrop = splitFocusedCellPlacingFocusedTab(leftDrop, 2, 'left')
  assert.deepEqual(visibleTabIds(afterLeftDrop.slots[0].root), [1, 2])

  // Dropping on the right keeps the dragged tab on the right; partner goes left.
  const rightDrop = tabSlotsFromTabIds([1], 1)
  const afterRightDrop = splitFocusedCellPlacingFocusedTab(rightDrop, 2, 'right')
  assert.deepEqual(visibleTabIds(afterRightDrop.slots[0].root), [2, 1])
})

test('repeated splits preserve nested vertical layouts for future up/down support', () => {
  _resetSlotIdCounterForTests()

  let state = tabSlotsFromTabIds([1, 2, 3], 1)
  state = splitFocusedCellWithTab(state, 2, 'right')
  const leftCell = flattenLeaves(state.slots[0].root).find((leaf) => leaf.tabId === 1)
  assert.ok(leftCell)
  state = setActiveCell(state, leftCell.id)
  state = splitFocusedCellWithTab(state, 3, 'down')

  const root = state.slots[0].root
  assert.equal(root.kind, 'split')
  assert.equal(root.kind === 'split' ? root.axis : null, 'horizontal')
  assert.equal(root.kind === 'split' ? root.children[0].kind : null, 'split')
  assert.deepEqual(visibleTabIds(root), [1, 3, 2])
})

test('focusing the already-active split cell preserves state identity', () => {
  _resetSlotIdCounterForTests()

  const state = tabSlotsFromTabIds([1, 2], 1)
  const focused = state.focusedCellId
  assert.ok(focused)

  assert.equal(setActiveCell(state, focused), state)
})

test('reconciling identical tab ids preserves slot state identity', () => {
  _resetSlotIdCounterForTests()

  const state = tabSlotsFromTabIds([1, 2], 1)

  assert.equal(tabSlotsFromTabIds([1, 2], 1, state), state)
})

test('reconciling identical split tab ids preserves slot state identity', () => {
  _resetSlotIdCounterForTests()

  let state = tabSlotsFromTabIds([1, 2], 1)
  state = splitFocusedCellWithTab(state, 2, 'right')

  assert.equal(tabSlotsFromTabIds([1, 2], 2, state), state)
})

test('cloning tab slots preserves serializable layout metadata without sharing references', () => {
  const state = {
    slots: [
      {
        id: 'slot-a',
        metadata: { slot: { label: 'primary' } },
        root: {
          kind: 'split' as const,
          id: 'split-a',
          axis: 'horizontal' as const,
          metadata: { split: { ratioSource: 'native' } },
          children: [
            {
              kind: 'leaf' as const,
              id: 'cell-a',
              tabId: 1,
              metadata: { leaf: { surface: 'browser' } },
            },
          ],
        },
      },
    ],
    activeSlotId: 'slot-a',
    focusedCellId: 'cell-a',
  }

  const cloned = cloneTabSlotsState(state)

  assert.deepEqual(cloned, state)
  assert.notEqual(cloned.slots[0].metadata, state.slots[0].metadata)
  assert.equal(cloned.slots[0].root.kind, 'split')
  assert.equal(state.slots[0].root.kind, 'split')
  if (cloned.slots[0].root.kind === 'split' && state.slots[0].root.kind === 'split') {
    assert.notEqual(cloned.slots[0].root.metadata, state.slots[0].root.metadata)
    assert.notEqual(cloned.slots[0].root.children[0], state.slots[0].root.children[0])
  }
})

test('removing split leaves collapses single-child parents', () => {
  _resetSlotIdCounterForTests()

  let state = tabSlotsFromTabIds([1, 2, 3], 1)
  state = splitFocusedCellWithTab(state, 2, 'right')
  state = splitFocusedCellWithTab(state, 3, 'right')

  let result = removeTabFromSlots(state, 3)
  assert.deepEqual(visibleTabIds(result.state.slots[0].root), [1, 2])

  result = removeTabFromSlots(result.state, 2)
  assert.equal(result.state.slots.length, 1)
  assert.equal(result.state.slots[0].root.kind, 'leaf')
  assert.deepEqual(visibleTabIds(result.state.slots[0].root), [1])
})

test('closing an active singleton transfers its mounted viewport identity to the successor', () => {
  _resetSlotIdCounterForTests()

  const initial = tabSlotsFromTabIds([1, 2, 3], 1)
  const activeSlotId = initial.activeSlotId
  const focusedCellId = initial.focusedCellId
  const next = closeTabsPreservingActiveSlotIdentity(initial, [1], [2, 3], 2)

  assert.equal(next.activeSlotId, activeSlotId)
  assert.equal(next.focusedCellId, focusedCellId)
  assert.deepEqual(next.slots.flatMap((slot) => visibleTabIds(slot.root)), [2, 3])
  assert.equal(
    next.slots.flatMap((slot) => flattenLeaves(slot.root)).find((leaf) => leaf.id === focusedCellId)?.tabId,
    2,
  )
})

test('closing an inactive singleton leaves the active viewport identity untouched', () => {
  _resetSlotIdCounterForTests()

  const initial = tabSlotsFromTabIds([1, 2, 3], 1)
  const next = closeTabsPreservingActiveSlotIdentity(initial, [2], [1, 3], 1)

  assert.equal(next.activeSlotId, initial.activeSlotId)
  assert.equal(next.focusedCellId, initial.focusedCellId)
  assert.deepEqual(next.slots.flatMap((slot) => visibleTabIds(slot.root)), [1, 3])
})

test('closing one active split leaf preserves the surviving split slot identity', () => {
  _resetSlotIdCounterForTests()

  let initial = tabSlotsFromTabIds([1, 2, 3], 1)
  initial = splitFocusedCellWithTab(initial, 2, 'right')
  const splitSlotId = initial.activeSlotId
  const next = closeTabsPreservingActiveSlotIdentity(initial, [2], [1, 3], 1)

  assert.equal(next.activeSlotId, splitSlotId)
  assert.deepEqual(visibleTabIds(next.slots[0].root), [1])
  assert.deepEqual(next.slots.flatMap((slot) => visibleTabIds(slot.root)), [1, 3])
})

test('activating a split successor keeps the split identity instead of transferring a singleton key', () => {
  _resetSlotIdCounterForTests()

  let initial = tabSlotsFromTabIds([1, 2, 3], 1)
  initial = splitTabWithAnchorTab(initial, 2, 3, 'right')
  const successorSlot = initial.slots.find((slot) => visibleTabIds(slot.root).includes(2))
  assert.ok(successorSlot)
  const successorTabOrder = visibleTabIds(successorSlot.root)
  const next = closeTabsPreservingActiveSlotIdentity(initial, [1], [2, 3], 2)

  assert.equal(next.activeSlotId, successorSlot.id)
  assert.deepEqual(visibleTabIds(next.slots[0].root), successorTabOrder)
})

test('splitting a split leaf against a sibling can append it to the same split slot', () => {
  _resetSlotIdCounterForTests()

  let state = tabSlotsFromTabIds([1, 2, 3], 1)
  state = splitFocusedCellWithTab(state, 2, 'right')
  state = splitFocusedCellWithTab(state, 3, 'right')

  const next = splitTabWithAnchorTab(state, 1, 3, 'right')

  assert.equal(next.slots.length, 1)
  assert.deepEqual(visibleTabIds(next.slots[0].root), [2, 3, 1])
  assert.equal(flattenLeaves(next.slots[0].root).find((leaf) => leaf.id === next.focusedCellId)?.tabId, 1)
})

test('splitting a split leaf against a sibling can prepend it to the same split slot', () => {
  _resetSlotIdCounterForTests()

  let state = tabSlotsFromTabIds([1, 2, 3], 1)
  state = splitFocusedCellWithTab(state, 2, 'right')
  state = splitFocusedCellWithTab(state, 3, 'right')

  const next = splitTabWithAnchorTab(state, 3, 1, 'left')

  assert.equal(next.slots.length, 1)
  assert.deepEqual(visibleTabIds(next.slots[0].root), [3, 1, 2])
  assert.equal(flattenLeaves(next.slots[0].root).find((leaf) => leaf.id === next.focusedCellId)?.tabId, 3)
})

test('tab id reconciliation moves focus away from surviving split cells after active tab changes', () => {
  _resetSlotIdCounterForTests()

  let state = tabSlotsFromTabIds([1, 2, 3], 1)
  state = splitFocusedCellWithTab(state, 2, 'right')

  const removed = removeTabFromSlots(state, 2)
  const next = tabSlotsFromTabIds([1, 3], 3, removed.state)
  const focusedLeaf = next.slots
    .flatMap((slot) => flattenLeaves(slot.root))
    .find((leaf) => leaf.id === next.focusedCellId)

  assert.equal(focusedLeaf?.tabId, 3)
  assert.equal(next.activeSlotId, next.slots.find((slot) => flattenLeaves(slot.root).some((leaf) => leaf.tabId === 3))?.id)
})

test('detaching tabs from mixed splits keeps collapsed group members out of the active slot', () => {
  _resetSlotIdCounterForTests()

  let state = tabSlotsFromTabIds([1, 2, 3], 1)
  state = splitFocusedCellWithTab(state, 2, 'right')

  const next = detachTabsPreservingSplitSlots(state, [1], [1, 2, 3], 2)
  const activeSlot = next.slots.find((slot) => slot.id === next.activeSlotId)

  assert.ok(activeSlot)
  assert.deepEqual(visibleTabIds(activeSlot.root), [2])
  assert.deepEqual(next.slots.flatMap((slot) => visibleTabIds(slot.root)), [1, 2, 3])
})

test('detaching a grouped split preserves the split for later group expansion', () => {
  _resetSlotIdCounterForTests()

  let state = tabSlotsFromTabIds([1, 2, 3], 1)
  state = splitFocusedCellWithTab(state, 2, 'right')

  const next = detachTabsPreservingSplitSlots(state, [1, 2], [1, 2, 3], 3)
  const groupedSlot = next.slots.find((slot) => visibleTabIds(slot.root).join(',') === '1,2')
  const activeSlot = next.slots.find((slot) => slot.id === next.activeSlotId)

  assert.ok(groupedSlot)
  assert.equal(groupedSlot.root.kind, 'split')
  assert.deepEqual(visibleTabIds(groupedSlot.root), [1, 2])
  assert.ok(activeSlot)
  assert.deepEqual(visibleTabIds(activeSlot.root), [3])
})

test('expanding group members to split slots prevents partial split group collapse', () => {
  _resetSlotIdCounterForTests()

  let state = tabSlotsFromTabIds([1, 2, 3], 1)
  state = splitFocusedCellWithTab(state, 2, 'right')

  assert.deepEqual(expandTabIdsToContainingSplitSlots(state, [1], [1, 2, 3]), [1, 2])
  assert.deepEqual(expandTabIdsToContainingSplitSlots(state, [3], [1, 2, 3]), [3])
})

test('closing an active split tab selects the next split leaf before the next global tab', () => {
  _resetSlotIdCounterForTests()

  let state = tabSlotsFromTabIds([1, 2, 3], 1)
  state = splitFocusedCellWithTab(state, 3, 'right')

  assert.deepEqual(visibleTabIds(state.slots[0].root), [1, 3])
  assert.equal(tabToActivateAfterClosingTabSlot(state, 1, [1, 2, 3]), 3)
})

test('closing the last split leaf falls back to the previous split leaf', () => {
  _resetSlotIdCounterForTests()

  let state = tabSlotsFromTabIds([1, 2, 3], 1)
  state = splitFocusedCellWithTab(state, 3, 'right')

  assert.equal(tabToActivateAfterClosingTabSlot(state, 3, [1, 2, 3]), 1)
})

test('moving a single-row tab block preserves surrounding order', () => {
  assert.deepEqual(moveTabIdBlock([1, 2, 3, 4], [2], 3), [1, 3, 4, 2])
})

test('moving a split-row tab block preserves internal split order', () => {
  assert.deepEqual(moveTabIdBlock([1, 2, 3, 4], [2, 3], 0), [2, 3, 1, 4])
})

test('moving a group tab block preserves all member order', () => {
  assert.deepEqual(moveTabIdBlock([1, 2, 3, 4, 5], [2, 4, 5], 1), [1, 2, 4, 5, 3])
})
