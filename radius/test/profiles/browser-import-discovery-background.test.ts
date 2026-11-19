import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

import type { DiscoverBrowserImportsResult } from '../../src/shared/profiles/contracts.ts'
import * as discoveryScope from '../../src/main/features/profiles/import/browser-import-discovery-scope.ts'
import type { DiscoveryScope } from '../../src/main/features/profiles/import/browser-import-discovery-scope.ts'

const source = readFileSync(new URL('../../src/main/features/profiles/import/browser-import-discovery-background.ts', import.meta.url), 'utf8')
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText

function harness(spawnError?: Error) {
  const telemetry: Array<{ stage: string; outcome: string; attributes: Record<string, unknown> }> = []
  let forks = 0
  let kills = 0
  let threads = 0
  let terminations = 0
  const forkArgs: string[][] = []
  const threadArgs: string[][] = []
  let timeout: (() => void) | null = null
  const workers: EventEmitter[] = []
  class ThreadWorker extends EventEmitter {
    constructor() {
      super()
      threads++
      if (spawnError) throw spawnError
    }
    async terminate() { terminations++; return 0 }
  }
  const threadInstances: ThreadWorker[] = []
  const dependencies: Record<string, unknown> = {
    '@main/lib/observability/browser-import-sentry-adapter': { captureBrowserImportFlowEvent: (stage: string, outcome: string, attributes: Record<string, unknown>) => { telemetry.push({ stage, outcome, attributes }) } },
    'node:fs': { existsSync: () => true },
    'node:path': path,
    'node:worker_threads': { Worker: class extends ThreadWorker {
      constructor(_entry: string, options: { argv: string[] }) { super(); threadInstances.push(this); threadArgs.push(options.argv) }
    } },
    './browser-import-discovery-scope.ts': discoveryScope,
    electron: { utilityProcess: { fork: (_entry: string, args: string[]) => {
      forks++
      forkArgs.push(args)
      if (spawnError) throw spawnError
      const worker = Object.assign(new EventEmitter(), { kill: () => { kills++; return true } })
      workers.push(worker)
      return worker
    } } },
  }
  const exports = {} as {
    discoverBrowserImportsInBackground: (scope?: DiscoveryScope) => Promise<DiscoverBrowserImportsResult>
    discoverBrowserImportsWithGrantedAccess: (scope?: DiscoveryScope) => Promise<DiscoverBrowserImportsResult>
  }
  runInNewContext(code, {
    exports,
    require: (name: string) => {
      // In particular, loading the synchronous scanner in the main process
      // must fail this test, even if a worker normally succeeds.
      assert.ok(name in dependencies, `Unexpected main-process dependency: ${name}`)
      return dependencies[name]
    },
    __dirname: '/test/out/main',
    console,
    setImmediate,
    setTimeout: (callback: () => void) => { timeout = callback; return 1 },
    clearTimeout: () => { timeout = null },
  })
  return {
    telemetry,
    scan: exports.discoverBrowserImportsInBackground,
    scanGranted: exports.discoverBrowserImportsWithGrantedAccess,
    /** The most recently forked utility process. */
    get worker() { return workers.at(-1)! },
    workers,
    expire: () => { assert.ok(timeout); timeout() },
    get forks() { return forks },
    forkArgs,
    threadArgs,
    get kills() { return kills },
    get thread() { return threadInstances.at(-1)! },
    get threads() { return threads },
    get terminations() { return terminations },
    get timeout() { return timeout },
  }
}

test('concurrent callers share a worker and a later retry starts a fresh worker', async () => {
  const h = harness()
  const first = h.scan()
  assert.equal(h.scan(), first)
  const result = { profiles: [], warnings: ['Chrome requires access'] }
  h.worker.emit('message', { ok: true, result })
  assert.equal(await first, result)
  assert.equal(h.kills, 1)
  assert.equal(h.timeout, null)
  const retry = h.scan()
  assert.equal(h.forks, 2)
  h.worker.emit('message', { ok: true, result })
  await retry
})

test('a scan limited to chosen sources tells its worker, and never borrows or lends a scan of other sources', async () => {
  const h = harness()
  const everything = h.scan()
  const dia = h.scan({ browsers: ['dia'] })
  assert.equal(h.scan({ browsers: ['dia'] }), dia, 'The same sources share one scan')
  assert.notEqual(dia, everything)
  const several = h.scan({ browsers: ['chrome', 'arc', 'chrome'] })
  assert.equal(h.scan({ browsers: ['arc', 'chrome'] }), several, 'Order and repeats do not start another scan')
  const granted = h.scanGranted({ browsers: ['chrome'] })
  assert.deepEqual(h.forkArgs, [[], ['--browsers=dia'], ['--browsers=arc,chrome']])
  assert.deepEqual(h.threadArgs, [['--browsers=chrome']])
  assert.deepEqual(h.forkArgs.map(discoveryScope.discoveryScopeFromArgs), [{}, { browsers: ['dia'] }, { browsers: ['arc', 'chrome'] }])

  const [everythingWorker, diaWorker, severalWorker] = h.workers
  const finished = new Set<string>()
  const scans = { everything, dia, several, granted }
  for (const [name, scan] of Object.entries(scans)) void scan.then(() => { finished.add(name) })
  const settle = () => new Promise<void>((resolve) => { setImmediate(resolve) })
  const result = (warning: string) => ({ profiles: [], warnings: [warning] })

  diaWorker.emit('message', { ok: true, result: result('dia') })
  assert.deepEqual((await dia).warnings, ['dia'])
  await settle()
  assert.deepEqual([...finished], ['dia'], 'Finishing one scan leaves the others running')
  assert.equal(h.scan(), everything, 'A finished scan does not release another scan still in flight')
  assert.equal(h.scan({ browsers: ['arc', 'chrome'] }), several)
  const diaAgain = h.scan({ browsers: ['dia'] })
  assert.notEqual(diaAgain, dia, 'A finished scan is not reused')
  assert.equal(h.forks, 4)

  severalWorker.emit('message', { ok: true, result: result('arc,chrome') })
  everythingWorker.emit('message', { ok: true, result: result('everything') })
  h.thread.emit('message', { ok: true, result: result('granted chrome') })
  h.worker.emit('message', { ok: true, result: result('dia again') })
  assert.deepEqual((await several).warnings, ['arc,chrome'])
  assert.deepEqual((await everything).warnings, ['everything'])
  assert.deepEqual((await granted).warnings, ['granted chrome'])
  assert.deepEqual((await diaAgain).warnings, ['dia again'])
})

test('the worker reads its scope from its arguments, whatever else is passed', () => {
  assert.deepEqual(discoveryScope.discoveryScopeFromArgs(['/electron', '/worker.js']), {})
  assert.deepEqual(discoveryScope.discoveryScopeFromArgs(['/electron', '--type=utility', '--browsers=dia,safari']), { browsers: ['dia', 'safari'] })
  assert.deepEqual(discoveryScope.discoveryScopeFromArgs(discoveryScope.discoveryScopeArgs({ browsers: [] })), { browsers: [] })
  const narrow = { browsers: ['dia'], skipSurfaceProbes: true }
  assert.deepEqual(discoveryScope.discoveryScopeArgs(narrow), ['--browsers=dia', '--skip-surface-probes'])
  assert.deepEqual(discoveryScope.discoveryScopeFromArgs(discoveryScope.discoveryScopeArgs(narrow)), narrow)
  assert.deepEqual(discoveryScope.discoveryScopeArgs({ skipSurfaceProbes: false }), [], 'Probing is the default and needs no argument')
})

test('a scan that skips surface probes is never shared with one that needs them', async () => {
  const h = harness()
  const probed = h.scan({ browsers: ['dia'] })
  const unprobed = h.scan({ browsers: ['dia'], skipSurfaceProbes: true })
  assert.notEqual(unprobed, probed)
  assert.equal(h.scan({ skipSurfaceProbes: true, browsers: ['dia'] }), unprobed)
  assert.deepEqual(h.forkArgs, [['--browsers=dia'], ['--browsers=dia', '--skip-surface-probes']])
  const [probedWorker, unprobedWorker] = h.workers
  unprobedWorker.emit('message', { ok: true, result: { profiles: [], warnings: ['unprobed'] } })
  probedWorker.emit('message', { ok: true, result: { profiles: [], warnings: ['probed'] } })
  assert.deepEqual((await unprobed).warnings, ['unprobed'])
  assert.deepEqual((await probed).warnings, ['probed'])
})

test('a granted scan shares the process scope in a thread and never reuses an unprivileged scan', async () => {
  const h = harness()
  const initial = h.scan()
  const granted = h.scanGranted()
  assert.equal(h.scanGranted(), granted)
  assert.equal(h.forks, 1)
  assert.equal(h.threads, 1)
  const blocked = { profiles: [], warnings: ['Chrome requires access'] }
  const allowed = { profiles: [], warnings: [] }
  h.worker.emit('message', { ok: true, result: blocked })
  h.thread.emit('message', { ok: true, result: allowed })
  assert.equal(await initial, blocked)
  assert.equal(await granted, allowed)
  assert.equal(h.terminations, 1)
  const retry = h.scanGranted()
  assert.equal(h.threads, 2)
  h.thread.emit('message', { ok: true, result: allowed })
  await retry
})

test('thread startup failure rejects without any main-thread fallback', async () => {
  const error = new Error('thread unavailable')
  const h = harness(error)
  await assert.rejects(h.scanGranted(), actual => actual === error)
  await assert.rejects(h.scanGranted(), actual => actual === error)
  assert.equal(h.threads, 2)
  assert.equal(h.forks, 0)
})

test('a granted scan handles worker errors and timeouts, and permits retry', async () => {
  const h = harness()
  const first = h.scanGranted()
  const error = new Error('thread failed')
  h.thread.emit('error', error)
  await assert.rejects(first, actual => actual === error)
  assert.equal(h.terminations, 1)
  const second = h.scanGranted()
  h.expire()
  await assert.rejects(second, /timed out/)
  assert.equal(h.terminations, 2)
  assert.equal(h.timeout, null)
})

test('spawn failure rejects without loading or invoking main-thread discovery', async () => {
  const error = new Error('utility process unavailable')
  const h = harness(error)
  await assert.rejects(h.scan(), (actual) => actual === error)
  await assert.rejects(h.scan(), (actual) => actual === error)
  assert.equal(h.forks, 2)
})

test('a wedged worker is killed and the scan can be retried', async () => {
  const h = harness()
  const first = h.scan()
  h.expire()
  await assert.rejects(first, /timed out/)
  assert.equal(h.kills, 1)
  assert.equal(h.timeout, null)
  const retry = h.scan()
  h.worker.emit('message', { ok: true, result: { profiles: [], warnings: [] } })
  await retry
  assert.equal(h.forks, 2)
})

test('a worker crash rejects promptly instead of waiting for the timeout', async () => {
  const h = harness()
  const scan = h.scan()
  h.worker.emit('exit', 1)
  await assert.rejects(scan, /exited with code 1/)
  assert.equal(h.timeout, null)
})

test('a result already queued when the worker exits is still accepted', async () => {
  const h = harness()
  const scan = h.scan()
  const result = { profiles: [], warnings: [] }
  h.worker.emit('exit', 0)
  h.worker.emit('message', { ok: true, result })
  assert.equal(await scan, result)
  assert.equal(h.timeout, null)
})


test('discovery telemetry separates worker failure kinds and emits one terminal event per scan', async () => {
  const h = harness()
  const timeout = h.scanGranted()
  h.expire()
  h.thread.emit('exit', 1)
  await assert.rejects(timeout, /timed out/)
  await new Promise(setImmediate)
  assert.deepEqual(h.telemetry.map(event => event.outcome), ['started', 'timed-out'])
  assert.equal(h.telemetry[1].attributes.accessMode, 'granted')
  assert.equal(typeof h.telemetry[1].attributes.elapsedMs, 'number')

  const crash = h.scan()
  h.worker.emit('exit', 7)
  await assert.rejects(crash, /exited/)
  assert.equal(h.telemetry.at(-1)?.outcome, 'exited')
  assert.equal(h.telemetry.at(-1)?.attributes.exitCode, 7)

  const workerFailure = h.scan()
  h.worker.emit('message', { ok: false, error: '/Users/private/Chrome/Profile 1 cannot be read' })
  await assert.rejects(workerFailure, /cannot be read/)
  assert.equal(h.telemetry.at(-1)?.outcome, 'worker-failed')
  assert.doesNotMatch(JSON.stringify(h.telemetry), /Users|private|Profile 1/)

  const spawn = harness(new Error('spawn /Users/private/worker'))
  await assert.rejects(spawn.scan(), /spawn/)
  assert.deepEqual(spawn.telemetry.map(event => event.outcome), ['started', 'spawn-failed'])
})

test('completed discovery reports counts and access requirement without profile or warning contents', async () => {
  const h = harness()
  const scan = h.scan()
  const result = { profiles: [], warnings: ['macos_chrome_data_access_required:/Users/private/Chrome'] }
  h.worker.emit('message', { ok: true, result })
  await scan
  assert.deepEqual(h.telemetry.map(event => event.outcome), ['started', 'completed'])
  assert.equal(h.telemetry[1].attributes.accessRequired, true)
  assert.equal(h.telemetry[1].attributes.warningCount, 1)
  assert.equal(h.telemetry[1].attributes.profileCount, 0)
  assert.doesNotMatch(JSON.stringify(h.telemetry), /Users|private/)
})
