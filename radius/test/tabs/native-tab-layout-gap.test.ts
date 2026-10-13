import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  evaluateNativeTabLayoutEvent,
} from '../../src/renderer/features/tabs/lib/native-tab-layout.ts'
import {
  tabSlotsFromTabIds,
  type TabSlotsState,
} from '../../src/renderer/features/tabs/lib/tab-slots.ts'

function layoutOf(tabIds: readonly number[]): TabSlotsState {
  return tabSlotsFromTabIds(tabIds, tabIds[0] ?? null)
}

test('sequential layout revisions do not report a gap', () => {
  const decision = evaluateNativeTabLayoutEvent({
    currentLayout: layoutOf([1, 2]),
    nextLayout: layoutOf([2, 1]),
    eventRevision: 6,
    acceptedRevision: 5,
  })
  assert.equal(decision.status, 'accepted')
  assert.equal(decision.gapDetected, false)
  assert.equal(decision.nextAcceptedRevision, 6)
})

test('a skipped revision reports a gap while still accepting the event', () => {
  const decision = evaluateNativeTabLayoutEvent({
    currentLayout: layoutOf([1, 2]),
    nextLayout: layoutOf([2, 1]),
    eventRevision: 8,
    acceptedRevision: 5,
  })
  assert.equal(decision.status, 'accepted')
  assert.equal(decision.gapDetected, true)
  assert.equal(decision.nextAcceptedRevision, 8)
})

test('unknown accepted revision (first event) never reports a gap', () => {
  const decision = evaluateNativeTabLayoutEvent({
    currentLayout: layoutOf([1]),
    nextLayout: layoutOf([1, 2]),
    eventRevision: 40,
    acceptedRevision: 0,
  })
  assert.equal(decision.status, 'accepted')
  assert.equal(decision.gapDetected, false)
})

test('stale events keep the accepted high-water and do not resync-loop', () => {
  const decision = evaluateNativeTabLayoutEvent({
    currentLayout: layoutOf([1, 2]),
    nextLayout: layoutOf([2, 1]),
    eventRevision: 3,
    acceptedRevision: 5,
  })
  assert.equal(decision.status, 'stale')
  assert.equal(decision.gapDetected, false)
  assert.equal(decision.nextAcceptedRevision, 5)
})

test('a revisionless event is accepted without a gap', () => {
  const decision = evaluateNativeTabLayoutEvent({
    currentLayout: layoutOf([1, 2]),
    nextLayout: layoutOf([2, 1]),
    eventRevision: undefined,
    acceptedRevision: 5,
  })
  assert.equal(decision.status, 'accepted')
  assert.equal(decision.gapDetected, false)
})

test('runtime resyncs native window handles when a layout revision gap is detected', () => {
  const runtimeSource = readFileSync(
    new URL(
      '../../src/renderer/features/tabs/runtime/renderer-native-tab-layout-reconciliation-service.ts',
      import.meta.url,
    ),
    'utf8',
  )
  assert.match(runtimeSource, /if \(decision\.gapDetected\) \{/)
  assert.match(runtimeSource, /nativeWindowLayout\.revisionGap/)
  assert.match(
    runtimeSource,
    /if \(decision\.gapDetected\) \{[\s\S]{0,600}?binding\.reconcileWindow\(\)/,
  )
})
