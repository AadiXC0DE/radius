/* global Buffer, console, clearTimeout, process, setTimeout, URL */

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const source = path => readFileSync(new URL(`../../src/${path}`, import.meta.url), 'utf8')
const compile = code => ts.transpileModule(code, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText

function loadModule(path, mocks = {}) {
  const exports = {}
  vm.runInNewContext(compile(source(path)), {
    exports, console, setTimeout, clearTimeout, process, Buffer,
    require(name) {
      if (name in mocks) return mocks[name]
      if (name.startsWith('node:') || ['fs', 'path'].includes(name)) return require(name)
      assert.fail(`Unexpected dependency: ${name}`)
    },
  }, { filename: path })
  return exports
}

const encoding = loadModule('main/lib/encoding/safe-utf8.ts')
const tabSession = loadModule('shared/tabs/tab-session.ts')
const main = ts.createSourceFile('main.ts', source('main/index.ts'), ts.ScriptTarget.Latest, true)
function mainFunction(name) {
  const declaration = main.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)
  assert.ok(declaration, `Missing production function ${name}`)
  return compile(declaration.getText(main))
}

const oldVersion = '0.1.92-nightly.4'
const nextVersion = '0.1.92-nightly.5'
const snapshot = { version: 3, tabs: [{ id: 'tab-1', url: 'https://example.test/' }], groups: [], activeTabId: 'tab-1' }

function harness(t, { ready = false, install = 'accepted', beforeFlush } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'radius-update-restore-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let version = oldVersion
  let activeSpaceId = 'personal'
  let guarded = false
  let sdkOptions
  let prepareCount = 0
  let installCount = 0
  let current = {
    status: ready ? 'ready-to-install' : 'no-update', canInstall: ready,
    currentVersion: oldVersion, version: nextVersion, buildMetadata: {},
  }
  const app = { getVersion: () => version, getPath: () => dir }
  const window = { id: 1, isDestroyed: () => false }
  const restore = loadModule('main/features/tabs/update-restart-restore.ts', {
    electron: { app }, '@main/lib/encoding/safe-utf8': encoding, '@shared/tabs/tab-session': tabSession,
  })
  const intentPath = join(dir, 'browser-shell/update-restart-restore.json')
  const selectionPath = join(dir, 'browser-shell-spaces.json')
  const select = id => {
    activeSpaceId = id
    encoding.writeJsonAtomic(selectionPath, { version: 2, activeSpaceId: id })
  }
  const readLastActiveSpace = () => JSON.parse(readFileSync(selectionPath, 'utf8')).activeSpaceId
  select(activeSpaceId)
  const restored = []
  const context = vm.createContext({
    ...restore, readLastActiveSpace, startupDebug() {},
    BrowserWindow: { getAllWindows: () => [window] },
    profileWindowManager: { getWindowProfileId: () => activeSpaceId },
    profileIdShouldPersistBrowserState: () => true,
    profileRegistry: { getProfile: id => ({ id }) },
    profileSpaces: { isInactive: () => false },
    flushTabSessionForWindow: async () => { prepareCount++; await beforeFlush?.() },
    getTabSessionWindowId: () => `window-${activeSpaceId}`,
    readTabSessionSnapshot: () => snapshot,
    spaceRegistry: { get: id => ({ id, profileId: id }), spaceForSession: id => ({ id }) },
    resolveProfileId: () => 'personal',
    readTabSessionWindows: () => [],
    createAndRegisterManagedWindow: ({ profileId }) => restored.push(profileId),
    restoreProfileBrowserWindows: async (id, windows) => { restored.push(id); return windows.length },
  })
  for (const name of ['prepareUpdateRestartBrowserRestore', 'restoreUpdateRestartBrowserWindows', 'restoreInitialBrowserWindows']) {
    vm.runInContext(mainFunction(name), context)
  }
  const publish = patch => { current = { ...current, ...patch }; sdkOptions.onState(current); return current }
  const sdk = {
    start() {}, getState: () => current,
    async download() { return { ok: true, state: publish({ status: 'ready-to-install', canInstall: true }) } },
    install() {
      installCount++
      if (install === 'throws') throw new Error('Installer unavailable')
      if (!current.canInstall || install === 'rejected') return { ok: false, state: current, error: 'No downloaded update is ready to install.' }
      return { ok: true, state: publish({ status: 'installing', canInstall: false }) }
    },
  }
  const controller = loadModule('main/lib/updates/update-controller.ts', {
    electron: { app, BrowserWindow: { getAllWindows: () => [] }, ipcMain: { handle() {} } },
    'electron-updater': { default: { autoUpdater: {} } },
    '@sandbox-technologies/release-kit/electron': {
      createReleaseKitElectronProductUpdates(_product, options) { sdkOptions = options; return sdk },
    },
    '@shared/updates/contracts': {}, '@shared/updates/native-update-presentation': {},
    '@main/features/settings/settings-preferences-store': {},
    '@main/lib/build-metadata': { getRadiusBrowserBuildMetadata: () => ({}) },
    '@main/lib/install-id': { getInstallId: () => 'test' },
    './release-kit-product': { radiusReleaseKitProduct: {} },
    './update-progress-window': { syncUpdateProgressWindow() {} },
  })
  controller.setupBrowserShellAutoUpdater({
    beforeInstall: version => context.prepareUpdateRestartBrowserRestore(version),
    cancelInstall: restore.clearUpdateRestartRestoreIntent,
    armRestartWindowCloseGuard: () => { guarded = true; return () => { guarded = false } },
  })
  return {
    controller, restore, publish, select, intentPath, context,
    get guarded() { return guarded }, get prepareCount() { return prepareCount }, get installCount() { return installCount },
    async restart(asVersion = oldVersion) {
      version = asVersion
      restored.length = 0
      await context.restoreInitialBrowserWindows()
      return [...restored]
    },
  }
}

test('rejected install then profile switch restores the latest profile on ordinary restart', async t => {
  const h = harness(t)
  assert.equal((await h.controller.installBrowserShellUpdate()).ok, false)
  h.select('work')
  assert.deepEqual(await h.restart(), ['work'])
  assert.equal(h.prepareCount, 0, 'an unavailable update must not prepare a restart snapshot')
})

test('installer rejection after preparation cancels the restore snapshot and close guard', async t => {
  const h = harness(t, { ready: true, install: 'rejected' })
  assert.equal((await h.controller.installBrowserShellUpdate()).ok, false)
  assert.equal(existsSync(h.intentPath), false)
  assert.equal(h.guarded, false)
})

test('asynchronous install failure cancels the snapshot before a later profile switch', async t => {
  const h = harness(t, { ready: true })
  assert.equal((await h.controller.installBrowserShellUpdate()).ok, true)
  assert.equal(existsSync(h.intentPath), true)
  h.publish({ status: 'error', canInstall: true, error: 'Installer failed' })
  assert.equal(existsSync(h.intentPath), false)
  assert.equal(h.guarded, false)
  h.select('work')
  assert.deepEqual(await h.restart(), ['work'])
})

test('a thrown install error cancels the snapshot and close guard', async t => {
  const h = harness(t, { ready: true, install: 'throws' })
  await assert.rejects(h.controller.installBrowserShellUpdate(), /Installer unavailable/)
  assert.equal(existsSync(h.intentPath), false)
  assert.equal(h.guarded, false)
})

test('abandoned install cannot restore its snapshot when the app version has not changed', async t => {
  const h = harness(t, { ready: true })
  await h.controller.installBrowserShellUpdate()
  h.context.restoreProfileBrowserWindows = () => { assert.fail('Abandoned update must use ordinary startup') }
  assert.deepEqual(await h.restart(), ['personal'])
  // Startup took the ordinary branch, not the embedded update snapshot branch.
  assert.equal(h.restore.consumeUpdateRestartRestoreIntent(), null)
  assert.equal(existsSync(h.intentPath), false)
})

test('a newer selection wins even if the intended update was subsequently installed', async t => {
  const h = harness(t, { ready: true })
  await h.controller.installBrowserShellUpdate()
  h.select('work')
  assert.deepEqual(await h.restart(nextVersion), ['work'])
})

test('successful update restores the captured session once', async t => {
  const h = harness(t, { ready: true })
  await h.controller.installBrowserShellUpdate()
  // Distinguish embedded snapshot restoration from the ordinary launch path.
  h.context.readTabSessionWindows = () => { assert.fail('Valid update must use its captured snapshot') }
  assert.deepEqual(await h.restart(nextVersion), ['personal'])
  assert.equal(existsSync(h.intentPath), false)
})

test('legacy unbound snapshots cannot override the latest selected profile', async t => {
  const h = harness(t)
  encoding.writeJsonAtomic(h.intentPath, {
    version: 3, createdAt: Date.now(), windows: [{ profileId: 'personal', tabSessionWindowId: 'window-personal', snapshot }],
  })
  h.select('work')
  assert.deepEqual(await h.restart(), ['work'])
})

test('download-and-install also cancels its snapshot on failure', async t => {
  const h = harness(t, { install: 'rejected' })
  assert.equal((await h.controller.downloadBrowserShellUpdate()).ok, false)
  assert.equal(existsSync(h.intentPath), false)
})

test('an update invalidated while flushing cannot install or leave a restore snapshot', async t => {
  const h = harness(t, { ready: true, beforeFlush: () => h.publish({ status: 'error', canInstall: false }) })
  assert.equal((await h.controller.installBrowserShellUpdate()).ok, false)
  assert.equal(existsSync(h.intentPath), false)
  assert.equal(h.installCount, 0)
})

test('concurrent install requests prepare and start the update only once', async t => {
  const h = harness(t, { ready: true })
  await Promise.all([h.controller.installBrowserShellUpdate(), h.controller.installBrowserShellUpdate()])
  assert.equal(h.prepareCount, 1)
  assert.equal(h.installCount, 1)
})
