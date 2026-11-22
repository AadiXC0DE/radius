import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import type { reportSpaceWindowAnomaly } from '../../src/main/lib/observability/space-window-anomalies'

type Issue = { error: Error; context: { level: string; fingerprint: string[]; tags: Record<string, string>; extra: Record<string, unknown> } }
function monitor() {
  const logs: Array<{ message: string; data: Record<string, unknown> }> = [], issues: Issue[] = [], crumbs: unknown[] = []
  let enabled = true, throws = false
  const sdk = {
    logger: { warn: (message: string, data: Record<string, unknown>) => {
      if (throws) throw new Error('Sentry unavailable')
      logs.push({ message, data })
    } },
    addBreadcrumb: (crumb: unknown) => { crumbs.push(crumb) },
    captureException: (error: Error, context: Issue['context']) => { issues.push({ error, context }) },
  }
  const exports = {} as { reportSpaceWindowAnomaly: typeof reportSpaceWindowAnomaly }
  const code = ts.transpileModule(readFileSync(new URL('../../src/main/lib/observability/space-window-anomalies.ts', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText
  vm.runInNewContext(code, { exports, Error, require: (id: string) => {
    assert.ok(id.endsWith('sentry-runtime'), id)
    return { withSentryMain: (run: (s: typeof sdk) => void) => { if (enabled) run(sdk) } }
  } })
  return { report: exports.reportSpaceWindowAnomaly, logs, issues, crumbs,
    disable: () => { enabled = false }, fail: () => { throws = true } }
}

test('an exposed Space window is reported with the window ids ordinary window logs lack', () => {
  const m = monitor()
  m.report('backing-window-exposed', { windowId: 244, hostWindowId: 240, activeSource: true, focused: true,
    hostVisible: true, hostFocused: false, closing: false, msSincePresented: 648.4 })
  assert.equal(m.logs[0].message, 'radius.space.backing-window-exposed')
  assert.deepEqual({ ...m.logs[0].data }, { windowId: 244, hostWindowId: 240, activeSource: true, focused: true,
    hostVisible: true, hostFocused: false, closing: false, msSincePresented: 648, occurrence: 1 })
  assert.equal(m.issues.length, 1)
  assert.equal(m.issues[0].error.message, 'A hidden Space window became visible')
  assert.deepEqual([...m.issues[0].context.fingerprint], ['space-window', 'backing-window-exposed'])
  assert.equal(m.issues[0].context.tags.anomaly, 'backing-window-exposed')
  assert.equal(m.issues[0].context.extra.windowId, 244)
  assert.equal(m.crumbs.length, 1)
})

test('issues and logs are bounded per kind so a repeating fault cannot spend the quota', () => {
  const m = monitor()
  for (let i = 0; i < 40; i++) m.report('backing-window-exposed', { windowId: i })
  m.report('close-stalled', { windowId: 1, elapsedMs: 10_004, tabPrompts: 1, quitting: false, updateRestart: true })
  assert.equal(m.issues.filter(issue => issue.context.tags.anomaly === 'backing-window-exposed').length, 3)
  assert.equal(m.logs.filter(log => log.message === 'radius.space.backing-window-exposed').length, 25)
  const stalled = m.issues.filter(issue => issue.context.tags.anomaly === 'close-stalled')
  assert.equal(stalled.length, 1, 'one kind running out does not silence the other')
  assert.equal(stalled[0].error.message, 'A Space window close did not complete')
  assert.equal(stalled[0].context.extra.tabPrompts, 1)
  assert.equal(stalled[0].context.extra.updateRestart, true)
})

test('only ids, counts, durations and flags can leave the app', () => {
  const m = monitor()
  m.report('close-stalled', { windowId: 7, elapsedMs: Infinity, url: 'https://private.test', title: 'Private',
    error: new Error('/Users/private/path'), nested: { name: 'Secret' }, nothing: null, missing: undefined } as Record<string, unknown>)
  assert.deepEqual({ ...m.logs[0].data }, { windowId: 7, occurrence: 1 })
  assert.doesNotMatch(JSON.stringify([m.logs, m.issues.map(issue => issue.context), m.crumbs]), /private|Private|Secret|https:|nested|error/)
})

test('disabled and throwing Sentry never affect the window', () => {
  const disabled = monitor()
  disabled.disable()
  disabled.report('close-stalled', { windowId: 1 })
  assert.equal(disabled.logs.length + disabled.issues.length, 0)
  const broken = monitor()
  broken.fail()
  assert.doesNotThrow(() => broken.report('backing-window-exposed', { windowId: 1 }))
})
