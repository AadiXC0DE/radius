// Native topology probe, not a replacement for the real terminal/packaged-update gate.
import { app, BrowserWindow, screen } from 'electron'
import assert from 'node:assert/strict'
import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { observeWindowCloseDiagnostics } from '../../../src/main/windows/window-close-diagnostics'
import { AppQuitLifecycle, observeWindowQuitCancellation } from '../../../src/main/windows/app-quit-lifecycle'
import { UpdateRestartWindowClose } from '../../../src/main/windows/update-restart-window-close'
import * as presentation from '../../../src/main/features/profiles/window-manager/profile-space-presentation'

const dir = process.env.RADIUS_CLOSE_PROBE_DIR!
const split = process.env.RADIUS_CLOSE_PROBE_SPLIT === '1'
const mode = process.env.RADIUS_CLOSE_PROBE_MODE ?? 'quit'
const heldReply = process.env.RADIUS_CLOSE_PROBE_HOLD ?? ''
const shellEvent = process.env.RADIUS_CLOSE_PROBE_SHELL_EVENT ?? 'beforeunload'
assert(['beforeunload', 'pagehide', 'unload', 'none'].includes(shellEvent))
const guard = createRequire(import.meta.url)(join(dir, 'activation-guard.node'))
const trace = (event: string, detail: Record<string, unknown> = {}) => {
  appendFileSync(join(dir, 'events.jsonl'), JSON.stringify({ event, at: Date.now(), pid: process.pid, ...detail }) + '\n')
}
let quitting = false
let passed = false
let heldAt = 0
const updates = new UpdateRestartWindowClose(() => BrowserWindow.getAllWindows())
const lifecycle = new AppQuitLifecycle({
  prepare: async () => { trace('prepare') }, cleanup: async () => { trace('cleanup') },
  requestQuit: () => app.quit(), requested: () => { quitting = true },
  cancelled: () => { quitting = false; updates.cancelled(); trace('cancelled') },
  failed: error => { trace('failure', { error: String(error) }); app.exit(2) },
})
app.setPath('userData', join(dir, 'profile'))
app.on('before-quit', event => { trace('before-quit'); lifecycle.beforeQuit(event) })
app.on('will-quit', event => { trace('will-quit'); lifecycle.willQuit(event) })
app.on('window-all-closed', () => {
  trace('window-all-closed')
  if (!updates.allClosed()) app.quit()
})
app.on('quit', () => {
  passed = BrowserWindow.getAllWindows().length === 0 && lifecycle.phase === 'ready'
    && (!heldReply || (heldAt > 0 && Date.now() - heldAt >= 5500))
  writeFileSync(join(dir, 'result.json'), JSON.stringify({ passed, mode, split, heldReply, shellEvent, electron: process.versions.electron }))
})
app.whenReady().then(async () => {
  guard.install()
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display, 'requires leased display')
  const bounds = { x: display.bounds.x + 40, y: display.bounds.y + 40, width: 700, height: 500, show: false }
  const install = (window: BrowserWindow) => {
    observeWindowCloseDiagnostics(window, trace)
    observeWindowQuitCancellation(window, () => { lifecycle.cancel(); updates.cancelled() })
    presentation.installProfileSurfaceCloseHandler(window, () => true, () => quitting, error => { throw error })
    window.on('closed', () => presentation.forgetProfileSpacePresentation(window.id))
  }
  presentation.configureProfileSpacePresentation({ present: () => true, focus: () => {} }, {
    cancelSwitches: () => {}, ready: async () => {}, selected: () => {}, rehost: () => {},
    hide: w => w.hide(), show: () => {}, reportError: error => { throw error },
  })
  const host = new BrowserWindow({ ...bounds, webPreferences: { presentationHostOnly: true } } as never)
  install(host)
  const make = async (name: string) => {
    const tabs = [0, 1].map(i => ({ id: `${name}-${i}`, restoreDisposition: 'immediate',
      url: `data:text/html,${encodeURIComponent('<input value="retained draft"><script>addEventListener("beforeunload", () => { window.voted = true })</script>')}` }))
    const layout = split ? { slots: [{ id: 'split', root: { kind: 'split', id: 'root', axis: 'horizontal', children: [
      { kind: 'leaf', id: 'left', tabId: tabs[0].id }, { kind: 'leaf', id: 'right', tabId: tabs[1].id },
    ] } }], activeSlotId: 'split', focusedCellId: 'left' } : undefined
    const window = new BrowserWindow({ ...bounds, webPreferences: { contentviewTag: true },
      browserTabSessionOptions: { partition: `persist:probe-${name}`, maxTabs: 2 },
      browserTabSessionWindow: { version: 3, groups: [], tabs, activeTabId: tabs[0].id, ...(layout ? { layout } : {}) },
    } as never)
    install(window)
    await window.loadURL(`data:text/html,<h1>Shell</h1><script>${shellEvent === 'none' ? '' : `addEventListener(${JSON.stringify(shellEvent)},()=>{})`}</script>`)
    const native = window as BrowserWindow & { getBrowserTabs(): { webContents: Electron.WebContents }[] }
    for (const [index, tab] of native.getBrowserTabs().entries()) {
      assert(tab.webContents, 'probe tabs must have live renderers')
      await tab.webContents.loadURL(tabs[index].url)
    }
    return window
  }
  const a = await make('a'), b = await make('b')
  presentation.createProfileSpaceSurface(host, a)
  presentation.attachProfileSpacePresentation(a, b)
  const nativeA = a as BrowserWindow & { getBrowserTabs(): { webContents: Electron.WebContents }[] }
  for (const tab of nativeA.getBrowserTabs()) {
    assert(tab.webContents, 'probe tabs must have live renderers')
    assert.equal(await tab.webContents.executeJavaScript('document.querySelector("input").value'), 'retained draft')
  }
  if (heldReply) {
    const nativeB = b as typeof nativeA
    const target = heldReply === 'shell' ? b.webContents : nativeB.getBrowserTabs()[0].webContents
    assert(target, 'held guest must have a live renderer')
    target.debugger.attach('1.3')
    await target.debugger.sendCommand('Runtime.enable')
    const blocked = new Promise<void>(resolve => {
      target.debugger.on('message', (_event, method, params) => {
        if (method === 'Runtime.consoleAPICalled' && params.args?.[0]?.value === 'close-probe-block-start') resolve()
      })
    })
    // An actual bounded busy renderer: Chromium may auto-resume a debugger pause
    // during beforeunload, which would not test delayed replies at all.
    void target.debugger.sendCommand('Runtime.evaluate', {
      expression: 'console.log("close-probe-block-start"); { const end = Date.now() + 6000; while (Date.now() < end) {} }',
    })
      .catch(error => trace('debugger-evaluation-ended', { error: String(error) }))
    await blocked
    heldAt = Date.now()
    trace('reply-held', { heldReply, webContentsId: target.id, rendererPid: target.getOSProcessId() })
    setTimeout(() => {
      if (b.isDestroyed()) { trace('unsafe-close-while-reply-held'); app.exit(2); return }
      trace('retry-while-reply-held')
      b.close()
    }, 1000)
  }
  trace('ready', { mode, split, heldReply, shellEvent, electron: process.versions.electron })
  if (mode === 'preinstall') {
    quitting = true
    assert(await updates.closeAll(), 'preinstall close must be accepted')
    trace('preinstall-complete')
  }
  app.quit()
}).catch(error => { trace('failure', { error: String(error), stack: error.stack }); app.exit(2) })
