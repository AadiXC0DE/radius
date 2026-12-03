import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { app, BrowserWindow } from 'electron'
import { registerTabTearOutHandlers, cleanupTabTearOutState, hasPendingTabTearOut } from '../../../src/main/features/tabs/tab-tearout'
import { ProfileSpacesController } from '../../../src/main/features/profiles/window-manager/profile-spaces-controller'
import * as channels from '../../../src/shared/tabs/tab-tearout'

// Real windows, IPC, renderer timers and native tab ownership. Only visual
// preview adapters are replaced by the runner; no user profiles are loaded.
const dir = process.env.RADIUS_TEAROUT_TEST_DIR!
app.setPath('userData', join(dir, 'profile'))
app.on('window-all-closed', () => {})
const report: Record<string, unknown> = { passed: false, electron: process.versions.electron }
const warnings: string[] = []
process.on('warning', warning => warnings.push(warning.message))
const timeout = setTimeout(() => finish(new Error('Cold handoff fixture timed out')), 40_000)
let finished = false
function finish(error?: unknown) {
  if (finished) return
  finished = true
  clearTimeout(timeout)
  report.passed = !error
  if (error) report.error = String(error instanceof Error ? error.stack : error)
  report.warnings = warnings
  writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2))
  for (const window of BrowserWindow.getAllWindows()) window.destroy()
  app.exit(error ? 1 : 0)
}

app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  const bounds = {
    x: Number(process.env.CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_X) + 80,
    y: Number(process.env.CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_Y) + 80,
    width: 900, height: 650,
  }
  assert(Number.isFinite(bounds.x) && Number.isFinite(bounds.y), 'Run on the leased virtual display')
  const loads = new Map<number, Promise<void>>()
  const spaceIds = new Map<number, string>()
  const companions: BrowserWindow[] = []
  const destinations: BrowserWindow[] = []
  const errors: unknown[] = []
  const makeWindow = () => {
    const window = new BrowserWindow({ ...bounds, show: false, webPreferences: {
      nodeIntegration: true, contextIsolation: false, sandbox: false, contentviewTag: true,
      backgroundThrottling: false,
    } })
    window.on('closed', () => cleanupTabTearOutState(window.id))
    return window
  }
  const load = (window: BrowserWindow) => {
    const pending = window.loadURL('data:text/html,<title>Cold handoff fixture</title>')
    loads.set(window.id, pending)
    return pending
  }
  const spaces = new ProfileSpacesController<BrowserWindow>({
    spaceId: window => spaceIds.get(window.id) ?? 'space-0',
    hasSpace: () => true,
    create: () => { throw new Error('Unexpected Space selection') },
    ready: window => loads.get(window.id)!, present: async () => {}, selected: () => {},
    collection: {
      canPrepare: window => !hasPendingTabTearOut(window.id),
      ids: () => Array.from({ length: 7 }, (_, i) => `space-${i}`),
      create: id => {
        const window = makeWindow()
        spaceIds.set(window.id, id)
        companions.push(window)
        void load(window)
        return window
      },
      discard: window => window.destroy(), changed() {},
    },
  })
  const prepare = (window: BrowserWindow) => {
    void spaces.prepareSurface(window).catch(error => errors.push(error))
  }
  registerTabTearOutHandlers(options => {
    const target = makeWindow()
    destinations.push(target)
    options?.beforeLoad?.(target)
    void load(target)
    prepare(target)
    return target
  }, () => 'fixture', () => BrowserWindow.getAllWindows(), prepare)

  const source = makeWindow()
  await load(source)
  const tab = await source.webContents.executeJavaScript(`(() => {
    const tab = window.webContents.createTab({ url: 'data:text/html,<title>Keep me</title>', active: true });
    return { id: tab.id, webContentsId: tab.id, title: 'Keep me', url: tab.url, active: true, favicons: [] };
  })()`)
  assert.equal(source.getBrowserTabs().length, 1)
  const invoke = (window: BrowserWindow, channel: string, payload: unknown = {}) =>
    window.webContents.executeJavaScript(`require('electron').ipcRenderer.invoke(${JSON.stringify(channel)}, ${JSON.stringify(payload)})`)
  const begin = () => invoke(source, channels.TEAROUT_PREVIEW_BEGIN_CHANNEL, {
    tab, pointer: { x: bounds.x + 100, y: bounds.y + 100 },
    tabRect: { x: bounds.x + 20, y: bounds.y + 20, width: 200, height: 36 }, initialPhase: 'reordering',
  })
  const { previewSessionId } = await begin()
  const commit = invoke(source, channels.TEAROUT_PREVIEW_COMMIT_CHANNEL, {
    previewSessionId, transferToken: 'slow-transfer', closeSourceWindow: false,
  }).then(() => ({ ok: true }), error => ({ ok: false, error: String(error) }))
  while (!destinations.length) await delay(10)
  const target = destinations[0]
  await loads.get(target.id)
  const baselineClosedListeners = target.listenerCount('closed') - 1 // handoff watcher
  const started = Date.now()
  await delay(6_000) // Deliberately exceed the old dom-ready ACK deadline.
  await spaces.prepareSurface(target) // Simulate a concurrent refresh.
  assert.equal(target.isDestroyed(), false, 'Cold startup must not be mistaken for a rejected transfer')
  assert.equal(companions.length, 0, 'No other Spaces may start before acceptance')
  assert.equal(source.getBrowserTabs()[0].id, tab.id, 'Source retains ownership while startup is delayed')
  await target.webContents.executeJavaScript(`(async () => {
    const ipc = require('electron').ipcRenderer;
    const pending = await ipc.invoke(${JSON.stringify(channels.TEAROUT_CONSUME_PENDING_CHANNEL)});
    if (!pending) throw new Error('Transfer expired before receiver startup');
    const result = window.webContents.transferTabsIntoCurrentWindow([pending.tab.webContentsId], {
      replaceCurrentTabs: true, activeTab: pending.tab.webContentsId,
    });
    if (!result.snapshot.ids.includes(pending.tab.webContentsId)) throw new Error('Native transfer failed');
    await ipc.invoke(${JSON.stringify(channels.TEAROUT_TARGET_ADOPTED_CHANNEL)}, pending);
  })()`)
  assert.deepEqual(await commit, { ok: true })
  await spaces.prepareSurface(target)
  assert.equal(source.getBrowserTabs().length, 0)
  assert.equal(target.getBrowserTabs()[0].id, tab.id)
  assert.equal(companions.length, 0, 'Acceptance prepares only this surface, not the entire Space catalog')
  assert.equal(target.listenerCount('closed'), baselineClosedListeners)
  assert.equal(hasPendingTabTearOut(target.id), false)
  assert.deepEqual(errors, [])
  report.receiverDelayMs = Date.now() - started
  report.nativeTabId = tab.id
  report.companionsAfterAcceptance = companions.length
  report.sourceTabCount = source.getBrowserTabs().length
  report.destinationTabCount = target.getBrowserTabs().length
  finish()
}).catch(finish)
