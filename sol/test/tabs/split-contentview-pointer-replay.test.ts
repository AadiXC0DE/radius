import assert from 'node:assert/strict'
import test from 'node:test'

import {
  resolveSplitContentViewPointerReplay,
  SPLIT_CONTENTVIEW_DRAG_REPLAY_STEPS,
  splitClickThroughModifiers,
} from '../../src/renderer/features/shell/lib/split-contentview-pointer-replay.ts'

const pending = {
  altKey: false,
  button: 0,
  cellId: 'cell-a',
  clientX: 200,
  clientY: 120,
  contentViewLeft: 40,
  contentViewTop: 70,
  ctrlKey: false,
  metaKey: true,
  pointerId: 9,
  shiftKey: true,
}

test('split contentview replay keeps inactive-pane clicks as click-through requests', () => {
  const decision = resolveSplitContentViewPointerReplay(
    pending,
    {
      button: 0,
      cellId: 'cell-a',
      clientX: 203,
      clientY: 123,
      pointerId: 9,
    },
    42,
    'test-run',
  )

  assert.equal(decision.shouldReplay, true)
  assert.equal(decision.kind, 'click')
  assert.equal(decision.movementX, 3)
  assert.equal(decision.movementY, 3)
  assert.deepEqual(decision.request, {
    button: 'left',
    clickCount: 1,
    guestX: 160,
    guestY: 50,
    hostX: 200,
    hostY: 120,
    modifiers: ['shift', 'meta'],
    runId: 'test-run',
    targetWebContentsId: 42,
  })
})

test('split contentview replay turns inactive-pane left drags into drag-through requests', () => {
  const decision = resolveSplitContentViewPointerReplay(
    pending,
    {
      button: 0,
      cellId: 'cell-a',
      clientX: 260,
      clientY: 125,
      pointerId: 9,
    },
    42,
    'test-run',
  )

  assert.equal(decision.shouldReplay, true)
  assert.equal(decision.kind, 'drag')
  assert.deepEqual(decision.request, {
    button: 'left',
    clickCount: 1,
    dragEndGuestX: 220,
    dragEndGuestY: 55,
    dragEndHostX: 260,
    dragEndHostY: 125,
    dragSteps: SPLIT_CONTENTVIEW_DRAG_REPLAY_STEPS,
    guestX: 160,
    guestY: 50,
    hostX: 200,
    hostY: 120,
    modifiers: ['shift', 'meta'],
    runId: 'test-run',
    targetWebContentsId: 42,
  })
})

test('split contentview replay ignores stale releases and non-left drags', () => {
  assert.equal(
    resolveSplitContentViewPointerReplay(
      pending,
      { button: 0, cellId: 'other-cell', clientX: 260, clientY: 125, pointerId: 9 },
      42,
    ).shouldReplay,
    false,
  )

  assert.equal(
    resolveSplitContentViewPointerReplay(
      { ...pending, button: 2 },
      { button: 2, cellId: 'cell-a', clientX: 260, clientY: 125, pointerId: 9 },
      42,
    ).shouldReplay,
    false,
  )
})

test('split contentview modifiers preserve browser shortcut modifiers only', () => {
  assert.deepEqual(
    splitClickThroughModifiers({
      altKey: true,
      ctrlKey: true,
      metaKey: false,
      shiftKey: true,
    }),
    ['shift', 'control', 'alt'],
  )
})
