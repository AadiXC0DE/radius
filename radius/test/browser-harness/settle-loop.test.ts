import test from 'node:test'
import assert from 'node:assert/strict'

import {
  isFatalPrepError,
  runSettleLoop,
  type PrepResult,
} from '../../src/main/features/browser-harness/page-session/settle-loop.ts'
import { browserPageHelperFactory } from '../../src/main/features/browser-harness/page-session/helper-source.ts'

// Controllable clock: wait(ms) advances virtual time, so the loop never sleeps
// for real and has zero layout dependency.
function fakeClock(start = 0) {
  let t = start
  return {
    now: () => t,
    wait: async (ms: number) => {
      t += ms
    },
  }
}

// Returns a probe that yields each scripted result in order, repeating the last.
function scriptedProbe(results: PrepResult[]) {
  let i = 0
  return () => {
    const r = results[Math.min(i, results.length - 1)]
    i += 1
    return r
  }
}

const FATAL_TABLE: Array<{ input: PrepResult | null; fatal: boolean; label: string }> = [
  { input: { ok: true }, fatal: false, label: 'ok' },
  { input: { ok: false, matchCount: 0, error: 'element not found' }, fatal: true, label: 'not found' },
  { input: { ok: false, matchCount: 3, error: 'strict mode violation: locator matched 3 elements' }, fatal: true, label: 'strict-mode' },
  { input: { ok: false, error: 'element is not visible' }, fatal: false, label: 'not visible' },
  { input: { ok: false, error: 'element is not enabled' }, fatal: false, label: 'not enabled' },
  { input: { ok: false, error: 'element is not editable' }, fatal: false, label: 'not editable' },
  { input: { ok: false, error: 'element does not receive pointer events at the click point; <div> intercepts the click' }, fatal: false, label: 'intercepted' },
  { input: { ok: false, error: 'element is not attached to the DOM' }, fatal: true, label: 'detached' },
  { input: null, fatal: true, label: 'null' },
]

test('isFatalPrepError classifies causes', () => {
  for (const { input, fatal, label } of FATAL_TABLE) {
    assert.equal(isFatalPrepError(input), fatal, label)
  }
})

test('runSettleLoop returns immediately on first-probe success', async () => {
  const clock = fakeClock()
  let calls = 0
  const result = await runSettleLoop({
    probe: () => {
      calls += 1
      return { ok: true, point: { x: 1, y: 2 } }
    },
    timeoutMs: 5_000,
    pollMs: 100,
    now: clock.now,
    wait: clock.wait,
  })
  assert.equal(result.ok, true)
  assert.equal(calls, 1)
})

test('runSettleLoop fails fast on a fatal cause even with budget', async () => {
  const clock = fakeClock()
  let calls = 0
  const result = await runSettleLoop({
    probe: () => {
      calls += 1
      return { ok: false, matchCount: 3, error: 'strict mode violation: locator matched 3 elements' }
    },
    timeoutMs: 5_000,
    pollMs: 100,
    now: clock.now,
    wait: clock.wait,
  })
  assert.equal(result.ok, false)
  assert.equal(calls, 1)
  assert.match(String(result.error), /^strict mode violation/)
})

test('runSettleLoop polls a transient cause until actionable', async () => {
  const clock = fakeClock()
  const probe = scriptedProbe([
    { ok: false, error: 'element is not visible' },
    { ok: false, error: 'element is not visible' },
    { ok: true, point: { x: 5, y: 6 } },
  ])
  const result = await runSettleLoop({ probe, timeoutMs: 5_000, pollMs: 100, now: clock.now, wait: clock.wait })
  assert.equal(result.ok, true)
})

test('runSettleLoop at budget 0 is single-shot and preserves the raw cause', async () => {
  const clock = fakeClock()
  let calls = 0
  const result = await runSettleLoop({
    probe: () => {
      calls += 1
      return { ok: false, error: 'element is not visible' }
    },
    timeoutMs: 0,
    pollMs: 100,
    now: clock.now,
    wait: clock.wait,
  })
  assert.equal(calls, 1)
  assert.equal(result.error, 'element is not visible')
})

test('runSettleLoop wraps the last cause when the deadline elapses', async () => {
  const clock = fakeClock()
  const result = await runSettleLoop({
    probe: () => ({ ok: false, error: 'element is not visible' }),
    timeoutMs: 300,
    pollMs: 100,
    now: clock.now,
    wait: clock.wait,
  })
  assert.equal(result.ok, false)
  assert.equal(result.error, 'Timed out after 300ms waiting for element to be actionable: element is not visible')
})

// Drift guard: the in-page engine inlines a copy of this logic (it ships via
// Function.prototype.toString and cannot import). Assert behavioural parity so
// the two copies cannot silently diverge.
test('inlined helper copy matches the standalone settle-loop behaviourally', async () => {
  const helper = browserPageHelperFactory() as unknown as {
    _settleInternals: { isFatalPrepError: typeof isFatalPrepError; runSettleLoop: typeof runSettleLoop }
  }
  const inlined = helper._settleInternals

  for (const { input, label } of FATAL_TABLE) {
    assert.equal(inlined.isFatalPrepError(input), isFatalPrepError(input), `isFatalPrepError parity: ${label}`)
  }

  const scenarios: Array<{ results: PrepResult[]; timeoutMs: number }> = [
    { results: [{ ok: true }], timeoutMs: 5_000 },
    { results: [{ ok: false, matchCount: 0, error: 'element not found' }], timeoutMs: 5_000 },
    { results: [{ ok: false, error: 'element is not visible' }, { ok: true }], timeoutMs: 5_000 },
    { results: [{ ok: false, error: 'element is not visible' }], timeoutMs: 0 },
    { results: [{ ok: false, error: 'element is not enabled' }], timeoutMs: 300 },
  ]
  for (const { results, timeoutMs } of scenarios) {
    const a = await runSettleLoop({ probe: scriptedProbe(results), timeoutMs, pollMs: 100, ...fakeClock() })
    const b = await inlined.runSettleLoop({ probe: scriptedProbe(results), timeoutMs, pollMs: 100, ...fakeClock() })
    assert.deepEqual(b, a, `runSettleLoop parity: ${JSON.stringify(results)} @ ${timeoutMs}`)
  }
})
