import assert from 'node:assert/strict'
import test from 'node:test'

import {
  syncSplitViewportRectsForLayout,
} from '../../src/renderer/features/tabs/lib/split-viewport-sync.ts'
import type { TabSlotsState } from '../../src/renderer/features/tabs/lib/tab-slots.ts'

const movedSplitLayout: TabSlotsState = {
  activeSlotId: 'slot-split',
  focusedCellId: 'cell-third',
  slots: [
    {
      id: 'slot-split',
      root: {
        kind: 'split',
        id: 'split-horizontal',
        axis: 'horizontal',
        children: [
          { kind: 'leaf', id: 'cell-first', tabId: 1 },
          { kind: 'leaf', id: 'cell-third', tabId: 3 },
          {
            kind: 'split',
            id: 'split-nested',
            axis: 'vertical',
            children: [
              { kind: 'leaf', id: 'cell-second', tabId: 2 },
              { kind: 'leaf', id: 'cell-fourth', tabId: 4 },
            ],
          },
        ],
      },
    },
    {
      id: 'slot-single',
      root: { kind: 'leaf', id: 'cell-single', tabId: 5 },
    },
  ],
}

test('split viewport sync flushes every bound contentview in committed layout order', () => {
  const calls: string[] = []
  const elements = new Map<string, Pick<ContentViewElement, 'syncViewportRect'>>(
    ['cell-first', 'cell-third', 'cell-second', 'cell-fourth', 'cell-single'].map((cellId) => [
      cellId,
      {
        syncViewportRect: () => {
          calls.push(cellId)
          return true
        },
      },
    ]),
  )

  const result = syncSplitViewportRectsForLayout(movedSplitLayout, (cellId) =>
    elements.get(cellId),
  )

  assert.deepEqual(calls, [
    'cell-first',
    'cell-third',
    'cell-second',
    'cell-fourth',
    'cell-single',
  ])
  assert.deepEqual(result.attemptedCellIds, calls)
  assert.deepEqual(result.syncedCellIds, calls)
  assert.deepEqual(result.missingCellIds, [])
  assert.deepEqual(result.failedCellIds, [])
})

test('split viewport sync keeps flushing other panes when a contentview is stale', () => {
  const calls: string[] = []
  const elements = new Map<string, Partial<Pick<ContentViewElement, 'syncViewportRect'>>>([
    [
      'cell-first',
      {
        syncViewportRect: () => {
          calls.push('cell-first')
          return true
        },
      },
    ],
    ['cell-third', {}],
    [
      'cell-second',
      {
        syncViewportRect: () => {
          calls.push('cell-second')
          return false
        },
      },
    ],
    [
      'cell-fourth',
      {
        syncViewportRect: () => {
          calls.push('cell-fourth')
          throw new Error('native view already detached')
        },
      },
    ],
    [
      'cell-single',
      {
        syncViewportRect: () => {
          calls.push('cell-single')
          return true
        },
      },
    ],
  ])

  const result = syncSplitViewportRectsForLayout(movedSplitLayout, (cellId) =>
    elements.get(cellId),
  )

  assert.deepEqual(calls, ['cell-first', 'cell-second', 'cell-fourth', 'cell-single'])
  assert.deepEqual(result.attemptedCellIds, [
    'cell-first',
    'cell-third',
    'cell-second',
    'cell-fourth',
    'cell-single',
  ])
  assert.deepEqual(result.syncedCellIds, ['cell-first', 'cell-single'])
  assert.deepEqual(result.missingCellIds, ['cell-third', 'cell-second'])
  assert.deepEqual(result.failedCellIds, ['cell-fourth'])
})
