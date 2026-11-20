import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { AppQuitLifecycle, observeWindowQuitCancellation } from '../../src/main/windows/app-quit-lifecycle'
import { AppQuitPresentation } from '../../src/main/windows/app-quit-presentation'
import { flushBrowserSessionsBeforeQuit } from '../../src/main/windows/browser-session-quit'

const source = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
const tree = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true)
const names = new Set(['installLastBrowserSurfaceCloseHandler', 'installWindowQuitCancellationHandler',
  'createManagedWindow', 'createPrivateBrowsingWindowForProfile', 'prepareAppQuit'])
const declarations = tree.statements.filter(node => ts.isFunctionDeclaration(node) && names.has(node.name?.text ?? ''))
const registration = tree.statements.find(node => ts.isExpressionStatement(node) &&
  node.getText(tree).startsWith("app.on('browser-window-created'"))
assert(registration)
const code = ts.transpileModule([...declarations, registration].map(node => node.getText(tree)).join('\n'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText
const tick = async () => {
  await new Promise<void>(resolve => setImmediate(resolve))
  await new Promise<void>(resolve => setImmediate(resolve))
}
const closeEvent = () => ({ defaultPrevented: false, preventDefault() { this.defaultPrevented = true } })

function fixture() {
  const windows: TestWindow[] = []
  const profiles = new Map<number, string>()
  const spaces = new Map<number, string>()
  const flushed: number[] = [], activated: number[] = [], shown: number[] = []
  const counts = { confirmation: 0, preparation: 0, storageFlush: 0, cleanup: 0, cancelled: 0, nativeQuit: 0, updateCancelled: 0 }
  const app = new EventEmitter() as EventEmitter & { quit(): void }
  class TestWindow extends EventEmitter {
    id = windows.length + 1
    webContents = Object.assign(new EventEmitter(), { id: this.id, isDestroyed: () => this.destroyed })
    destroyed = false
    visible = false
    constructor() { super(); windows.push(this); app.emit('browser-window-created', {}, this) }
    isDestroyed() { return this.destroyed }
    isVisible() { return this.visible }
    isMinimized() { return false }
    hide() { this.visible = false }
    showInactive() { this.visible = true }
  }
  const presentation = new AppQuitPresentation<TestWindow>()
  const context = vm.createContext({
    app, queueMicrotask, observeWindowQuitCancellation,
    appQuitRequested: false, updateRestartWindowCloseGuarded: false, startupNativeNuxInProgress: false,
    deletingSpaceIds: new Set(), changingSpaceProfileIds: new Set(), spaceIdsByWindow: spaces,
    BrowserWindow: { getAllWindows: () => windows.filter(window => !window.destroyed) },
    profileSpaceHost: (window: TestWindow) => window,
    profileSpaces: { activeWindowFor: (window: TestWindow) => window,
      activate: (window: TestWindow) => { activated.push(window.id); return [] } },
    profileWindowManager: { getWindowProfileId: (id: number) => profiles.get(id),
      registerWindow: (id: string, window: TestWindow) => profiles.set(window.id, id) },
    profileRegistry: { getProfile: (id: string) => ({ id, partition: `persist:${id}` }) },
    resolveProfileId: (id: string) => id ?? 'ordinary',
    createBrowserWindow: (options: { profileId: string, beforeLoad(window: TestWindow): void }) => {
      const window = new TestWindow()
      options.beforeLoad(window)
      profiles.set(window.id, options.profileId)
      if (!options.profileId.startsWith('private')) spaces.set(window.id, `space-${window.id}`)
      return window
    },
    registerPrivateBrowsingWindow() {}, installBrowserShellWindowOpenRouting() {}, installProfileSurfaceCloseHandler() {},
    startupDebug() {}, startupWindowLifecycleSummary() {}, startupWindowLifecycleSnapshot() {}, refreshApplicationMenu() {},
    cancelBrowserShellUpdateRestart: () => { counts.updateCancelled++; context.updateRestartWindowCloseGuarded = false },
    showWindowRespectingActivationMode: (window: TestWindow) => { shown.push(window.id); window.showInactive() },
    flushBrowserSessionsBeforeQuit,
    shouldPersistWindowTabSession: (window: TestWindow) => spaces.has(window.id),
    profileIdShouldPersistBrowserState: (id: string) => !id.startsWith('private'),
    flushTabSessionForWindow: async (window: TestWindow) => { flushed.push(window.id); return true },
    flushSessionsStorage: () => { counts.storageFlush++ }, liveWindowSessions: () => [],
    reportTabSessionFailure: () => assert.fail('Unexpected flush failure'), console,
  })
  const lifecycle = new AppQuitLifecycle({
    confirm: async () => { counts.confirmation++; return true },
    prepare: async () => { counts.preparation++; await context.prepareAppQuit() },
    closingWindows: () => presentation.begin(windows),
    cleanup: async () => { counts.cleanup++ },
    requested: () => { context.appQuitRequested = true },
    cancelled: () => { counts.cancelled++; context.appQuitRequested = false; presentation.cancel() },
    requestQuit: () => app.quit(), failed: error => assert.fail(String(error)),
  })
  context.appQuitLifecycle = lifecycle
  app.quit = () => {
    const event = closeEvent()
    lifecycle.beforeQuit(event)
    if (!event.defaultPrevented) counts.nativeQuit++
  }
  vm.runInContext(code, context)
  return { app, lifecycle, counts, windows, context, flushed, activated, shown,
    privateWindow: () => context.createPrivateBrowsingWindowForProfile({ id: 'private-fixture', partition: 'private-fixture' }) as TestWindow,
    ordinaryWindow: () => context.createManagedWindow({ profileId: 'ordinary' }) as TestWindow,
    utilityWindow: () => new TestWindow(),
  }
}

for (const ordinarySpaces of [1, 4]) test(`private native veto resets quit; retry flushes ${ordinarySpaces} newly opened ordinary Spaces`, async () => {
  const f = fixture()
  const privateWindow = f.privateWindow()
  privateWindow.emit('close', closeEvent())
  await tick()
  assert.equal(f.lifecycle.phase, 'voting', 'Intercepted last-close must reach native voting, not cancel itself')
  assert.equal(f.context.appQuitRequested, true)
  assert.equal(f.counts.preparation, 1)
  assert.deepEqual(f.flushed, [], 'Private browsing must not acquire persistence')
  privateWindow.emit('browser-window-close-cancelled')
  await tick()
  assert.equal(f.lifecycle.phase, 'idle')
  assert.equal(f.context.appQuitRequested, false)
  assert.equal(f.counts.cancelled, 1)
  assert.equal(f.counts.cleanup, 0)
  assert.deepEqual(f.activated, [], 'Private windows do not belong to the Space controller')
  assert.deepEqual(f.shown, [], 'A previously hidden private window must stay hidden')
  const ordinary = Array.from({ length: ordinarySpaces }, () => f.ordinaryWindow())
  f.app.quit()
  await tick()
  assert.equal(f.counts.confirmation, 2)
  assert.equal(f.counts.preparation, 2)
  assert.equal(f.counts.storageFlush, 2)
  assert.deepEqual(f.flushed, ordinary.map(window => window.id))
  assert.equal(f.lifecycle.phase, 'voting')
})

test('all constructors install one cancellation observer and release it on close', () => {
  const f = fixture()
  for (const window of [f.privateWindow(), f.ordinaryWindow(), f.utilityWindow()]) {
    assert.equal(window.listenerCount('browser-window-close-cancelled'), 1)
    assert.equal(window.webContents.listenerCount('will-prevent-unload'), 1)
    window.destroyed = true
    window.emit('closed')
    assert.equal(window.listenerCount('browser-window-close-cancelled'), 0)
    assert.equal(window.webContents.listenerCount('will-prevent-unload'), 0)
  }
})

test('a visible private window is restored by quit presentation without a Space activation', async () => {
  const f = fixture()
  const window = f.privateWindow()
  window.visible = true
  window.emit('close', closeEvent())
  await tick()
  assert.equal(window.visible, false)
  window.emit('browser-window-close-cancelled')
  await tick()
  assert.equal(window.visible, true)
  assert.equal(f.lifecycle.phase, 'idle')
  assert.equal(f.context.appQuitRequested, false)
  assert.deepEqual(f.activated, [])
  assert.deepEqual(f.shown, [])
})

test('ordinary multiwindow close remains ordinary; a quit veto still recovers the managed Space', async () => {
  const f = fixture()
  const first = f.ordinaryWindow(), second = f.ordinaryWindow()
  const close = closeEvent()
  first.emit('close', close)
  await tick()
  assert.equal(close.defaultPrevented, false)
  assert.equal(f.counts.preparation, 0)
  f.app.quit()
  await tick()
  second.emit('browser-window-close-cancelled')
  await tick()
  assert.equal(f.context.appQuitRequested, false)
  assert.equal(f.lifecycle.phase, 'idle')
  assert.deepEqual(f.activated, [second.id])
  assert.deepEqual(f.shown, [second.id])
  assert.equal(f.counts.cancelled, 1, 'Managed windows must not retain a duplicate observer')
})

test('private shell veto and update-restart veto reset lifecycle without creating a Space', async () => {
  const f = fixture()
  const window = f.privateWindow()
  f.app.quit()
  await tick()
  window.webContents.emit('will-prevent-unload', closeEvent())
  await tick()
  assert.equal(f.lifecycle.phase, 'idle')
  f.context.updateRestartWindowCloseGuarded = true
  window.emit('browser-window-close-cancelled')
  await tick()
  assert.equal(f.counts.updateCancelled, 1)
  assert.equal(f.context.updateRestartWindowCloseGuarded, false)
  assert.deepEqual(f.activated, [])
})
