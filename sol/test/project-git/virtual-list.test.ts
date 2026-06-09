import test from 'node:test'
import assert from 'node:assert/strict'

import {
  computeRowOffsets,
  findRowIndexAt,
  findVisibleRange,
} from '../../src/renderer/features/project-git/components/project-git-virtual-list'

test('computeRowOffsets builds prefix sums with the total at the end', () => {
  assert.deepEqual(computeRowOffsets([]), [0])
  assert.deepEqual(computeRowOffsets([10, 20, 5]), [0, 10, 30, 35])
})

test('findRowIndexAt locates the row containing a pixel offset', () => {
  const offsets = computeRowOffsets([10, 20, 5])
  assert.equal(findRowIndexAt(offsets, -50), 0)
  assert.equal(findRowIndexAt(offsets, 0), 0)
  assert.equal(findRowIndexAt(offsets, 9.5), 0)
  assert.equal(findRowIndexAt(offsets, 10), 1)
  assert.equal(findRowIndexAt(offsets, 29), 1)
  assert.equal(findRowIndexAt(offsets, 30), 2)
  // Past the end clamps to the last row.
  assert.equal(findRowIndexAt(offsets, 10_000), 2)
})

test('findVisibleRange covers the viewport plus overscan and clamps to bounds', () => {
  const offsets = computeRowOffsets(Array.from({ length: 100 }, () => 50))

  const top = findVisibleRange(offsets, 0, 200, 0)
  assert.equal(top.startIndex, 0)
  assert.equal(top.endIndex, 4)

  const middle = findVisibleRange(offsets, 1000, 200, 100)
  assert.equal(middle.startIndex, 18)
  assert.equal(middle.endIndex, 26)

  const bottom = findVisibleRange(offsets, 4900, 200, 600)
  assert.equal(bottom.endIndex, 99)

  const empty = findVisibleRange(computeRowOffsets([]), 0, 200, 600)
  assert.equal(empty.endIndex, -1)
})

test('visible range stays small for a huge diff', () => {
  // 5,000 files at ~300px each: only the viewport window should render.
  const offsets = computeRowOffsets(Array.from({ length: 5_000 }, () => 300))
  const range = findVisibleRange(offsets, 750_000, 900, 600)
  const renderedRows = range.endIndex - range.startIndex + 1
  assert.ok(renderedRows <= 9, `expected <= 9 rendered rows, got ${renderedRows}`)
})
