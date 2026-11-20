import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { RadiusProcess } from '../lib/isolated-restore-radius-app.mjs'

// Execute the actual harness-generated expressions without starting Electron,
// opening an inspector socket, or invoking the fixture/display environment.
function fixture(options = {}) {
  const state = { loaded: true, cached: true, filename: 'electron',
    resolution: 'electron', throwResolve: false, appReady: true, ...options }
  const counters = { requireCreation: 0, loads: 0, exportsReads: 0,
    resolutions: 0, windowReads: 0, bodyRuns: 0 }
  const cachedModule = { id: 'electron', filename: state.filename, loaded: state.loaded }
  Object.defineProperty(cachedModule, 'exports', { get() {
    counters.exportsReads++
    throw Error('Readiness detection must not touch lazy exports')
  } })
  const electron = { app: {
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
      return name => {
        assert.equal(name, 'electron')
        counters.loads++
        if (state.resolution !== 'electron' || !state.cached || !state.loaded ||
          state.filename !== 'electron') throw Error('Unsafe early Electron load')
        return electron
      }
    },
  }
  const app = new RadiusProcess({})
  app.evaluate = expression => vm.runInNewContext(expression, {
    process: { cwd: () => '/isolated-restore-fixture',
      getBuiltinModule(name) { assert.equal(name, 'module'); return Module } },
  })
  return { app, counters, state }
}

for (const [name, options] of [
  ['missing builtin cache entry', { cached: false }],
  ['cache entry still loading', { loaded: false }],
  ['npm package cached instead of builtin', { filename: '/node_modules/electron/index.js' }],
  ['cache registered before alias', { resolution: '/node_modules/electron/index.js' }],
  ['resolver throws before registration', { throwResolve: true }],
]) test(`restore inspector blocks Electron loading: ${name}`, async () => {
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
