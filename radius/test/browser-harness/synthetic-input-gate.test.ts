import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BROWSER_HARNESS_SYNTHETIC_INPUT_EVENT,
  BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MS,
  createSyntheticInputGate,
  isBrowserHarnessSyntheticInputEvent,
} from '../../src/shared/browser-harness/synthetic-input-contracts.ts'
import { announceSyntheticKeyInput } from '../../src/main/features/browser-harness/page-session/synthetic-input-announcer.ts'

test('gate mutes only the announced target and only inside its hold window', () => {
  const gate = createSyntheticInputGate()
  gate.mark(7, 1_000, 10_000)
  assert.equal(gate.isActive(7, 10_001), true)
  assert.equal(gate.isActive(8, 10_001), false, 'other tabs are untouched: the agent may drive any tab')
  assert.equal(gate.isActive(7, 11_000), false, 'hold ends at now + holdMs')
  assert.equal(gate.size(), 0, 'expired entries are dropped on read')
})

test('gate extends but never shortens a live hold across a key burst', () => {
  const gate = createSyntheticInputGate()
  gate.mark(3, 1_000, 0)
  gate.mark(3, 100, 500)
  assert.equal(gate.isActive(3, 900), true, 'a shorter later mark does not cut the earlier window')
  gate.mark(3, 1_000, 900)
  assert.equal(gate.isActive(3, 1_800), true, 'a later mark extends the window')
  gate.clear(3)
  assert.equal(gate.isActive(3, 950), false)
})

test('gate ignores malformed ids and holds', () => {
  const gate = createSyntheticInputGate()
  gate.mark(0, 1_000, 0)
  gate.mark(-1, 1_000, 0)
  gate.mark(2.5, 1_000, 0)
  gate.mark(4, 0, 0)
  gate.mark(4, Number.NaN, 0)
  assert.equal(gate.size(), 0)
})

test('event validator accepts the announcer payload and rejects junk', () => {
  assert.equal(isBrowserHarnessSyntheticInputEvent({ targetWebContentsId: 12, kind: 'key', holdMs: 1_000 }), true)
  assert.equal(isBrowserHarnessSyntheticInputEvent({ targetWebContentsId: '12', kind: 'key', holdMs: 1_000 }), false)
  assert.equal(isBrowserHarnessSyntheticInputEvent({ targetWebContentsId: 12, kind: 'mouse', holdMs: 1_000 }), false)
  assert.equal(isBrowserHarnessSyntheticInputEvent({ targetWebContentsId: 12, kind: 'key', holdMs: 0 }), false)
  assert.equal(isBrowserHarnessSyntheticInputEvent(null), false)
})

test('announcer broadcasts the exact dispatch target to every live host window', () => {
  const sent: Array<{ channel: string; payload: unknown }> = []
  const host = (destroyed: boolean) => ({
    isDestroyed: () => destroyed,
    send: (channel: string, payload: unknown) => { sent.push({ channel, payload }) },
  })
  const targets = [host(false), host(true), host(false)]
  const event = announceSyntheticKeyInput(
    { id: 42, isDestroyed: () => false },
    { targets: () => targets },
  )
  assert.deepEqual(event, { targetWebContentsId: 42, kind: 'key', holdMs: BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MS })
  assert.equal(sent.length, 2, 'destroyed hosts are skipped')
  for (const entry of sent) {
    assert.equal(entry.channel, BROWSER_HARNESS_SYNTHETIC_INPUT_EVENT)
    assert.deepEqual(entry.payload, event)
  }
})

test('announcer is a no-op for a destroyed target', () => {
  let sends = 0
  const event = announceSyntheticKeyInput(
    { id: 9, isDestroyed: () => true },
    { targets: () => [{ isDestroyed: () => false, send: () => { sends += 1 } }] },
  )
  assert.equal(event, null)
  assert.equal(sends, 0)
})

test('announcer survives a host whose send throws mid-teardown', () => {
  const event = announceSyntheticKeyInput(
    { id: 9, isDestroyed: () => false },
    { targets: () => [{ isDestroyed: () => false, send: () => { throw new Error('Render frame was disposed') } }] },
  )
  assert.ok(event)
})
