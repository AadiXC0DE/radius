import test from 'node:test'
import assert from 'node:assert/strict'

import { scheduleCoalesced } from '../../src/renderer/features/chat/lib/coalesced-schedule.ts'

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// These run in node, where requestAnimationFrame is undefined — exactly the
// "document not painting" condition that starved the old rAF-only scheduler.
// The timer-backed path must still fire.

test('fires the callback exactly once when requestAnimationFrame is unavailable', async () => {
  assert.equal(typeof (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame, 'undefined')
  let calls = 0
  scheduleCoalesced(() => {
    calls += 1
  })
  assert.equal(calls, 0, 'should be async, not synchronous')
  await tick(40)
  assert.equal(calls, 1)
})

test('cancel prevents the callback from running', async () => {
  let calls = 0
  const handle = scheduleCoalesced(() => {
    calls += 1
  })
  handle.cancel()
  await tick(40)
  assert.equal(calls, 0)
})

test('prefers requestAnimationFrame when present and cancels the timer fallback', async () => {
  const original = (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame
  let rafFired = false
  ;(globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = (cb: () => void) => {
    rafFired = true
    cb()
    return 1
  }
  try {
    let calls = 0
    scheduleCoalesced(() => {
      calls += 1
    })
    // rAF stub runs synchronously here; the callback should have fired once via rAF.
    assert.equal(rafFired, true)
    assert.equal(calls, 1)
    // The setTimeout fallback must not double-fire.
    await tick(40)
    assert.equal(calls, 1)
  } finally {
    if (original === undefined) {
      delete (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame
    } else {
      ;(globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = original
    }
  }
})
