import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import type { TabSessionFlushContext, TabSessionFlushResult } from '../../src/main/features/tabs/tab-session-monitor'

function monitor() {
  type Capture = { fingerprint: string[]; extra: Record<string, unknown> }
  const events: Array<{ message: string; context: Capture }> = []
  const logs: Array<{ level: string; message: string; attributes: Record<string, unknown> }> = []
  const log = (level: string) => (message: string, attributes: Record<string, unknown>) => { logs.push({ level, message, attributes }) }
  const sentry = {
    getActiveSpan: () => undefined,
    metrics: { count: () => {}, distribution: () => {} },
    logger: { info: log('info'), error: log('error') },
    captureMessage: (message: string, context: Capture) => events.push({ message, context }),
  }
  const require = createRequire(import.meta.url), exports = {}
  const code = ts.transpileModule(readFileSync(new URL('../../src/main/features/tabs/tab-session-monitor.ts', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText
  vm.runInNewContext(code, { exports, Math, require: (id: string) => id.endsWith('sentry-runtime')
    ? { withSentryMain: (run: (s: typeof sentry) => void) => run(sentry) }
    : id === '@inspector/observability' ? { safeErrorAttributes: () => ({}) } : require(id) })
  return { api: exports as {
    reportTabSessionFlushResult(result: TabSessionFlushResult, context: TabSessionFlushContext): void
    logUpdateRestartIntentEmpty(counts: { windowCount: number; inactive: number; withoutSessionId: number; withoutSnapshot: number }): void
  }, events, logs }
}

const context = (overrides: Partial<TabSessionFlushContext> = {}): TabSessionFlushContext =>
  ({ trigger: 'quit', shellMounted: true, elapsedMs: 1000.4, uptimeSeconds: 75.2, ...overrides })

test('a completed flush reports nothing', () => {
  const m = monitor()
  m.api.reportTabSessionFlushResult('flushed', context())
  assert.equal(m.events.length, 0)
  assert.equal(m.logs.length, 0)
})

test('a missed flush on a page with a browser shell is a failure that says how and when it failed', () => {
  const m = monitor()
  m.api.reportTabSessionFlushResult('timeout', context({ trigger: 'update-restart' }))
  assert.equal(m.events.length, 1)
  const [{ message, context: event }] = m.events
  assert.equal(message, 'Browser tab session persistence failed')
  assert.deepEqual([...event.fingerprint], ['tab-session-persistence', 'flush', 'failed'], 'the existing issue keeps its grouping')
  assert.deepEqual({ ...event.extra }, { phase: 'update-restart:timeout', elapsedMs: 1000, uptimeSeconds: 75 })
  // One issue per failure class per process, as before.
  m.api.reportTabSessionFlushResult('declined', context())
  assert.equal(m.events.length, 1)
  assert.equal(m.logs.filter(entry => entry.level === 'error').length, 2)
})

test('a page whose browser shell never mounted has nothing to flush, so a miss is not a failure', () => {
  const m = monitor()
  // The sign-in screen, or a quit seconds after launch.
  for (const result of ['timeout', 'declined', 'send-failed', 'closed'] as const) {
    m.api.reportTabSessionFlushResult(result, context({ shellMounted: false, uptimeSeconds: 2.6 }))
  }
  assert.equal(m.events.length, 0)
  assert.deepEqual(m.logs.map(entry => `${entry.level}:${entry.message}`), Array(4).fill('info:persistence.flush_without_shell'))
  assert.deepEqual({ ...m.logs[0].attributes }, { phase: 'quit:timeout', elapsedMs: 1000, uptimeSeconds: 3 })
})

test('an update restart with nothing to restore is logged with its counts, never raised as an issue', () => {
  const m = monitor()
  const counts = { windowCount: 2, inactive: 1, withoutSessionId: 0, withoutSnapshot: 1 }
  m.api.logUpdateRestartIntentEmpty(counts)
  assert.equal(m.events.length, 0)
  assert.deepEqual(m.logs.map(entry => [entry.level, entry.message, { ...entry.attributes }]),
    [['info', 'persistence.update_restart_intent_empty', counts]])
})

test('a flush declined because the renderer is not ready or off-the-record is logged, not reported as a failure', () => {
  const m = monitor()
  for (const declineReason of ['not-ready', 'off-the-record']) {
    m.api.reportTabSessionFlushResult('declined', context({ trigger: 'update-restart', declineReason }))
  }
  assert.equal(m.events.length, 0)
  assert.deepEqual(m.logs.map(entry => [entry.level, entry.message, entry.attributes.declineReason]), [
    ['info', 'persistence.flush_skipped', 'not-ready'],
    ['info', 'persistence.flush_skipped', 'off-the-record'],
  ])
})

test('a real flush decline attaches its bounded decline reason and ignores unsafe strings', () => {
  const m = monitor()
  m.api.reportTabSessionFlushResult('declined', context({
    trigger: 'update-restart',
    declineReason: 'incomplete:url-less-native-tab',
  }))
  assert.equal(m.events.length, 1)
  assert.equal(m.events[0].context.extra.declineReason, 'incomplete:url-less-native-tab')

  const m2 = monitor()
  m2.api.reportTabSessionFlushResult('declined', context({
    trigger: 'quit',
    declineReason: 'https://secret.example/path with spaces',
  }))
  assert.equal(m2.events.length, 1)
  assert.equal('declineReason' in m2.events[0].context.extra, false)
})
