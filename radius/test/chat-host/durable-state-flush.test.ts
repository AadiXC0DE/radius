import assert from 'node:assert/strict'
import test from 'node:test'

import { flushSessionsStorage } from '../../src/main/lib/storage/durable-state-flush'
import { DURABLE_STATE_FLUSH_CHANNEL } from '../../src/shared/storage/durable-state-flush'

test('flush channel is stable and namespaced under browser-shell', () => {
  assert.equal(DURABLE_STATE_FLUSH_CHANNEL, 'browser-shell:durable-state:flush')
})

test('flushSessionsStorage flushes each distinct session once and skips holes', () => {
  let calls = 0
  const shared = { flushStorageData: () => { calls += 1 } }
  const other = { flushStorageData: () => { calls += 1 } }
  const flushed = flushSessionsStorage([shared, null, shared, undefined, other, shared])
  assert.equal(flushed, 2)
  assert.equal(calls, 2)
})

test('flushSessionsStorage tolerates a session that throws mid-teardown', () => {
  let flushedHealthy = false
  const broken = { flushStorageData: () => { throw new Error('session destroyed') } }
  const healthy = { flushStorageData: () => { flushedHealthy = true } }
  assert.equal(flushSessionsStorage([broken, healthy]), 2)
  assert.equal(flushedHealthy, true)
})
