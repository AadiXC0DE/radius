import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { sanitizeSentryLog } from '../../../packages/observability/src/index.ts'
import { QuitDiagnostics, quitDiagnosticAttributes } from '../../src/main/lib/observability/quit-diagnostics'
import { consumeQuitDiagnostic } from '../../src/main/lib/observability/quit-diagnostic-checkpoint'
import { AppQuitLifecycle } from '../../src/main/windows/app-quit-lifecycle'

type Attributes = Record<string, string | number | boolean>
function fixture(overrides: Partial<ConstructorParameters<typeof QuitDiagnostics>[0]> = {}) {
  const logs: { event: string; attributes: Attributes; level: string }[] = []
  const checkpoints: (Attributes | null)[] = []
  const diagnostics = new QuitDiagnostics({
    emit: (event, attributes, level) => { logs.push({ event, attributes, level }) },
    snapshot: () => ({ windowCount: 3 }),
    flush: async () => true,
    checkpoint: attributes => { checkpoints.push(attributes) },
    ...overrides,
  })
  return { diagnostics, logs, checkpoints }
}

test('window logs allow only known numeric and boolean metadata', () => {
  assert.deepEqual(quitDiagnosticAttributes({ windowId: 7, deferred: true, accepted: false,
    rendererPid: 20, presentationHostId: null, elapsedMs: NaN, exitCode: Infinity,
    url: 'https://private.test', title: 'Secret', profileId: 'personal', path: '/Users/private',
    error: new Error('private'), reason: 'secret', pending: 'secret', quitPhase: 'arbitrary' }),
  { windowId: 7, deferred: true, accepted: false, rendererPid: 20 })
})

test('interrupted quit reports its previous phase once without forwarding arbitrary disk contents', t => {
  const dir = mkdtempSync(join(tmpdir(), 'quit-diagnostics-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'checkpoint.json')
  const marker = { quitRunId: 'aac5430f-0eab-4141-8911-9b1b4629fa08', quitAttempt: 2, quitPhase: 'voting', createdAt: 1000 }
  writeFileSync(path, JSON.stringify({ ...marker, private: 'secret', windowTitle: 'secret' }))
  assert.deepEqual(consumeQuitDiagnostic(path, 2000), { previousQuitRunId: marker.quitRunId,
    previousQuitAttempt: 2, previousQuitPhase: 'voting', sinceQuitMs: 1000 })
  assert.equal(consumeQuitDiagnostic(path, 2000), null)
  for (const raw of ['invalid', 'null', JSON.stringify({ ...marker, createdAt: 3000 }),
    JSON.stringify({ ...marker, createdAt: -1e9 }), JSON.stringify({ ...marker, quitPhase: 'private URL' }),
    JSON.stringify({ ...marker, quitRunId: '/Users/private' })]) {
    writeFileSync(path, raw)
    assert.equal(consumeQuitDiagnostic(path, 2000), null)
    assert.equal(existsSync(path), false)
  }
})

test('reentrant quit events share an attempt, cancellation clears its marker and retry gets a new attempt', () => {
  const { diagnostics, logs, checkpoints } = fixture()
  diagnostics.begin('last-browser-surface')
  diagnostics.begin()
  diagnostics.setPhase('voting')
  diagnostics.windowEvent('window-close:native-cancelled', { windowId: 2 })
  diagnostics.finish('cancelled')
  assert.equal(checkpoints.at(-1), null)
  assert(logs.every(log => log.attributes.quitAttempt === 1))
  assert(logs.every(log => log.attributes.quitSource === 'last-browser-surface'))
  diagnostics.begin()
  assert.equal(logs.at(-1)?.attributes.quitAttempt, 2)
  assert.equal(logs.at(-1)?.attributes.quitRunId, logs[0].attributes.quitRunId)
  diagnostics.finish('exited')
})

test('watchdog identifies unfinished cleanup but never resolves it and stops on cancellation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { diagnostics, logs } = fixture()
  diagnostics.begin()
  diagnostics.setPhase('cleaning')
  let resolve!: () => void
  let finished = false
  const work = diagnostics.step('browser-harness', () => new Promise<void>(done => { resolve = done }))
    .then(() => { finished = true })
  t.mock.timers.tick(5_000)
  const watchdog = logs.find(log => log.event === 'radius.quit.watchdog')!
  assert.equal(watchdog.attributes.pendingSteps, 'browser-harness')
  assert.equal(watchdog.attributes.quitPhase, 'cleaning')
  assert.equal(watchdog.attributes.windowCount, 3)
  assert.equal(finished, false)
  diagnostics.finish('cancelled')
  t.mock.timers.tick(60_000)
  assert.equal(logs.filter(log => log.event === 'radius.quit.watchdog').length, 1)
  resolve()
  await work
})

test('synchronous and asynchronous work keep their results and errors when every diagnostic port throws', async () => {
  const fail = () => { throw new Error('diagnostics unavailable') }
  const { diagnostics } = fixture({ emit: fail, snapshot: fail, checkpoint: fail, flush: fail })
  diagnostics.begin()
  let calls = 0
  assert.equal(diagnostics.step('sync', () => ++calls), 1)
  assert.equal(await diagnostics.step('async', async () => ++calls), 2)
  const error = new Error('application failure')
  assert.throws(() => diagnostics.step('sync-failure', () => { throw error }), value => value === error)
  await assert.rejects(diagnostics.step('async-failure', async () => { throw error }), value => value === error)
  await diagnostics.flush()
  diagnostics.finish('exited')
})

test('a late prior-attempt step cannot remove current pending work', async () => {
  const { diagnostics, logs } = fixture()
  diagnostics.begin()
  let release!: () => void
  const old = diagnostics.step('save', () => new Promise<void>(done => { release = done }))
  diagnostics.finish('cancelled')
  diagnostics.begin()
  void diagnostics.step('save', () => new Promise<void>(() => {}))
  release()
  await old
  diagnostics.record('check')
  assert.equal(logs.at(-1)?.attributes.pendingSteps, 'save')
  diagnostics.finish('exited')
})

test('forced exit reports outstanding tasks before a bounded transport drain', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { diagnostics, logs, checkpoints } = fixture({ flush: () => new Promise(() => {}) })
  diagnostics.begin()
  diagnostics.setPhase('cleaning')
  void diagnostics.step('worktree-deletions', () => new Promise(() => {}))
  diagnostics.finish('forced-exit')
  assert.equal(logs.at(-1)?.attributes.pendingSteps, 'worktree-deletions')
  assert.equal(logs.at(-1)?.level, 'error')
  assert.equal(checkpoints.at(-1)?.quitPhase, 'cleaning')
  let exited = false
  const drain = diagnostics.flush(100).then(() => { exited = true })
  await Promise.resolve()
  t.mock.timers.tick(99)
  assert.equal(exited, false)
  t.mock.timers.tick(1)
  await drain
  assert.equal(exited, true)
  diagnostics.finish('exited')
  assert.equal(checkpoints.at(-1), null)
})

test('diagnostics preserve native quit veto, save retry and one final cleanup', async () => {
  const { diagnostics, logs } = fixture()
  const calls: string[] = []
  const tick = async () => { await new Promise<void>(resolve => setImmediate(resolve)); await new Promise<void>(resolve => setImmediate(resolve)) }
  const event = () => ({ preventDefault() {} })
  const lifecycle = new AppQuitLifecycle({
    requested: () => { if (lifecycle.phase === 'idle') diagnostics.begin() },
    confirm: async () => true,
    prepare: async () => { diagnostics.setPhase('saving'); diagnostics.step('save', () => calls.push('save')) },
    closingWindows: () => diagnostics.setPhase('voting'),
    cancelled: () => diagnostics.finish('cancelled'),
    cleanup: async () => {
      diagnostics.setPhase('cleaning')
      diagnostics.step('cleanup', () => calls.push('cleanup'))
      diagnostics.setPhase('ready')
      await diagnostics.flush()
    },
    failed: () => assert.fail('quit failed'),
    requestQuit: () => {},
  })
  lifecycle.beforeQuit(event())
  await tick()
  assert.equal(lifecycle.cancel(), true)
  assert.deepEqual(calls, ['save'])
  lifecycle.beforeQuit(event())
  await tick()
  lifecycle.willQuit(event())
  await tick()
  assert.equal(lifecycle.phase, 'ready')
  assert.deepEqual(calls, ['save', 'save', 'cleanup'])
  assert.equal(logs.at(-1)?.attributes.quitAttempt, 2)
  diagnostics.finish('exited')
})

test('production adapter flushes structured Sentry logs and replays only interrupted phase metadata', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'quit-sentry-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const require = createRequire(import.meta.url)
  const Sentry: typeof import('@sentry/electron/main') = createRequire(require.resolve('@sentry/electron/main'))('@sentry/node')
  const envelopes: unknown[] = []
  Sentry.init({ dsn: 'https://public@sentry.invalid/1', defaultIntegrations: false, enableLogs: true,
    beforeSendLog: sanitizeSentryLog,
    transport: () => ({ send: async envelope => { envelopes.push(envelope); return { statusCode: 200 } }, flush: async () => true }),
  })
  t.after(() => Sentry.close(1000))
  const exports: { quitDiagnostics: QuitDiagnostics; reportInterruptedQuit(): void } = {} as typeof exports
  const source = readFileSync(new URL('../../src/main/lib/observability/quit-sentry.ts', import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  runInNewContext(code, { exports, require: (name: string) => {
    if (name === './sentry-runtime') return { withSentryMain: (callback: (sdk: typeof Sentry) => unknown) => callback(Sentry) }
    if (name === './quit-diagnostics') return { QuitDiagnostics }
    if (name === './quit-diagnostic-checkpoint') return { consumeQuitDiagnostic }
    if (name === 'electron') return { app: { getPath: () => dir }, BrowserWindow: { getAllWindows: () => [] }, webContents: { getAllWebContents: () => [] } }
    return require(name)
  } })
  const diagnostics = exports.quitDiagnostics
  diagnostics.begin('last-browser-surface')
  diagnostics.setPhase('voting')
  diagnostics.windowEvent('window-close:native-cancelled', { windowId: 7, url: 'PRIVATE', title: 'PRIVATE' })
  diagnostics.setPhase('cleaning')
  await diagnostics.step('browser-harness', async () => true)
  diagnostics.finish('forced-exit')
  await diagnostics.flush()
  assert.match(JSON.stringify(envelopes), /radius.quit.forced-exit/)
  assert.equal(JSON.parse(readFileSync(join(dir, 'quit-diagnostic.json'), 'utf8')).quitPhase, 'cleaning')
  exports.reportInterruptedQuit()
  assert.equal(existsSync(join(dir, 'quit-diagnostic.json')), false)
  diagnostics.finish('exited')
  await diagnostics.flush()
  const serialized = JSON.stringify(envelopes)
  for (const value of ['radius.quit.window', 'radius.quit.step.finished', 'radius.quit.interrupted', 'previousQuitRunId', 'previousQuitPhase']) {
    assert(serialized.includes(value), `Missing ${value} from delivered Sentry envelopes`)
  }
  assert.doesNotMatch(serialized, /PRIVATE/)
})
