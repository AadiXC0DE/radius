import assert from 'node:assert/strict'
import test from 'node:test'

import {
  resolveSplitResize,
  resolveSplitResizeFocusedSide,
} from '../../src/renderer/features/shell/lib/browser-split-resize'

test('split resize visual center tracks the outlined adjacent pane', () => {
  const beforeNode = { kind: 'leaf', id: 'before', tabId: 1 } as const
  const afterNode = { kind: 'leaf', id: 'after', tabId: 2 } as const

  assert.equal(
    resolveSplitResizeFocusedSide({
      axis: 'horizontal',
      beforeNode,
      afterNode,
      focusedCellId: 'before',
    }),
    'before',
  )
  assert.equal(
    resolveSplitResizeFocusedSide({
      axis: 'horizontal',
      beforeNode,
      afterNode,
      focusedCellId: 'after',
    }),
    'after',
  )
  assert.equal(
    resolveSplitResizeFocusedSide({
      axis: 'horizontal',
      beforeNode,
      afterNode,
      focusedCellId: null,
    }),
    'none',
  )
})

test('split resize ignores a focused pane that does not touch the divider', () => {
  const beforeNode = {
    kind: 'split',
    id: 'nested-before',
    axis: 'horizontal',
    children: [
      { kind: 'leaf', id: 'far-before', tabId: 1 },
      { kind: 'leaf', id: 'adjacent-before', tabId: 2 },
    ],
  } as const
  const afterNode = { kind: 'leaf', id: 'after', tabId: 3 } as const

  assert.equal(
    resolveSplitResizeFocusedSide({
      axis: 'horizontal',
      beforeNode,
      afterNode,
      focusedCellId: 'far-before',
    }),
    'none',
  )
  assert.equal(
    resolveSplitResizeFocusedSide({
      axis: 'horizontal',
      beforeNode,
      afterNode,
      focusedCellId: 'adjacent-before',
    }),
    'before',
  )
})

test('split resize converts pixels through arbitrary flex-weight totals', () => {
  const result = resolveSplitResize({
    startSizes: [1, 1],
    beforeIndex: 0,
    deltaPx: 190,
    flexSpacePx: 1028,
    minPaneFraction: 0.12,
  })

  assert.ok(result)
  assert.equal(result.appliedDeltaPx, 190)
  assert.ok(Math.abs(result.sizes[0] - 1.3696498054474708) < 1e-12)
  assert.ok(Math.abs(result.sizes[1] - 0.6303501945525292) < 1e-12)
})

test('split resize clamps the actual pane and guide at the minimum pane fraction', () => {
  const result = resolveSplitResize({
    startSizes: [1.46, 0.54],
    beforeIndex: 0,
    deltaPx: 190,
    flexSpacePx: 1028,
    minPaneFraction: 0.12,
  })

  assert.ok(result)
  assert.equal(result.sizes[0], 1.76)
  assert.equal(result.sizes[1], 0.24)
  assert.ok(Math.abs(result.appliedDeltaPx - 154.2) < 1e-9)
})

test('split resize preserves weights outside the adjacent pair', () => {
  const result = resolveSplitResize({
    startSizes: [1, 2, 3],
    beforeIndex: 1,
    deltaPx: -40,
    flexSpacePx: 600,
    minPaneFraction: 0.12,
  })

  assert.ok(result)
  assert.deepEqual(result.sizes, [1, 1.6, 3.4])
  assert.ok(Math.abs(result.appliedDeltaPx + 40) < 1e-9)
})
