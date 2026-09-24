import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BROWSER_HARNESS_SYNTHETIC_INPUT_EVENT,
  BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MAX_MS,
  BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MS,
  createSyntheticInputGate,
  isBrowserHarnessSyntheticInputEvent,
} from '../../src/shared/browser-harness/synthetic-input-contracts.ts'
import { BROWSER_RUN_INPUT_TIMEOUT_MS } from '../../src/main/features/browser-harness/user-runtime/constants.ts'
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
  assert.equal(isBrowserHarnessSyntheticInputEvent({ targetWebContentsId: 12, kind: 'key', phase: 'end', holdMs: 1_000 }), true)
  assert.equal(isBrowserHarnessSyntheticInputEvent({ targetWebContentsId: 12, kind: 'key', phase: 'later', holdMs: 1_000 }), false)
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
  assert.deepEqual(event, { targetWebContentsId: 42, kind: 'key', phase: 'start', holdMs: BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MAX_MS })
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

test('a slow dispatch keeps the target muted until the renderer acknowledges it, then only for the grace', () => {
  const gate = createSyntheticInputGate()
  // Start: muted up to the cap while the CDP key is in flight.
  gate.mark(5, BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MAX_MS, 0)
  assert.equal(gate.isActive(5, 3_000), true, 'a renderer that takes 3 s to ack the key is still covered (the old fixed 1 s hold was not)')
  // End: acknowledged at t=3000 → grace, not the whole cap.
  gate.settle(5, BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MS, 3_000)
  assert.equal(gate.isActive(5, 3_900), true, 'grace covers the forwarded keybinding still in flight')
  assert.equal(gate.isActive(5, 4_100), false, 'the mute ends at ack + grace, not at the cap')
  // Settle never extends: a shorter live window stays as it was.
  gate.mark(6, 500, 0)
  gate.settle(6, 1_000, 100)
  assert.equal(gate.isActive(6, 600), false)
  // Settle on an unknown target is a no-op (expired 5 and 6 were pruned by isActive); malformed grace is ignored.
  gate.settle(7, 1_000, 0)
  assert.equal(gate.size(), 0)
  gate.mark(8, 1_000, 0)
  gate.settle(8, 0, 500)
  assert.equal(gate.isActive(8, 900), true)
})

test('announcer sends an end-phase event with the grace hold', () => {
  const sent: unknown[] = []
  const event = announceSyntheticKeyInput(
    { id: 9, isDestroyed: () => false },
    { phase: 'end', targets: () => [{ isDestroyed: () => false, send: (_channel: string, payload: unknown) => { sent.push(payload) } }] },
  )
  assert.deepEqual(event, { targetWebContentsId: 9, kind: 'key', phase: 'end', holdMs: BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MS })
  assert.deepEqual(sent, [event])
})

test('an older dispatch that finishes late cannot shorten a newer dispatch\'s mute', () => {
  const gate = createSyntheticInputGate()
  // Dispatch A starts at t=0 and hangs past its own timeout; the agent fires
  // dispatch B on the same tab at t=2000 (its own 10 s cap).
  gate.mark(5, BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MAX_MS, 0)
  gate.mark(5, BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MAX_MS, 2_000)
  // A finally acknowledges at t=2500: B is still in flight, so nothing shortens.
  gate.settle(5, BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MS, 2_500)
  assert.equal(gate.isActive(5, 5_000), true, 'B (in flight) keeps the tab muted well past A\'s end + grace')
  // B acknowledges at t=6000: the last in-flight dispatch settles to the grace.
  gate.settle(5, BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MS, 6_000)
  assert.equal(gate.isActive(5, 6_900), true)
  assert.equal(gate.isActive(5, 7_100), false)
  // A stray extra settle (no dispatch in flight) does not reopen or extend anything.
  gate.mark(6, 1_000, 0)
  gate.settle(6, 5_000, 100)
  gate.settle(6, 5_000, 200)
  assert.equal(gate.isActive(6, 950), true, 'the original window is untouched')
  assert.equal(gate.isActive(6, 1_050), false, 'settle never extends past the original window')
})

test('the in-flight cap outlasts the user-runtime input timeout, so a slow-but-successful key is still muted when it lands', () => {
  assert.ok(BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MAX_MS > BROWSER_RUN_INPUT_TIMEOUT_MS + BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MS,
    `cap ${BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MAX_MS} must exceed input timeout ${BROWSER_RUN_INPUT_TIMEOUT_MS} + grace ${BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MS}`)
})
