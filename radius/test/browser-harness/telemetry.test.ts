import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { traceBrowserTool, recordBrowserMetric, type BrowserToolTelemetryMetadata } from '../../src/main/features/browser-harness/telemetry/scope.ts'
import { createOperationReview } from '../../src/main/features/browser-harness/user-runtime/operation-review.ts'
import { runWithBrowserOperation, noteBrowserInputDispatch } from '../../src/main/features/browser-harness/page-session/operation-scope.ts'
import { createBrowserTelemetryDelivery } from '../../src/main/lib/browser-telemetry-delivery.ts'
import { normalizeProductAnalyticsProperties } from '../../src/shared/product-analytics/contracts.ts'
import { normalizeBrowserTelemetryProperties, type BrowserTelemetryEvent, type BrowserTelemetryProperties } from '@inspector/contracts'

export const metadata: BrowserToolTelemetryMetadata = {
  tool: 'browser_run', provider: 'codex', app_version: '1.2.3', build_sha: 'abcdef1234567',
  release_channel: 'nightly', environment: 'eval', timeout_ms: 1000, unresolved_after_ms: 61000,
}
type Captured = { event: BrowserTelemetryEvent; properties: BrowserTelemetryProperties }
function capture() {
  const events: Captured[] = []
  return { events, emit: (event: BrowserTelemetryEvent, properties: BrowserTelemetryProperties) => { events.push({ event, properties }) } }
}

test('one terminal per start for returned failures, throws, admission rejection and cancellation', async () => {
  for (const [mode, outcome, category] of [
    ['success', 'success', 'none'], ['returned', 'failure', 'script'], ['throw', 'failure', 'unexpected'],
    ['admission', 'rejected', 'lease'], ['cancel', 'cancelled', 'cancelled'], ['timeout', 'timeout', 'timeout'],
  ]) {
    const c = capture()
    const error = mode === 'cancel' ? Object.assign(new Error('private error'), { name: 'AbortError' })
      : new Error(mode === 'admission' ? 'requires an active visible chat connection' : mode === 'timeout' ? 'timed out after 10ms' : 'private error')
    const result = traceBrowserTool(metadata, c.emit, async admitted => {
      if (mode === 'admission') throw error
      admitted()
      if (['throw', 'cancel', 'timeout'].includes(mode)) throw error
      return mode === 'returned' ? { ok: false, error: 'sensitive-script-text' } : { ok: true }
    })
    if (['throw', 'admission', 'cancel', 'timeout'].includes(mode)) await assert.rejects(result, e => e === error)
    else await result
    assert.deepEqual(c.events.map(x => x.event), ['radius_browser_tool_started', 'radius_browser_tool_completed'])
    const [start, end] = c.events.map(x => x.properties)
    assert.equal(start.invocation_id, end.invocation_id)
    assert.notEqual(start.event_id, end.event_id)
    assert.equal(end.outcome, outcome)
    assert.equal(end.error_category, category)
    assert.equal(end.failure_phase, mode === 'admission' ? 'admission' : 'execution')
    for (const event of c.events) assert.ok(normalizeBrowserTelemetryProperties(event.event, event.properties))
    assert.doesNotMatch(JSON.stringify(c.events), /sensitive-script-text|private error/)
  }
})

test('caught action failures survive receipt limits; nested and concurrent browser tools keep their identities', async () => {
  const c = capture()
  await traceBrowserTool(metadata, c.emit, async admitted => {
    admitted()
    const review = createOperationReview(() => 'https://secret.test/path', { calls: 1, chars: 10 })
    const api = review.wrap({ tab: { click: async () => { throw new Error('locator #secret') }, fill: async () => ({ ok: false }), innerText: async () => { throw new Error('read secret') } } })
    await review.run(async () => {
      await api.tab.click().catch(() => {})
      await api.tab.fill()
      await api.tab.innerText().catch(() => {})
      await Promise.all(['browser_tabs', 'browser_observe'].map(tool => traceBrowserTool({ ...metadata, tool: tool as 'browser_tabs' | 'browser_observe' }, c.emit, async admit => { admit(); return {} })))
    })
    return { ok: true }
  })
  const completed = c.events.filter(x => x.event === 'radius_browser_tool_completed')
  assert.deepEqual(completed.map(x => x.properties.tool).sort(), ['browser_observe', 'browser_run', 'browser_tabs'])
  const cell = completed.find(x => x.properties.tool === 'browser_run')!.properties
  assert.equal(cell.outcome, 'success')
  assert.equal(cell.operation_attempts, 3)
  assert.equal(cell.operation_failed, 3)
  assert.equal(cell.action_attempts, 2)
  assert.equal(cell.action_failed, 2)
  assert.equal(cell.action_succeeded, 0)
  assert.doesNotMatch(JSON.stringify(c.events), /secret/)
})

test('post-terminal input is blocked and reported once without rewriting the terminal', async () => {
  const c = capture()
  let release!: () => void
  let pending!: Promise<void>
  let ended = false
  await traceBrowserTool(metadata, c.emit, async admit => {
    admit()
    runWithBrowserOperation({ assertActive: () => { if (ended) throw new Error('cell ended') } }, () => {
      pending = new Promise<void>(resolve => { release = resolve }).then(() => {
        for (let i = 0; i < 3; i++) assert.throws(() => noteBrowserInputDispatch('Input.dispatchMouseEvent'), /cell ended/)
      })
    })
    return { ok: true }
  })
  const terminal = JSON.stringify(c.events[1])
  ended = true
  release()
  await pending
  assert.equal(JSON.stringify(c.events[1]), terminal)
  assert.equal(c.events.length, 3)
  assert.equal(c.events[2].event, 'radius_browser_tool_late_effect_blocked')
  assert.equal(c.events[2].properties.invocation_id, c.events[0].properties.invocation_id)
})

test('telemetry exceptions cannot change execution; hung work keeps only a start', async () => {
  let called = 0
  assert.equal(await traceBrowserTool(metadata, () => { throw new Error('sink down') }, async admit => { admit(); called++; return 7 }), 7)
  assert.equal(called, 1)
  const c = capture()
  let complete!: () => void
  const work = traceBrowserTool(metadata, c.emit, async admit => { admit(); await new Promise<void>(resolve => { complete = resolve }); return 1 })
  await delay(5)
  assert.equal(c.events.length, 1)
  complete()
  await work
  assert.equal(c.events.length, 2)
})

test('closed schema drops sensitive fields and rejects malformed known fields on both normalization paths', async () => {
  const c = capture()
  await traceBrowserTool(metadata, c.emit, async admit => { admit(); recordBrowserMetric('action_attempts', 2); return { ok: true } })
  const good = c.events[1].properties
  const dirty = { ...good, code: 'password', url: 'https://private/', selector: '#private', error: 'private', arguments: ['secret'], screenshot: 'secret' }
  assert.deepEqual(normalizeBrowserTelemetryProperties('radius_browser_tool_completed', dirty), good)
  assert.deepEqual(normalizeProductAnalyticsProperties('radius_browser_tool_completed', dirty), good)
  for (const invalid of [ { schema_version: 2 }, { provider: 'private-model-name' }, { action_attempts: -1 }, { invocation_id: 'bad' }, { duration_ms: Infinity }, { event_id: 'not-a-uuid' } ]) {
    assert.equal(normalizeBrowserTelemetryProperties('radius_browser_tool_completed', { ...good, ...invalid }), undefined)
  }
})

test('bounded asynchronous delivery retries the identical payload and reports loss', async () => {
  const c = capture()
  await traceBrowserTool(metadata, c.emit, async admit => { admit(); return {} })
  const sent: Captured[] = []
  const losses: string[] = []
  let resolveFirst!: (value: 'retry') => void
  const delivery = createBrowserTelemetryDelivery({ capacity: 1, retryMs: 1,
    send: async event => { sent.push(event); return sent.length === 1 ? new Promise(resolve => { resolveFirst = resolve }) : 'sent' },
    health: health => { losses.push(health.reason) },
  })
  delivery.enqueue(c.events[0])
  delivery.enqueue(c.events[0]) // same pending event must not be enqueued again
  delivery.enqueue(c.events[1]) // queue full, bounded
  assert.equal(delivery.size(), 1)
  assert.deepEqual(losses, ['overflow'])
  resolveFirst('retry')
  await delay(30)
  assert.equal(sent.length, 2)
  assert.deepEqual(sent[0].properties, sent[1].properties)
  assert.equal(delivery.size(), 0)
  const exhausted = createBrowserTelemetryDelivery({ retryMs: 1, maxAttempts: 2, send: async () => { throw new Error('offline') }, health: h => { losses.push(h.reason) } })
  exhausted.enqueue(c.events[0])
  await delay(30)
  assert.equal(exhausted.size(), 0)
  assert.deepEqual(losses, ['overflow', 'expired'])
})
