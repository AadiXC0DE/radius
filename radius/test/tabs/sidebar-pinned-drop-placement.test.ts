import test from 'node:test'
import assert from 'node:assert/strict'
import { pinnedDropLeafIndex } from '../../src/renderer/features/tabs/lib/sidebar-pinned-drop-placement'
import type { TabSlotsState } from '../../src/renderer/features/tabs/lib/tab-slots'

const layout: TabSlotsState = {
  slots: [{ id: 'pair', root: { kind: 'split', id: 'split', axis: 'horizontal', children: [
    { kind: 'leaf', id: 'one', tabId: 1 }, { kind: 'leaf', id: 'two', tabId: 2 },
  ] } }], activeSlotId: 'pair', focusedCellId: 'two',
}
test('pinned cuts count complete split tiles and omit the moving collection', () => {
  assert.deepEqual([0, 1, 2, 3].map(i => pinnedDropLeafIndex([1, 2, 3, 4], layout, new Set(), i)), [0, 2, 3, 4])
  assert.deepEqual([0, 1, 2].map(i => pinnedDropLeafIndex([1, 2, 3, 4], layout, new Set([1, 2]), i)), [0, 1, 2])
  assert.equal(pinnedDropLeafIndex([], layout, new Set(), 0), 0)
  assert.equal(pinnedDropLeafIndex([1, 2, 3], layout, new Set([3]), 1), 2)
})
test('invalid or stale pinned cuts fail before a mutation', () => {
  for (const i of [-1, 1.5, NaN, Infinity, 4]) {
    assert.throws(() => pinnedDropLeafIndex([1, 2, 3], layout, new Set(), i))
  }
  assert.throws(() => pinnedDropLeafIndex([1, 3, 2], layout, new Set(), 1), /coherent/)
})
