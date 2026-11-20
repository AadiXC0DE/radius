/* global structuredClone */
import assert from 'node:assert/strict'
import test from 'node:test'
import { PassThrough } from 'node:stream'
import vm from 'node:vm'
import { RadiusProcess, assertStableDisplayTopology } from './space-deletion-radius-e2e.test.mjs'

// Execute the actual harness-generated expressions without starting Electron,
// opening an inspector socket, or invoking the fixture/display environment.
function fixture(options = {}) {
  const state = { id: 'electron', loaded: true, cached: true, filename: 'electron',
    resolution: 'electron', throwResolve: false, appReady: true, ...options }
  const counters = { requireCreation: 0, loads: 0, exportsReads: 0,
    resolutions: 0, windowReads: 0, bodyRuns: 0 }
  const cachedModule = { id: state.id, filename: state.filename, loaded: state.loaded }
  Object.defineProperty(cachedModule, 'exports', { get() {
    counters.exportsReads++
    throw Error('Readiness detection must not touch lazy exports')
  } })
  const electron = { screen: { getAllDisplays: () => state.displays ?? [] }, app: {
    isReady: () => state.appReady,
    getVersion: () => { counters.bodyRuns++; return 'isolated-restore-fixture' },
  } }
  Object.defineProperty(electron, 'BrowserWindow', { get() {
    counters.windowReads++
    throw Error('BrowserWindow was touched before app readiness')
  } })
  const Module = {
    _cache: state.cached ? { electron: cachedModule } : {},
    _resolveFilename(name) {
      assert.equal(name, 'electron')
      counters.resolutions++
      if (state.throwResolve) throw Error('Alias not installed')
      return state.resolution
    },
    createRequire() {
      counters.requireCreation++
      const require = name => {
        assert.equal(name, 'electron')
        counters.loads++
        if (state.resolution !== 'electron' || !state.cached || !state.loaded ||
          state.filename !== 'electron') throw Error('Unsafe early Electron load')
        return electron
      }
      require.resolve = name => Module._resolveFilename(name)
      return require
    },
  }
  const app = new RadiusProcess({})
  // Test the generated expression after host-side startup has been observed.
  app.child = { pid: 42 }
  app.startupPid = 42
  app.launcherReady = true
  app.evaluate = expression => vm.runInNewContext(expression, {
    process: { cwd: () => '/isolated-restore-fixture',
      getBuiltinModule(name) { assert.equal(name, 'module'); return Module } },
  })
  return { app, counters, state, cachedModule }
}

for (const [name, options] of [
  ['missing builtin cache entry', { cached: false }],
  ['cache entry belongs to a different module', { id: 'not-electron' }],
  ['cache entry still loading', { loaded: false }],
  ['npm package cached instead of builtin', { filename: '/node_modules/electron/index.js' }],
  ['cache registered before alias', { resolution: '/node_modules/electron/index.js' }],
  ['resolver throws before registration', { throwResolve: true }],
]) test(`space-deletion inspector blocks Electron loading: ${name}`, async () => {
  const { app, counters } = fixture(options)
  await assert.rejects(app.main('return e.app.getVersion()'), /Radius main bootstrap pending/)
  assert.equal(counters.requireCreation, 0)
  assert.equal(counters.loads, 0)
  assert.equal(counters.exportsReads, 0)
  assert.equal(counters.windowReads, 0)
  assert.equal(counters.bodyRuns, 0)
})

test('earliest inspector without builtin-module API stays pending', async () => {
  const app = new RadiusProcess({})
  app.child = { pid: 42 }
  app.startupPid = 42
  app.launcherReady = true
  app.evaluate = expression => vm.runInNewContext(expression, { process: {} })
  await assert.rejects(app.main('return true'), /Radius main bootstrap pending/)
})

test('first shells poll cannot execute the npm Electron entry point', async () => {
  const { app, counters } = fixture({ resolution: '/node_modules/electron/index.js' })
  await assert.rejects(app.shells(), /Radius main bootstrap pending/)
  assert.equal(counters.loads, 0)
  assert.equal(counters.exportsReads, 0)
  assert.equal(counters.windowReads, 0)
})

test('ready bootstrap permits exactly one requested Electron load and body', async () => {
  const { app, counters } = fixture()
  assert.equal(await app.main('return e.app.getVersion()'), 'isolated-restore-fixture')
  assert.equal(counters.requireCreation, 1)
  assert.equal(counters.loads, 1)
  assert.equal(counters.exportsReads, 0)
  assert.equal(counters.bodyRuns, 1)
})

test('alias and app readiness are rechecked without touching BrowserWindow early', async () => {
  const { app, counters, state } = fixture({
    resolution: '/node_modules/electron/index.js', appReady: false,
  })
  await assert.rejects(app.main('return e.app.getVersion()'), /Radius main bootstrap pending/)
  assert.equal(counters.loads, 0)
  state.resolution = 'electron'
  await assert.rejects(app.shells(), /Electron app readiness pending/)
  assert.equal(counters.loads, 1)
  assert.equal(counters.windowReads, 0)
  assert.equal(counters.bodyRuns, 0)
  state.appReady = true
  assert.equal(await app.main('return e.app.getVersion()'), 'isolated-restore-fixture')
  assert.equal(counters.loads, 2)
  assert.equal(counters.exportsReads, 0)
  assert.equal(counters.bodyRuns, 1)
})

test('partial cache completion is rechecked before the next generated request', async () => {
  const { app, counters, state, cachedModule } = fixture({ loaded: false })
  await assert.rejects(app.main('return e.app.getVersion()'), /Radius main bootstrap pending/)
  assert.equal(counters.requireCreation, 0)
  assert.equal(counters.exportsReads, 0)
  state.loaded = true
  cachedModule.loaded = true
  assert.equal(await app.main('return e.app.getVersion()'), 'isolated-restore-fixture')
  assert.equal(counters.requireCreation, 1)
  assert.equal(counters.loads, 1)
  assert.equal(counters.bodyRuns, 1)
})

function startupLine(event, pid = 42, appReady = true) {
  return '[browser-shell:startup] ' + JSON.stringify({ event, pid, appReady })
}

function ownedChild(pid = 42) {
  return { pid, stdout: new PassThrough(), stderr: new PassThrough() }
}

test('all main entry points wait without opening the inspector before owned startup signals', async () => {
  const app = new RadiusProcess({})
  let evaluations = 0
  app.evaluate = () => { evaluations++; return Promise.resolve(true) }
  for (const request of [
    () => app.main('return true'),
    () => app.shells(),
    () => app.renderer(1, 'true'),
  ]) await assert.rejects(request(), /Radius main bootstrap pending/)
  assert.equal(evaluations, 0)
})

test('owned startup requires ordered import and strictly app-ready signals from the exact PID', async () => {
  const app = new RadiusProcess({})
  app.child = ownedChild()
  app.observeStartupOutput()
  let evaluations = 0
  app.evaluate = () => { evaluations++; return Promise.resolve(true) }
  const pending = [
    startupLine('main:nux-browser-import-discovery:start'),
    startupLine('main:module-loaded', 99),
    startupLine('main:nux-browser-import-discovery:start'),
    startupLine('main:module-loaded'),
    startupLine('main:nux-browser-import-discovery:start', 42, false),
    startupLine('main:nux-browser-import-discovery:start', 42, 'true'),
    startupLine('main:nux-browser-import-discovery:start', 99),
    '[browser-shell:startup] invalid',
    '[browser-shell:startup] null',
    'unrelated ' + startupLine('main:nux-browser-import-discovery:start'),
  ]
  for (const line of pending) {
    app.observeStartupLine(line)
    await assert.rejects(app.main('return true'), /Radius main bootstrap pending/)
    assert.equal(evaluations, 0)
  }
  app.observeStartupLine(startupLine('main:nux-browser-import-discovery:start'))
  assert.equal(await app.main('return true'), true)
  assert.equal(evaluations, 1)
  app.child.stdout.end()
  app.child.stderr.end()
})

test('unowned or absent child PIDs cannot establish readiness', async () => {
  const app = new RadiusProcess({})
  app.evaluate = () => { throw Error('Inspector must stay untouched') }
  for (const pid of [undefined, null, 0, '42', 99]) {
    app.observeStartupLine(startupLine('main:module-loaded', pid))
    app.observeStartupLine(startupLine('main:nux-browser-import-discovery:start', pid))
  }
  await assert.rejects(app.main('return true'), /Radius main bootstrap pending/)
})

test('actual stdout/stderr observers buffer split lines independently before permitting main', async () => {
  const app = new RadiusProcess({})
  app.child = ownedChild()
  app.observeStartupOutput()
  app.evaluate = () => Promise.resolve('ready')
  const loaded = startupLine('main:module-loaded')
  app.child.stdout.write(loaded.slice(0, 24))
  app.child.stderr.write(loaded.slice(24) + '\n')
  app.child.stderr.write(startupLine('main:nux-browser-import-discovery:start') + '\n')
  await assert.rejects(app.main('return true'), /Radius main bootstrap pending/)
  app.child.stdout.write(loaded.slice(24) + '\n')
  const ready = startupLine('main:nux-browser-import-discovery:start')
  app.child.stderr.write(ready.slice(0, 30))
  await assert.rejects(app.main('return true'), /Radius main bootstrap pending/)
  app.child.stderr.write(ready.slice(30))
  await assert.rejects(app.main('return true'), /Radius main bootstrap pending/)
  app.child.stderr.write('\r\n')
  assert.equal(await app.main('return true'), 'ready')
  app.child.stdout.end()
  app.child.stderr.end()
})

test('new child startup resets readiness and stale child output cannot unlock it', async () => {
  const app = new RadiusProcess({})
  const old = ownedChild()
  app.child = old
  app.observeStartupOutput()
  app.evaluate = () => Promise.resolve(true)
  old.stdout.write(startupLine('main:module-loaded') + '\n')
  old.stderr.write(startupLine('main:nux-browser-import-discovery:start') + '\n')
  assert.equal(await app.main('return true'), true)
  app.child = ownedChild(43)
  await assert.rejects(app.main('return true'), /Radius main bootstrap pending/)
  app.observeStartupOutput()
  old.stdout.write(startupLine('main:module-loaded', 43) + '\n')
  old.stderr.write(startupLine('main:nux-browser-import-discovery:start', 43) + '\n')
  await assert.rejects(app.main('return true'), /Radius main bootstrap pending/)
  app.child.stdout.write(startupLine('main:module-loaded', 43) + '\n')
  app.child.stderr.write(startupLine('main:nux-browser-import-discovery:start', 43) + '\n')
  assert.equal(await app.main('return true'), true)
  for (const child of [old, app.child]) {
    child.stdout.end()
    child.stderr.end()
  }
})


test('actual topology request canonicalizes display identity, bounds and scale', async () => {
  const displays = [
    { id: 9, bounds: { x: 5390, y: 30, width: 1920, height: 1080 }, scaleFactor: 2, rotation: 0 },
    { id: 2, bounds: { x: 0, y: 0, width: 3440, height: 1440 }, scaleFactor: 1, rotation: 0 },
  ]
  const { app, counters } = fixture({ displays })
  const actual = JSON.parse(JSON.stringify(await app.displayTopology()))
  assert.deepEqual(actual, [displays[1], displays[0]])
  assert.equal(counters.loads, 1)
})

test('unchanged display topology is accepted without weakening host bounds checks', () => {
  const before = [{ id: 9, bounds: { x: 5390, y: 30, width: 1920, height: 1080 }, scaleFactor: 2, rotation: 0 }]
  assert.doesNotThrow(() => assertStableDisplayTopology(before, structuredClone(before)))
})

test('display origin changes fail distinctly rather than accepting moved host bounds', () => {
  const before = [{ id: 9, bounds: { x: 5390, y: 30, width: 1920, height: 1080 }, scaleFactor: 2, rotation: 0 }]
  const after = structuredClone(before)
  after[0].bounds.x = 1950
  assert.throws(() => assertStableDisplayTopology(before, after), /Display topology changed during Space deletion/)
})

