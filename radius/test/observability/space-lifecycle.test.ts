import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import type { BeginSpaceOperation, SpaceOperationAttributes } from '../../src/main/lib/observability/space-lifecycle'

type Log = { level: string; data: Record<string, unknown> }
function monitor() {
  const logs: Log[] = [], issues: unknown[] = []
  let now = 0, enabled = true, throws = false
  const log = (level: string) => (_message: string, data: Record<string, unknown>) => {
    if (throws) throw new Error('Sentry unavailable')
    logs.push({ level, data })
  }
  const sdk = { logger: { info: log('info'), error: log('error') }, addBreadcrumb() {},
    captureMessage: (_message: string, context: unknown) => issues.push(context) }
  const exports = {} as { beginSpaceOperation: BeginSpaceOperation }, require = createRequire(import.meta.url)
  const code = ts.transpileModule(readFileSync(new URL('../../src/main/lib/observability/space-lifecycle.ts', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText
  vm.runInNewContext(code, { exports, require: (id: string) => {
    if (id.endsWith('sentry-runtime')) return { withSentryMain: (run: (s: typeof sdk) => void) => { if (enabled) run(sdk) } }
    if (id === 'node:perf_hooks') return { performance: { now: () => now } }
    return require(id)
  } })
  return { begin: exports.beginSpaceOperation, logs, issues,
    advance: (value: number) => { now += value }, disable: () => { enabled = false }, fail: () => { throws = true } }
}

test('overlapping operations retain independent correlations and elapsed time; finish is idempotent', () => {
  const m = monitor(), first = m.begin('switch', { sourceWindowId: 1 })
  m.advance(10)
  const second = m.begin('switch', { sourceWindowId: 1 })
  m.advance(25)
  second.finish('succeeded', { targetWindowId: 2, created: false })
  first.finish('cancelled')
  first.finish('failed')
  assert.equal(m.logs.length, 4)
  assert.equal(m.logs[0].data.operationId, m.logs[3].data.operationId)
  assert.equal(m.logs[1].data.operationId, m.logs[2].data.operationId)
  assert.notEqual(m.logs[0].data.operationId, m.logs[1].data.operationId)
  assert.equal(m.logs[2].data.elapsedMs, 25)
  assert.equal(m.logs[3].data.elapsedMs, 35)
  assert.equal(m.issues.length, 0)
})

test('all failures are logged but issues are bounded per operation and readiness stage', () => {
  const m = monitor()
  for (let i = 0; i < 5; i++) m.begin('runtime-ready', { windowId: 1 }).finish('failed', { stage: 'document' })
  m.begin('runtime-ready', { windowId: 2 }).finish('failed', { stage: 'native-shell' })
  assert.equal(m.logs.filter(log => log.level === 'error').length, 6)
  assert.equal(m.issues.length, 2)
})

test('lifecycle logs allow only bounded structural metadata, even with unexpected runtime fields', () => {
  const m = monitor()
  const unsafe = { sourceWindowId: 1, tabCount: 4, groupCount: Infinity, restored: true,
    stage: 'https://private.test', url: 'https://private.test', name: 'Private', profileId: 'secret',
    error: new Error('/private/path'), tabs: [{ title: 'Secret' }], operationId: 'secret' }
  m.begin('restore-runtime', unsafe as unknown as SpaceOperationAttributes).finish('succeeded', unsafe as unknown as SpaceOperationAttributes)
  assert.equal(m.logs[1].data.tabCount, 4)
  assert.equal(m.logs[1].data.restored, true)
  assert.equal(m.logs[1].data.groupCount, undefined)
  assert.equal(m.logs[1].data.stage, undefined)
  assert.doesNotMatch(JSON.stringify(m.logs), /private|Private|secret|Secret|https:|tabs|error/)
})

test('disabled and throwing Sentry do not break lifecycle work', () => {
  const disabled = monitor()
  disabled.disable()
  disabled.begin('create', {}).finish('failed')
  assert.equal(disabled.logs.length, 0)
  const broken = monitor()
  broken.fail()
  assert.doesNotThrow(() => broken.begin('create', {}).finish('failed'))
})

test('a failed sidebar attach carries its request count and refusal as a fixed identifier only', () => {
  const m = monitor()
  m.begin('runtime-ready', { windowId: 7 }).finish('failed',
    { stage: 'native-shell', attachRequests: 3, attachRefusal: 'initial-geometry-pending' })
  const issue = m.issues[0] as { tags: Record<string, string>; extra: Record<string, unknown> }
  assert.equal(issue.extra.attachRequests, 3)
  assert.equal(issue.extra.attachRefusal, 'initial-geometry-pending')
  assert.equal(issue.tags.attachRefusal, 'initial-geometry-pending')
  // Anything that is not a short identifier is dropped, so no message can pass.
  const other = monitor()
  other.begin('runtime-ready', { windowId: 8 }).finish('failed',
    { stage: 'native-shell', attachRefusal: 'Error: /Users/private/path failed' })
  const dropped = other.issues[0] as { tags: Record<string, string>; extra: Record<string, unknown> }
  assert.equal('attachRefusal' in dropped.extra, false)
  assert.equal('attachRefusal' in dropped.tags, false)
})
