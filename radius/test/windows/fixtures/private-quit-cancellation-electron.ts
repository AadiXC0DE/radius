import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import vm from 'node:vm'
import { app, BrowserWindow, screen } from 'electron'
import radiusPackage from '../../../package.json'
import { AppQuitLifecycle, observeWindowQuitCancellation } from '../../../src/main/windows/app-quit-lifecycle'
import { AppQuitPresentation } from '../../../src/main/windows/app-quit-presentation'
import { flushBrowserSessionsBeforeQuit } from '../../../src/main/windows/browser-session-quit'

declare const __W01_QUIT_PRODUCTION_SOURCE__: string
const dir = process.env.RADIUS_QUIT_TEST_DIR ?? ''
const report = { passed: false, error: '', version: process.versions.electron,
  confirmation: 0, preparation: 0, storageFlush: 0, cleanup: 0, cancellations: 0,
  afterVeto: { phase: '', requested: true }, nativeVeto: false,
  privateSurvived: false, privateObserverCount: 0, ordinary: [] as number[],
  flushed: [] as { windowId: number, tabs: number[] }[], displays: [] as unknown[] }
// Progress on stdout, so a hang shows the last stage reached.
const stage = (name: string) => console.log(`[private-quit-fixture] ${name}`)
const save = () => writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
const fail = (error: unknown) => { report.error = String(error instanceof Error ? error.stack : error); save(); app.exit(1) }
app.setPath('userData', join(dir, 'profile'))
app.on('window-all-closed', () => {})
const deadline = setTimeout(() => fail(new Error('Native private quit validation timed out')), 25_000)

app.whenReady().then(async () => {
  assert.equal(process.versions.electron, radiusPackage.devDependencies['@sandbox-technologies/electron'])
  app.setActivationPolicy('accessory')
  const profiles = new Map<number, string>(), spaces = new Map<number, string>()
  const ready = new Map<number, Promise<void>>()
  let ordinal = 0
  const presentation = new AppQuitPresentation<BrowserWindow>()
  function displayBounds() {
    const id = Number(process.env.CODEX_VIRTUAL_DISPLAY_ID)
    const observed = JSON.parse(execFileSync(process.env.RADIUS_QUIT_DISPLAY_INSPECTOR ?? '',
      ['--inspect-display', String(id)], { encoding: 'utf8' }))
    const display = screen.getAllDisplays().find(candidate => candidate.id === id)
    assert(display)
    assert.notEqual(screen.getPrimaryDisplay().id, id)
    assert.deepEqual(display.bounds, observed.bounds, 'Reject stale AppKit/Electron display topology')
    report.displays.push(observed)
    return display.bounds
  }
  const context = vm.createContext({
    app, BrowserWindow, queueMicrotask, observeWindowQuitCancellation, process,
    appQuitRequested: false, updateRestartWindowCloseGuarded: false, startupNativeNuxInProgress: false,
    deletingSpaceIds: new Set(), changingSpaceProfileIds: new Set(), spaceIdsByWindow: spaces,
    profileSpaceHost: (window: BrowserWindow) => window,
    profileSpaces: { activeWindowFor: (window: BrowserWindow) => window,
      activate: () => assert.fail('Private veto must not enter the Space controller') },
    profileWindowManager: { getWindowProfileId: (id: number) => profiles.get(id),
      registerWindow: (id: string, window: BrowserWindow) => profiles.set(window.id, id) },
    profileRegistry: { getProfile: (id: string) => ({ id, partition: `persist:${id}` }) },
    resolveProfileId: (id: string) => id ?? 'ordinary',
    createBrowserWindow: (options: { profileId: string, beforeLoad(window: BrowserWindow): void }) => {
      const bounds = displayBounds(), name = `${options.profileId}-${++ordinal}`
      const window = new BrowserWindow({ show: false, x: bounds.x + 40, y: bounds.y + 40, width: 640, height: 480,
        webPreferences: { partition: `${name}-shell`, contentviewTag: true, nodeIntegration: true, contextIsolation: false },
        browserTabSessionOptions: { partition: `${name}-guest`, maxTabs: 2 },
        browserTabSessionWindow: { id: name, updatedAt: Date.now(), groups: [], activeTabId: `${name}-1`, tabs: [1, 2].map(i => ({
          id: `${name}-${i}`, url: 'data:text/html,<input id=draft value=retained-private-draft>',
        })) },
      })
      const actual = window.getBounds()
      assert(actual.x >= bounds.x && actual.y >= bounds.y && actual.x + actual.width <= bounds.x + bounds.width &&
        actual.y + actual.height <= bounds.y + bounds.height)
      assert.equal(window.isVisible(), false)
      window.on('show', () => fail(new Error('This native fixture must remain hidden')))
      options.beforeLoad(window)
      profiles.set(window.id, options.profileId)
      if (!options.profileId.startsWith('private')) spaces.set(window.id, `space-${window.id}`)
      ready.set(window.id, window.loadURL('data:text/html,<title>Private quit fixture shell</title>'))
      return window
    },
    registerPrivateBrowsingWindow() {}, installBrowserShellWindowOpenRouting() {}, installProfileSurfaceCloseHandler() {},
    startupDebug() {}, startupWindowLifecycleSummary() {}, startupWindowLifecycleSnapshot() {}, refreshApplicationMenu() {},
    cancelBrowserShellUpdateRestart: () => assert.fail('No update is running'),
    showWindowRespectingActivationMode: () => assert.fail('No fixture window may be shown'),
    flushBrowserSessionsBeforeQuit,
    shouldPersistWindowTabSession: (window: BrowserWindow) => spaces.has(window.id),
    profileIdShouldPersistBrowserState: (id: string) => !id.startsWith('private'),
    flushTabSessionForWindow: async (window: BrowserWindow) => {
      report.flushed.push({ windowId: window.id, tabs: window.getBrowserTabs().map(tab => tab.id) })
      return true
    },
    flushSessionsStorage: () => { report.storageFlush++ }, liveWindowSessions: () => [],
    reportTabSessionFailure: () => assert.fail('Unexpected flush failure'), console,
  })
  const lifecycle = new AppQuitLifecycle({
    confirm: async () => { report.confirmation++; return true },
    prepare: async () => { report.preparation++; await context.prepareAppQuit() },
    closingWindows: () => presentation.begin(BrowserWindow.getAllWindows()),
    cleanup: async () => { assert.equal(BrowserWindow.getAllWindows().length, 0); report.cleanup++ },
    requested: () => { context.appQuitRequested = true },
    cancelled: () => { report.cancellations++; context.appQuitRequested = false; presentation.cancel() },
    requestQuit: () => app.quit(), failed: fail,
  })
  context.appQuitLifecycle = lifecycle
  vm.runInContext(__W01_QUIT_PRODUCTION_SOURCE__, context)
  stage('production hooks installed')
  app.on('before-quit', event => lifecycle.beforeQuit(event))
  app.on('will-quit', event => {
    lifecycle.willQuit(event)
    if (lifecycle.phase !== 'ready') return
    report.passed = report.nativeVeto && report.privateSurvived && report.afterVeto.phase === 'idle' &&
      !report.afterVeto.requested && report.confirmation === 2 && report.preparation === 2 &&
      report.storageFlush === 2 && report.cleanup === 1 && report.privateObserverCount === 1 &&
      report.flushed.length === 2 && report.flushed.every(row => report.ordinary.includes(row.windowId) && row.tabs.length === 2)
    clearTimeout(deadline)
    save()
  })
  const privateWindow = context.createPrivateBrowsingWindowForProfile({ id: 'private-fixture', partition: 'private-fixture' }) as BrowserWindow
  report.privateObserverCount = privateWindow.listenerCount('browser-window-close-cancelled')
  stage('private window created')
  await ready.get(privateWindow.id)
  for (let i = 0; i < 100 && !privateWindow.getBrowserTabs()[0]?.webContents; i++) await delay(20)
  const tab = privateWindow.getBrowserTabs()[0]
  assert(tab?.webContents)
  const handleId = (tab as typeof tab & { webContentsHandleId?: number }).webContentsHandleId
  assert.equal(typeof handleId, 'number', 'Exact fork must expose the native guest handle')
  await privateWindow.webContents.executeJavaScript(`(async () => {
    window.allowClose = false;
    const handle = window.webContents.fromId(${handleId}, {adopt:true});
    handle.addEventListener('prompt-request', event => {
      if (event.kind === 'js-beforeunload') event.respond({accept:window.allowClose});
    });
    window.handle = handle; await handle.whenReady();
  })()`)
  await tab.webContents.executeJavaScript('window.onbeforeunload = () => false; void 0')
  const veto = new Promise<void>(resolve => privateWindow.once('browser-window-close-cancelled', () => {
    report.nativeVeto = true; resolve()
  }))
  stage('guest beforeunload armed; closing private window')
  privateWindow.close()
  await veto
  stage('native veto received')
  await delay(80)
  report.afterVeto = { phase: lifecycle.phase, requested: context.appQuitRequested }
  report.privateSurvived = !privateWindow.isDestroyed() &&
    await tab.webContents.executeJavaScript('document.querySelector("#draft").value') === 'retained-private-draft'
  assert.equal(report.cleanup, 0)
  for (let i = 0; i < 2; i++) {
    const window = context.createManagedWindow({ profileId: 'ordinary' }) as BrowserWindow
    report.ordinary.push(window.id)
    await ready.get(window.id)
  }
  save()
  stage('ordinary windows ready; quitting')
  await privateWindow.webContents.executeJavaScript('window.allowClose = true')
  app.quit()
}).catch(fail)
