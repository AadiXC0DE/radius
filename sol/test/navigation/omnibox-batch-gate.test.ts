// Deterministic tests for the omnibox out-of-order batch gate — the renderer
// half of the inline-autocomplete flicker fix. These exercise the real gate
// used by address-bar.tsx, including the async completion race.

import assert from 'node:assert/strict'
import test from 'node:test'

import { createOmniboxBatchGate } from '@renderer/features/navigation/lib/omnibox-batch-gate'

test('applies in-order batches for the same input', () => {
  const gate = createOmniboxBatchGate()
  gate.noteReceived('re', 0)
  assert.equal(gate.shouldApply('re', 0), true)
  gate.noteReceived('re', 1)
  assert.equal(gate.shouldApply('re', 1), true)
  assert.equal(gate.appliedSeq, 1)
})

test('drops an older batch that resolves after a newer one', () => {
  const gate = createOmniboxBatchGate()
  gate.noteReceived('re', 0)
  gate.noteReceived('re', 1)

  assert.equal(gate.shouldApply('re', 1), true)
  assert.equal(gate.shouldApply('re', 0), false)
  assert.equal(gate.appliedSeq, 1)
})

test('resets the high-water mark when the input changes', () => {
  const gate = createOmniboxBatchGate()
  gate.noteReceived('re', 5)
  assert.equal(gate.shouldApply('re', 5), true)

  gate.noteReceived('red', 0)
  assert.equal(gate.trackedInput, 'red')
  assert.equal(gate.shouldApply('red', 0), true)
  assert.equal(gate.appliedSeq, 0)
})

test('reset permits a new session to restart its sequence for the same input', () => {
  const gate = createOmniboxBatchGate()
  gate.noteReceived('re', 5)
  assert.equal(gate.shouldApply('re', 5), true)

  gate.reset()
  gate.noteReceived('re', 0)
  assert.equal(gate.shouldApply('re', 0), true)
})

test('drops a duplicate seq for the same input', () => {
  const gate = createOmniboxBatchGate()
  gate.noteReceived('re', 1)
  assert.equal(gate.shouldApply('re', 1), true)
  assert.equal(gate.shouldApply('re', 1), false)
})

test('drops a late batch whose input no longer matches the tracked input', () => {
  const gate = createOmniboxBatchGate()
  gate.noteReceived('re', 0)
  gate.noteReceived('red', 0)
  assert.equal(gate.shouldApply('re', 0), false)
})

test('always applies when seq is null for a legacy binary', () => {
  const gate = createOmniboxBatchGate()
  gate.noteReceived('re', null)
  assert.equal(gate.shouldApply('re', null), true)
  assert.equal(gate.shouldApply('re', null), true)
})

test('interleaved three-batch race keeps only the newest applied', () => {
  const gate = createOmniboxBatchGate()
  gate.noteReceived('re', 0)
  gate.noteReceived('re', 1)
  gate.noteReceived('re', 2)

  assert.equal(gate.shouldApply('re', 2), true)
  assert.equal(gate.shouldApply('re', 0), false)
  assert.equal(gate.shouldApply('re', 1), false)
  assert.equal(gate.appliedSeq, 2)
})
