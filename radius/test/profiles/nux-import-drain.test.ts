import assert from 'node:assert/strict'
import test from 'node:test'
import { createNuxImportDrain } from '../../src/main/features/nux/nux-import-drain'

test('Skip without an import is a no-op', async () => {
  await createNuxImportDrain().skip()
})

test('Skip aborts the exact active import immediately and coalesces waiters until cleanup finishes', async () => {
  const drain = createNuxImportDrain(), run = drain.begin()
  let aborted = 0, settled = false
  run.signal.addEventListener('abort', () => { aborted++ })
  const first = drain.skip(), second = drain.skip()
  void first.then(() => { settled = true })
  assert.equal(first, second); assert.equal(run.signal.aborted, true)
  await Promise.resolve(); assert.equal(settled, false); assert.equal(aborted, 1)
  run.finish(); await first; await second; assert.equal(settled, true)
})

test('a drain failure rejects waiting Skip only after cleanup finishes', async () => {
  const drain = createNuxImportDrain(), run = drain.begin(), failure = new Error('cleanup failed')
  const pending = drain.skip(), rejected = assert.rejects(pending, failure)
  run.fail(failure)
  let done = false; void pending.catch(() => { done = true })
  await Promise.resolve(); assert.equal(done, false)
  run.finish(); await rejected
  await assert.rejects(drain.skip(), failure, 'A repeated Skip cannot forget failed cleanup')
})

test('failed import without a Skip waiter is handled and does not poison a later run', async () => {
  const drain = createNuxImportDrain(), first = drain.begin()
  first.fail(new Error('synthetic failure')); first.finish()
  await new Promise(resolve => setImmediate(resolve))
  const next = drain.begin(), pending = drain.skip()
  next.finish(); await pending
})

test('a stale repeated finish cannot clear or abort a newer import', async () => {
  const drain = createNuxImportDrain(), first = drain.begin()
  first.finish()
  const second = drain.begin(); first.finish()
  const pending = drain.skip()
  assert.equal(first.signal.aborted, false); assert.equal(second.signal.aborted, true)
  second.finish(); await pending
})

test('starting another import before drain completion fails instead of replacing its owner', async () => {
  const drain = createNuxImportDrain(), run = drain.begin()
  const pending = drain.skip()
  assert.throws(() => drain.begin(), /already draining/)
  run.finish(); await pending; drain.begin().finish()
})

test('input-time cancel reaches native work synchronously before auth continuation', async () => {
  const drain = createNuxImportDrain(), run = drain.begin()
  let nativeCancelled = false
  run.signal.addEventListener('abort', () => { nativeCancelled = true })
  drain.cancel()
  assert.equal(nativeCancelled, true)
  run.finish(); await drain.skip()
})

test('cleanup failure before async auth finishes is retained for the later handoff gate', async () => {
  const drain = createNuxImportDrain(), run = drain.begin()
  drain.cancel(); run.fail(new Error('native cancellation failed')); run.finish()
  await new Promise(resolve => setImmediate(resolve))
  await assert.rejects(drain.skip(), /native cancellation failed/)
  const retry = drain.begin(); retry.finish(); await drain.skip()
})
