import { app, BrowserWindow, session } from 'electron'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SpaceRegistry } from '../../../src/main/features/profiles/registry/space-registry'
import { createSpaceSessionRouter } from '../../../src/main/features/profiles/window-manager/space-session-store'
import { ProfileSpacesController } from '../../../src/main/features/profiles/window-manager/profile-spaces-controller'
import { preparedSpaceHasContent } from '../../../src/main/features/profiles/window-manager/prepared-space-session'
import * as store from '../../../src/main/features/tabs/tab-session-store'
import * as update from '../../../src/main/features/tabs/update-restart-restore'
import { reportTabSessionFailure } from '../../../src/main/features/tabs/tab-session-monitor'
import { upsertProfileWindowSession } from '../../../src/shared/tabs/tab-session'
import { compareTabSessionSnapshots } from '../../../src/main/features/tabs/tab-session-equivalence'
import { loadSpaceSessionRouting } from './space-session-routing-harness'

const dir = process.env.RADIUS_SESSION_TEST_DIR!
const root = process.env.RADIUS_SESSION_TEST_ROOT!
const phase = process.env.RADIUS_SESSION_TEST_PHASE!
const report: Record<string, unknown> = { phase, passed: false, electron: process.versions.electron }
const events: unknown[] = []
Object.assign(globalThis, { __sessionTestSentry: { addBreadcrumb: (data: unknown) => events.push(data), captureMessage: (message: string, data: unknown) => events.push({ message, data }) } })
app.setPath('userData', join(dir, 'owned-profile'))
app.getVersion = () => phase === 'seed' ? 'before-update' : 'after-update'
app.on('window-all-closed', () => {})
const timeout = setTimeout(() => finish(new Error('Session restore fixture timed out')), 45_000)

async function finish(error?: unknown) {
  clearTimeout(timeout)
  if (error) report.error = String(error instanceof Error ? error.stack : error)
  report.passed = !error
  report.events = events
  writeFileSync(join(dir, `${phase}.json`), JSON.stringify(report, null, 2))
  for (const window of BrowserWindow.getAllWindows()) window.destroy()
  // A normal process exit flushes the actual Profile session preferences.
  app.exit(error ? 1 : 0)
}

app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  assert.equal(process.versions.electron, process.env.RADIUS_EXPECTED_ELECTRON_VERSION)
  const profiles = ['default', 'work'].map(id => ({ id, name: id, avatar: '', partition: `persist:session-test-${id}`, createdAtMs: 1 }))
  const profileRegistry = { getProfile: (id: string) => profiles.find(p => p.id === id), getDefaultProfileId: () => 'default', markOpened() {} }
  Object.assign(globalThis, { __sessionTestProfileRegistry: profileRegistry })
  const catalog = join(dir, 'catalog.json')
  const registry = new SpaceRegistry({ profiles: () => profiles,
    load: () => existsSync(catalog) ? JSON.parse(readFileSync(catalog, 'utf8')) : null,
    save: data => writeFileSync(catalog, JSON.stringify(data)),
  })
  const research = phase === 'seed' ? registry.create({ profileId: 'work', name: 'Prepared', color: 'purple' })
    : registry.list().find(space => space.id !== space.profileId)!
  const makeSaved = (id: string, count: number, offset: number) => ({ id, updatedAt: offset,
    tabs: Array.from({ length: count }, (_, i) => ({ id: `${id}-${i}`, browserTabId: offset + i + 1,
      url: `data:text/html,<title>Session ${offset}-${i}</title>`, restoreDisposition: i === 0 ? 'immediate' : 'on-demand',
      ...(count === 99 && i < 90 ? { groupId: `group-${Math.floor(i / 6)}` } : {}),
      ...(count === 99 && i === 98 ? { pinned: true } : {}),
    })), groups: count === 99 ? Array.from({ length: 15 }, (_, i) => ({ id: `group-${i}`, name: `Group ${i}`,
      color: 'blue', collapsed: false, createdAt: 1, tabIds: Array.from({ length: 6 }, (_, j) => `${id}-${i * 6 + j}`) })) : [],
    activeTabId: `${id}-0`, ...(count === 99 ? { layout: { slots: [{ id: 'split', root: { kind: 'split', id: 'root', axis: 'horizontal', children: [
      { kind: 'leaf', id: 'left', tabId: `${id}-0` }, { kind: 'leaf', id: 'right', tabId: `${id}-1` },
    ] } }], activeSlotId: 'split', focusedCellId: 'right' } } : {}),
  })
  if (phase === 'seed') {
    const personal = [makeSaved('legacy-large', 99, 100), ...[1, 1, 1, 2, 1].map((count, i) => makeSaved(`legacy-small-${i}`, count, 1000 + i * 10))]
    const work = Array.from({ length: 5 }, (_, i) => makeSaved(registry.newWindowSessionId('work'), 1, 2000 + i * 10))
    for (const [profileId, windows, active] of [['default', personal, personal[0].id], ['work', work, work[4].id]] as const) {
      const native = session.fromPartition(profileRegistry.getProfile(profileId)!.partition)
      native.setBrowserTabSession({ version: 3, windows, lastActiveWindowId: active })
    }
    writeFileSync(join(dir, 'selection.json'), JSON.stringify('work'))
  }
  const router = createSpaceSessionRouter({ spaces: () => registry.list(), spaceForSession: (profile, id) => registry.spaceForSession(profile, id),
    readProfile: store.readTabSessionProfile, newSessionId: id => registry.newWindowSessionId(id) })
  const windows: BrowserWindow[] = [], loads = new Map<number, Promise<void>>(), windowProfiles = new Map<number, string>()
  const hosts = new Map<number, BrowserWindow>(), spaceIds = new Map<number, string>(), unpersisted = new Set<number>()
  const initialSnapshots = new Map<number, unknown>()
  const context: Record<string, unknown> = { ...store, ...update, console, startupDebug() {}, spaceRegistry: registry, reportTabSessionFailure,
    getSpaceSessionRouter: () => router, profileRegistry,
    profileWindowManager: { getWindowProfileId: (id: number) => windowProfiles.get(id), registerWindow: (profile: string, window: BrowserWindow) => windowProfiles.set(window.id, profile) },
    BrowserWindow, resolveProfileId: (id?: string) => id ?? 'default',
    readLastActiveSpace: () => JSON.parse(readFileSync(join(dir, 'selection.json'), 'utf8')),
    waitForRestoredBrowserWindowExtensions: async () => {}, profileIdShouldPersistBrowserState: () => true,
    spaceIdsByWindow: spaceIds, speculativeSpaceWindows: new Set(), unpersistedSpaceWindows: unpersisted,
    stableProfileWindowEnabled: true, getWindowContext: () => ({ mode: 'browser' }), preparedSpaceHasContent,
    withProfileNewtabOverride: () => null, refreshApplicationMenu() {},
    profileSpaceHost: (window: BrowserWindow) => hosts.get(window.id) ?? window,
    attachProfileSpacePresentation: (source: BrowserWindow, target: BrowserWindow) => {
      const host = hosts.get(source.id) ?? source
      assert.equal(target.setBrowserWindowPresentationHost(host), true)
      hosts.set(target.id, host)
    },
    createManagedWindow: (options: Record<string, any>) => {
      const profile = profileRegistry.getProfile(options.profileId)!
      const window = new BrowserWindow({ show: false, width: 800, height: 600, profilePersistentTabs: false,
        browserTabSessionWindow: options.browserTabSessionWindow,
        browserTabSessionOptions: { partition: profile.partition, maxTabs: options.browserTabSessionWindow?.tabs.length || 1 },
        webPreferences: { partition: profile.partition, contentviewTag: true, nodeIntegration: true, contextIsolation: false, sandbox: false },
      })
      windows.push(window)
      store.assignTabSessionWindowId(window.id, options.tabSessionWindowId)
      initialSnapshots.set(window.id, options.browserTabSessionWindow)
      options.beforeLoad(window)
      loads.set(window.id, window.loadURL('data:text/html,<title>Isolated session restore</title>'))
      return window
    },
    flushTabSessionForWindow: async (window: BrowserWindow) => {
      await loads.get(window.id)
      const profileId = windowProfiles.get(window.id)!, sessionId = store.getTabSessionWindowId(window.id)!
      const snapshot = store.readTabSessionSnapshot(profileId, sessionId) ?? {
        version: 3, tabs: [{ id: 'blank', url: 'radius://chat/' }], groups: [], activeTabId: 'blank',
      }
      const before = store.readTabSessionProfile(profileId)
      const ok = await window.webContents.executeJavaScript(`require('electron').ipcRenderer.invoke('browser-shell:tabs:session:save', ${JSON.stringify(snapshot)})`)
      if (!ok) {
        const expected = upsertProfileWindowSession(before, sessionId, { ...snapshot, window: { bounds: window.getNormalBounds() } }, { active: false })
        throw new Error(`Native flush failed: ${JSON.stringify(compareTabSessionSnapshots(store.readTabSessionProfile(profileId)!, expected).divergences)}`)
      }
      return ok
    },
  }
  const api = loadSpaceSessionRouting(context, join(root, 'src/main/index.ts'))
  const controller = new ProfileSpacesController<BrowserWindow>({ spaceId: window => spaceIds.get(window.id) ?? null,
    hasSpace: id => Boolean(registry.get(id)), create: (id, source) => api.createSpaceRuntime(id, source),
    ready: async window => { await loads.get(window.id) },
    present: async (source, target) => { assert.equal((hosts.get(source.id) ?? source).presentBrowserViewportSource(target), true) },
    selected: id => writeFileSync(join(dir, 'selection.json'), JSON.stringify(id)),
    collection: { ids: () => registry.list().map(space => space.id), create: (id, source) => api.createSpaceRuntime(id, source, true),
      claimed: window => api.claimSpaceSession(window), discard: window => window.destroy(), changed() {} },
  })
  context.profileSpaces = controller
  store.registerTabSessionHandlers(id => windowProfiles.get(id) ?? null, {
    shouldPersistWindow: api.shouldPersistWindowTabSession,
    shouldSkipWindowSnapshot: api.shouldSkipPreparedSpaceSnapshot,
    didPersistWindow: api.didPersistWindowTabSession,
  })
  await api.restoreInitialBrowserWindows()
  await Promise.all(windows.filter(window => !hosts.has(window.id)).map(window => controller.prepareCollection(window)))
  assert(windows.every(window => !window.isVisible()), 'All runtime verification must remain hidden')
  const large = windows.find(window => store.getTabSessionWindowId(window.id) === 'legacy-large')!
  assert(large, 'The actual main selector must supply the large session to Electron')
  assert.equal(large.getBrowserTabs().length, 99)
  assert.equal(large.getBrowserTabGroups().length, 15)
  assert.equal(large.getBrowserTabs().filter(tab => tab.pinned).length, 1)
  const nativeLayout = await large.webContents.executeJavaScript('window.webContents.getCurrentWindowSnapshot().layout')
  assert(nativeLayout.slots.some((slot: any) => slot.root.kind === 'split'), 'The native model retains the saved split')
  assert.equal(store.readTabSessionProfile('default')!.windows.find(saved => saved.id === 'legacy-large')!.layout!.slots[0].root.kind, 'split')
  assert.equal(new Set(windows.map(window => store.getTabSessionWindowId(window.id))).size, windows.length)
  report.windowCount = windows.length
  report.largeTabs = large.getBrowserTabs().length
  report.largeGroups = large.getBrowserTabGroups().length
  report.nativeSplit = true
  report.unpersistedCount = unpersisted.size
  const nativeIdsPath = join(dir, 'native-ids.json')
  const nativeIds = large.getBrowserTabs().map(tab => tab.id).sort((a, b) => a - b)
  if (phase === 'seed') writeFileSync(nativeIdsPath, JSON.stringify(nativeIds))
  else assert.deepEqual(nativeIds, JSON.parse(readFileSync(nativeIdsPath, 'utf8')), 'Native tab identities survive restart')
  if (phase === 'seed') {
    const source = hosts.get(large.id)!
    assert.equal(source, windows.filter(window => !hosts.has(window.id)).at(-1), 'Foreground legacy source gets the last-active session')
    await controller.switchTo(source, 'default')
    const prepared = windows.find(window => hosts.get(window.id) === source && spaceIds.get(window.id) === research.id)!
    const blank = { version: 3, tabs: [{ id: 'blank', url: 'radius://chat/', metadata: { radius: { tabExtras: { profileId: 'work' } } } }],
      groups: [], activeTabId: 'blank', layout: { slots: [{ id: 'slot', root: { id: 'leaf', kind: 'leaf', tabId: 'blank' } }], activeSlotId: 'slot', focusedCellId: 'leaf' } }
    assert.equal(await prepared.webContents.executeJavaScript(`require('electron').ipcRenderer.invoke('browser-shell:tabs:session:save', ${JSON.stringify(blank)})`), true)
    assert.equal(store.readTabSessionSnapshot('work', store.getTabSessionWindowId(prepared.id)), null)
    const browserTabId = await prepared.webContents.executeJavaScript(`(() => { window.webContents.createTab({url:'data:text/html,<title>Background work</title>',partition:${JSON.stringify(profiles[1].partition)},active:true}); return window.webContents.getCurrentWindowSnapshot().ids[0]; })()`)
    const changed = { ...blank, tabs: [{ id: 'background', browserTabId, url: 'data:text/html,<title>Background work</title>', restoreDisposition: 'immediate' }], activeTabId: 'background', layout: undefined }
    assert.equal(await prepared.webContents.executeJavaScript(`require('electron').ipcRenderer.invoke('browser-shell:tabs:session:save', ${JSON.stringify(changed)})`), true)
    assert.equal(store.readTabSessionSnapshot('work', store.getTabSessionWindowId(prepared.id))!.tabs.length, 1)
    writeFileSync(join(dir, 'background-session.json'), JSON.stringify(store.getTabSessionWindowId(prepared.id)))
    await api.prepareUpdateRestartBrowserRestore('after-update')
    const intent = JSON.parse(readFileSync(join(dir, 'owned-profile/browser-shell/update-restart-restore.json'), 'utf8'))
    assert.equal(intent.windows.length, 5, 'Only logical surfaces become visible update roots')
    assert(intent.windows.some((entry: any) => entry.tabSessionWindowId === 'legacy-large'))
    report.updateRoots = intent.windows.length
    report.backgroundPromotion = true
  } else {
    assert(!existsSync(join(dir, 'owned-profile/browser-shell/update-restart-restore.json')), 'The update intent is consumed once')
    const backgroundId = JSON.parse(readFileSync(join(dir, 'background-session.json'), 'utf8'))
    const background = windows.find(window => store.getTabSessionWindowId(window.id) === backgroundId)!
    assert(background)
    assert.equal(background.getBrowserTabs().length, 1)
    const owner = hosts.get(background.id) ?? background
    assert.equal(controller.activeWindowFor(owner), large, 'Background work stays attached to its original logical surface')
    report.backgroundRestored = true
  }
  for (const profile of profiles) await session.fromPartition(profile.partition).cookies.flushStore()
}).then(() => finish(), finish)
