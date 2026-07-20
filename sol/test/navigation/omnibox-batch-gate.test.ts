import assert from 'node:assert/strict'
import test from 'node:test'

import { createOmniboxBatchGate } from '@renderer/features/navigation/lib/omnibox-batch-gate'

test('applies increasing batches for one input', () => {
  const gate = createOmniboxBatchGate()
  gate.noteReceived('re', 0)
  assert.equal(gate.shouldApply('re', 0), true)
  gate.noteReceived('re', 1)
  assert.equal(gate.shouldApply('re', 1), true)
  assert.equal(gate.appliedSeq, 1)
})

test('drops an older batch that finishes after a newer one', () => {
  const gate = createOmniboxBatchGate()
  gate.noteReceived('re', 0)
  gate.noteReceived('re', 1)

  assert.equal(gate.shouldApply('re', 1), true)
  assert.equal(gate.shouldApply('re', 0), false)
})

test('resets ordering when the input changes', () => {
  const gate = createOmniboxBatchGate()
  gate.noteReceived('re', 5)
  assert.equal(gate.shouldApply('re', 5), true)

  gate.noteReceived('red', 0)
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

test('drops duplicate and stale-input batches', () => {
  const gate = createOmniboxBatchGate()
  gate.noteReceived('re', 1)
  assert.equal(gate.shouldApply('re', 1), true)
  assert.equal(gate.shouldApply('re', 1), false)

  gate.noteReceived('red', 0)
  assert.equal(gate.shouldApply('re', 2), false)
})

test('legacy batches without a sequence continue to apply', () => {
  const gate = createOmniboxBatchGate()
  gate.noteReceived('re', null)
  assert.equal(gate.shouldApply('re', null), true)
  assert.equal(gate.shouldApply('re', null), true)
})
