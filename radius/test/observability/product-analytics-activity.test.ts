import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createProductAnalyticsActivityTracker,
  PRODUCT_ANALYTICS_ACTIVE_IDLE_LIMIT_SECONDS,
  PRODUCT_ANALYTICS_ACTIVE_INTERVAL_MS,
} from '../../src/main/lib/product-analytics-activity.ts'

function createRuntime() {
  let captured = true
  let focused = true
  let idleSeconds = 0
  let now = 1_000
  let captureCount = 0
  const tracker = createProductAnalyticsActivityTracker({
    capture: async () => {
      captureCount += 1
      return captured
    },
    getSystemIdleTimeSeconds: () => idleSeconds,
    hasFocusedWindow: () => focused,
    now: () => now,
  })

  return {
    tracker,
    captureCount: () => captureCount,
    setCaptured: (value: boolean) => { captured = value },
    setFocused: (value: boolean) => { focused = value },
    setIdleSeconds: (value: number) => { idleSeconds = value },
    advance: (duration: number) => { now += duration },
  }
}

test('captures active intervals for a focused window with recent system activity', async () => {
  const runtime = createRuntime()

  assert.equal(await runtime.tracker(), true)
  assert.equal(runtime.captureCount(), 1)

  runtime.advance(PRODUCT_ANALYTICS_ACTIVE_INTERVAL_MS - 1)
  assert.equal(await runtime.tracker(), false)
  assert.equal(runtime.captureCount(), 1)

  runtime.advance(1)
  assert.equal(await runtime.tracker(), true)
  assert.equal(runtime.captureCount(), 2)
})

test('does not capture when Radius is unfocused or the system is idle', async () => {
  const runtime = createRuntime()
  runtime.setFocused(false)
  assert.equal(await runtime.tracker(), false)

  runtime.setFocused(true)
  runtime.setIdleSeconds(PRODUCT_ANALYTICS_ACTIVE_IDLE_LIMIT_SECONDS + 1)
  assert.equal(await runtime.tracker(), false)
  assert.equal(runtime.captureCount(), 0)
})

test('retries after an analytics request is not accepted', async () => {
  const runtime = createRuntime()
  runtime.setCaptured(false)
  assert.equal(await runtime.tracker(), false)

  runtime.setCaptured(true)
  assert.equal(await runtime.tracker(), true)
  assert.equal(runtime.captureCount(), 2)
})
