import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ApplicationIconCache,
  APPLICATION_ICON_CACHE_LIMIT,
  APPLICATION_ICON_CONCURRENCY,
  APPLICATION_ICON_FAILURE_TTL_MS,
  APPLICATION_ICON_PENDING_LIMIT,
} from '../../src/shared/chat/application-icon-cache'
import { applicationIconRequestKey, normalizeApplicationIconRequest } from '../../src/shared/chat/application-icons'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}
const flush = () => new Promise<void>((resolve) => setImmediate(resolve))

test('completed successes and failures share a bounded LRU cache', async () => {
  const cache = new ApplicationIconCache()
  for (let i = 0; i < APPLICATION_ICON_CACHE_LIMIT; i++) {
    await cache.resolve(String(i), async () => i % 2 ? null : `icon-${i}`)
  }
  assert.equal(await cache.resolve('0', async () => assert.fail('must reuse hot entry')), 'icon-0')
  await cache.resolve('overflow', async () => 'new-icon')
  assert.equal(cache.peek('0'), 'icon-0')
  assert.equal(cache.peek('1'), undefined)
  assert.equal(cache.peek('overflow'), 'new-icon')
  assert.equal(Array.from({ length: APPLICATION_ICON_CACHE_LIMIT }, (_, i) => cache.peek(String(i)))
    .filter((value) => value !== undefined).length, APPLICATION_ICON_CACHE_LIMIT - 1)
})

test('failed lookups retry after their TTL without extending expiry on cache hits', async (t) => {
  let now = 1_000
  t.mock.method(Date, 'now', () => now)
  const cache = new ApplicationIconCache()
  assert.equal(await cache.resolve('app', async () => null), null)
  now += APPLICATION_ICON_FAILURE_TTL_MS - 1
  assert.equal(await cache.resolve('app', async () => assert.fail('still negatively cached')), null)
  now += 1
  assert.equal(cache.peek('app'), null, 'snapshot stays stable until retried')
  assert.equal(await cache.resolve('app', async () => 'recovered-icon'), 'recovered-icon')
})

test('128 distinct identities admit only four simultaneous lookups', async () => {
  const cache = new ApplicationIconCache()
  const gate = deferred<string | null>()
  let started = 0
  let active = 0
  let peak = 0
  const pending = Array.from({ length: 128 }, (_, i) => cache.resolve(String(i), async () => {
    started += 1
    peak = Math.max(peak, ++active)
    const result = await gate.promise
    active -= 1
    return result
  }))
  await flush()
  assert.equal(started, APPLICATION_ICON_CONCURRENCY)
  assert.equal(cache.resolve('127', async () => assert.fail('queued request must deduplicate')), pending[127])
  gate.resolve('icon')
  assert.equal((await Promise.all(pending)).every((value) => value === 'icon'), true)
  assert.equal(started, 128)
  assert.equal(peak, APPLICATION_ICON_CONCURRENCY)
})

test('pending work stays bounded during saturation and can retry afterwards', async (t) => {
  let now = 1_000
  t.mock.method(Date, 'now', () => now)
  const cache = new ApplicationIconCache()
  const gate = deferred<string | null>()
  let started = 0
  const pending = Array.from({ length: APPLICATION_ICON_PENDING_LIMIT }, (_, i) => cache.resolve(String(i), async () => {
    started += 1
    return gate.promise
  }))
  const overflow = Array.from({ length: 1_024 }, (_, i) => `overflow-${i}`)
  await Promise.all(overflow.map((key) => cache.resolve(key, async () => assert.fail('queue must reject overflow'))))
  assert.equal(started, APPLICATION_ICON_CONCURRENCY)
  assert.equal(overflow.filter((key) => cache.peek(key) !== undefined).length, APPLICATION_ICON_CACHE_LIMIT)
  assert.equal(cache.resolve('0', async () => assert.fail('active request must deduplicate')), pending[0])
  assert.equal(cache.resolve('255', async () => assert.fail('queued request must survive cache churn')), pending[255])
  gate.resolve('icon')
  await Promise.all(pending)
  assert.equal(started, APPLICATION_ICON_PENDING_LIMIT)
  now += APPLICATION_ICON_FAILURE_TTL_MS
  assert.equal(await cache.resolve('overflow-1023', async () => 'retry'), 'retry')
})

test('sync throws and rejected lookups release their slot and negatively cache errors', async () => {
  const cache = new ApplicationIconCache()
  const pending = Array.from({ length: 12 }, (_, i) => cache.resolve(String(i), () => {
    if (i % 2) throw new Error('sync error')
    return Promise.reject(new Error('async error'))
  }))
  assert.equal((await Promise.all(pending)).every((value) => value === null), true)
  assert.equal(await cache.resolve('0', async () => assert.fail('error must be cached')), null)
  assert.equal(await cache.resolve('healthy', async () => 'icon'), 'icon')
})

test('identity keys are bounded and normalized consistently without conflating ID/name pairs', () => {
  assert.equal(applicationIconRequestKey({ applicationName: ' App ' }), applicationIconRequestKey({ applicationName: 'App' }))
  assert.equal(applicationIconRequestKey({ applicationName: 'a'.repeat(10_000) }), applicationIconRequestKey({ applicationName: 'a'.repeat(256) }))
  const truncatedAtWhitespace = { applicationName: `${'a'.repeat(255)} extra` }
  assert.equal(applicationIconRequestKey(truncatedAtWhitespace), applicationIconRequestKey(normalizeApplicationIconRequest(truncatedAtWhitespace)))
  assert.notEqual(applicationIconRequestKey({ applicationId: 'App' }), applicationIconRequestKey({ applicationName: 'App' }))
  assert.notEqual(applicationIconRequestKey({ applicationId: 'a\u0000b', applicationName: 'c' }), applicationIconRequestKey({ applicationId: 'a', applicationName: 'b\u0000c' }))
})
