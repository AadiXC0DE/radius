import assert from 'node:assert/strict'
import test from 'node:test'

import {
  getTerminalTabDragDirection,
  getTerminalTabDragOffset,
  reorderTerminalTabsByOverlap,
  type TerminalTabRect,
} from '../../src/renderer/features/terminal/use-terminal-tab-reorder.ts'

const tabs = [
  { instanceId: 'a', ordinal: 1 },
  { instanceId: 'b', ordinal: 2 },
  { instanceId: 'c', ordinal: 3 },
]

function rect(left: number, width: number): TerminalTabRect {
  return {
    left,
    right: left + width,
    width,
  }
}

test('terminal tab reorder swaps right at 25 percent overlap', () => {
  const byId = { b: rect(100, 100) }

  assert.deepEqual(
    reorderTerminalTabsByOverlap({
      direction: 'right',
      draggedLeft: 25,
      draggedWidth: 100,
      draggingInstanceId: 'a',
      getTargetRect: (id) => byId[id] ?? null,
      tabs,
    }),
    {
      reordered: true,
      tabs: [tabs[1], tabs[0], tabs[2]],
    },
  )

  assert.equal(
    reorderTerminalTabsByOverlap({
      direction: 'right',
      draggedLeft: 24,
      draggedWidth: 100,
      draggingInstanceId: 'a',
      getTargetRect: (id) => byId[id] ?? null,
      tabs,
    }).reordered,
    false,
  )
})

test('terminal tab reorder swaps left at 25 percent overlap', () => {
  const byId = { a: rect(0, 100) }

  assert.deepEqual(
    reorderTerminalTabsByOverlap({
      direction: 'left',
      draggedLeft: 75,
      draggedWidth: 100,
      draggingInstanceId: 'b',
      getTargetRect: (id) => byId[id] ?? null,
      tabs,
    }),
    {
      reordered: true,
      tabs: [tabs[1], tabs[0], tabs[2]],
    },
  )

  assert.equal(
    reorderTerminalTabsByOverlap({
      direction: 'left',
      draggedLeft: 76,
      draggedWidth: 100,
      draggingInstanceId: 'b',
      getTargetRect: (id) => byId[id] ?? null,
      tabs,
    }).reordered,
    false,
  )
})

test('terminal tab drag direction uses a small dead zone', () => {
  assert.equal(getTerminalTabDragDirection(4), 'none')
  assert.equal(getTerminalTabDragDirection(-4), 'none')
  assert.equal(getTerminalTabDragDirection(5), 'right')
  assert.equal(getTerminalTabDragDirection(-5), 'left')
})

test('terminal tab drag offset keeps the grabbed point under the pointer', () => {
  assert.equal(
    getTerminalTabDragOffset({
      clientX: 172,
      grabOffsetX: 22,
      layoutLeft: 100,
    }),
    50,
  )
})
