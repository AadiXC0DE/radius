import assert from 'node:assert/strict'
import test from 'node:test'

import {
  evaluateNativeTabLayoutEvent,
  type NativeTabLayoutDecision,
} from '../../src/renderer/features/tabs/lib/native-tab-layout.ts'
import type { TabSlotsState } from '../../src/renderer/features/tabs/lib/tab-slots.ts'

const onePaneLayout: TabSlotsState = {
  activeSlotId: 'slot-22',
  focusedCellId: 'cell-22',
  slots: [
    {
      id: 'slot-7',
      root: {
        kind: 'split',
        id: 'split-restored',
        axis: 'horizontal',
        children: [
          { kind: 'leaf', id: 'cell-7', tabId: 1 },
          { kind: 'leaf', id: 'cell-4', tabId: 4 },
        ],
      },
    },
    {
      id: 'slot-22',
      root: { kind: 'leaf', id: 'cell-22', tabId: 2 },
    },
    {
      id: 'slot-20',
      root: { kind: 'leaf', id: 'cell-20', tabId: 3 },
    },
  ],
}

const splitLayout: TabSlotsState = {
  activeSlotId: 'slot-22',
  focusedCellId: 'cell-new',
  slots: [
    onePaneLayout.slots[0]!,
    {
      id: 'slot-22',
      root: {
        kind: 'split',
        id: 'split-new',
        axis: 'horizontal',
        children: [
          { kind: 'leaf', id: 'cell-22', tabId: 2 },
          { kind: 'leaf', id: 'cell-new', tabId: 10 },
        ],
      },
    },
    onePaneLayout.slots[2]!,
  ],
}

const staleAllLeafAfterSplit: TabSlotsState = {
  activeSlotId: 'slot-22',
  focusedCellId: 'cell-22',
  slots: [
    ...onePaneLayout.slots,
    {
      id: 'slot-10',
      root: { kind: 'leaf', id: 'cell-10', tabId: 10 },
    },
  ],
}

function replay(
  state: { layout: TabSlotsState; acceptedRevision: number },
  event: { layout: TabSlotsState; revision: number },
): { layout: TabSlotsState; acceptedRevision: number; decision: NativeTabLayoutDecision } {
  const decision = evaluateNativeTabLayoutEvent({
    currentLayout: state.layout,
    nextLayout: event.layout,
    eventRevision: event.revision,
    acceptedRevision: state.acceptedRevision,
  })
  return {
    layout: decision.status === 'accepted' && decision.wouldChangeState
      ? event.layout
      : state.layout,
    acceptedRevision: decision.nextAcceptedRevision,
    decision,
  }
}

test('native tab layout replay rejects stale all-leaf events after a split commit', () => {
  const result = replay(
    { layout: splitLayout, acceptedRevision: 28 },
    { layout: staleAllLeafAfterSplit, revision: 26 },
  )

  assert.equal(result.decision.status, 'stale')
  assert.equal(result.decision.wouldChangeState, true)
  assert.equal(result.acceptedRevision, 28)
  assert.deepEqual(result.layout, splitLayout)
})

test('native tab layout replay ignores same-revision no-op events without rerendering', () => {
  const result = replay(
    { layout: splitLayout, acceptedRevision: 28 },
    { layout: splitLayout, revision: 28 },
  )

  assert.equal(result.decision.status, 'accepted')
  assert.equal(result.decision.wouldChangeState, false)
  assert.equal(result.acceptedRevision, 28)
  assert.equal(result.layout, splitLayout)
})

test('native tab layout replay accepts newer legitimate unsplit layouts', () => {
  const result = replay(
    { layout: splitLayout, acceptedRevision: 28 },
    { layout: onePaneLayout, revision: 30 },
  )

  assert.equal(result.decision.status, 'accepted')
  assert.equal(result.decision.wouldChangeState, true)
  assert.equal(result.acceptedRevision, 30)
  assert.deepEqual(result.layout, onePaneLayout)
})
