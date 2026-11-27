import { app, BrowserWindow, screen } from 'electron'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { setTimeout } from 'node:timers'
import process from 'node:process'
import console from 'node:console'

const dir = process.env.RADIUS_SPACES_TEST_DIR
const require = createRequire(import.meta.url)
const guard = require(join(dir, 'activation-guard.node'))
const presentation = require(join(dir, 'runtime.cjs'))
const { requestProfileWindowClose, UpdateRestartWindowClose, beginWindowCloseTransaction } = presentation
const report = { electron: process.versions.electron, phase: 'start', exposures: [], refusals: [], stalledCloses: [], events: [], errors: [] }
const phase = name => { report.phase = name; console.log(`phase ${name}`) }
// A hang must still leave evidence of where it stopped.
setTimeout(() => {
  report.errors.push(`timed out in phase ${report.phase}`)
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(1)
}, 45_000).unref()
const until = async (condition, message) => {
  for (let i = 0; i < 100 && !condition(); i++) await delay(20)
  assert(condition(), message)
}
app.setPath('userData', join(dir, 'profile'))
app.whenReady().then(async () => {
  guard.install()
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display, 'Isolated display required')
  const bounds = { x: display.bounds.x + 40, y: display.bounds.y + 40, width: 700, height: 500 }
  let restarting = false
  const host = new BrowserWindow({ ...bounds, show: false, webPreferences: { presentationHostOnly: true } })
  const make = async (name, page = `<h1>${name}</h1><input value="unsent ${name}">`) => {
    const window = new BrowserWindow({ ...bounds, show: false, webPreferences: { contentviewTag: true },
      browserTabSessionOptions: { partition: `guards-${name}`, maxTabs: 2 },
      browserTabSessionWindow: { version: 3, groups: [], activeTabId: `${name}-1`, tabs: [1, 2].map(i => ({
        id: `${name}-${i}`, url: `data:text/html,${encodeURIComponent(page)}`,
      })) } })
    await window.loadURL('data:text/html,<h1>Retained shell</h1>')
    presentation.installProfileSurfaceCloseHandler(window, () => !restarting, () => restarting, error => { throw error })
    presentation.installBackingWindowExposureGuard(window, exposure => { report.exposures.push(exposure) },
      error => { throw error })
    // Fork 2.0.51+ (#224) says which native call it refused, with the native stack.
    window.on('presentation-backing-order-refused', event => {
      report.refusals.push({ window: name, method: event.method, frames: event.frames.length,
        // The native addon that asked is named in the stack: the caller is identifiable.
        callerFrame: event.frames.some(frame => frame.startsWith('activation-guard.node +0x')) })
    })
    window.on('closed', () => presentation.forgetProfileSpacePresentation(window.id))
    return window
  }
  presentation.configureProfileSpacePresentation({ present: () => true, focus: () => {} }, {
    cancelSwitches: () => {}, ready: async () => {}, selected: () => {}, rehost: () => {},
    hide: window => window.hide(), show: window => window.showInactive(), reportError: error => { throw error },
  }, { closeStalled: stall => { report.stalledCloses.push(stall) } })
  // index.ts configures the presentation before any window exists.
  presentation.installProfileSurfaceCloseHandler(host, () => !restarting, () => restarting, error => { throw error })
  host.once('closed', () => presentation.forgetProfileSpacePresentation(host.id))
  const a = await make('a'), b = await make('b')
  presentation.createProfileSpaceSurface(host, a)
  presentation.attachProfileSpacePresentation(a, b)
  host.showInactive()
  await until(() => host.isVisible(), 'The host must be on screen')
  const identities = () => [a, b].map(w => w.getBrowserTabs().map(t => t.webContentsHandleId))
  const before = identities()
  const visible = () => BrowserWindow.getAllWindows().filter(w => w.isVisible()).map(w => w.id)

  phase('exposure')
  // 1. Native ordering of a leased Space window (AppKit orderFront:, the path
  //    behind RADIUS-BS) is refused by Electron (fork 2.0.49+, #219): the
  //    empty window never reaches the screen, so the exposure guard has
  //    nothing to hide. The guard stays installed for older Electron builds.
  for (const [name, window] of [['a background Space', b], ['the visible Space', a]]) {
    assert.equal(guard.reveal(window.getNativeWindowHandle()), false, `${name}: native ordering must be refused`)
    await delay(250)
    assert.equal(window.isVisible(), false, `${name}: the empty window must stay hidden`)
    const seen = report.exposures.length
    assert(guard.reveal(window.getNativeWindowHandle(), 'force'), `${name}: fault injection must expose the window`)
    await until(() => report.exposures.length > seen, `${name}: the guard must see the window appear`)
    await until(() => !window.isVisible(), `${name}: the empty window must be hidden again`)
    assert.deepEqual(visible(), [host.id], name)
    assert.equal(presentation.activeProfileSpaceWindow(host), a, name)
    assert.deepEqual(identities(), before, name)
    assert.notEqual(guard.foreground(), process.pid, name)
  }
  report.exposuresHidden = report.exposures.length
  report.exposureRefusals = report.refusals.slice()
  // App code asking a leased window to show never puts the empty window on
  // screen in the first place: Electron keeps that request on the host.
  phase('app-show')
  report.appShow = []
  for (const [name, show] of [['show', () => b.show()], ['showInactive', () => b.showInactive()], ['focus', () => b.focus()]]) {
    phase(`app-show:${name}`)
    show()
    await delay(250)
    report.appShow.push({ name, backingVisible: b.isVisible(), visible: visible().length })
    assert.deepEqual(visible(), [host.id], `${name}() on a leased Space window`)
  }
  assert.equal(await b.getBrowserTabs()[0].webContents.executeJavaScript('document.querySelector("input").value'), 'unsent b')

  phase('unanswered-question')
  // 2. A page asks before unloading and nobody answers. Electron reports
  //    neither closed nor cancelled; the close settles as not closed instead of
  //    holding the surface closing forever, and the window is left alone.
  const asking = await make('asking',
    '<h1>asking</h1><script>addEventListener("beforeunload", e => { e.preventDefault(); e.returnValue = "" })</script>')
  presentation.attachProfileSpacePresentation(a, asking)
  await until(() => asking.getBrowserTabs().every(tab => tab.webContents && !tab.webContents.isLoading()), 'Tabs must load')
  phase('unanswered-question:close')
  const stalls = []
  const started = Date.now()
  const accepted = await requestProfileWindowClose(asking, { stallMs: 2_000, onStalled: stall => stalls.push(stall) })
  report.unanswered = { accepted, stalls, elapsedMs: Date.now() - started, destroyed: asking.isDestroyed() }
  assert.equal(accepted, false, 'An undecided close is not a close')
  assert(stalls.length <= 1, 'the fixed engine may fail closed before the stall deadline')
  assert.equal(asking.isDestroyed(), false, 'The window is never destroyed to get out of the stall')
  assert.equal(presentation.profileSpaceIsClosing(host), false)
  // Recorded, not asserted: Electron ignores further closes while the first is
  // undecided, which is why waiting for it without a limit never ended.
  asking.close()
  await delay(300)
  report.unanswered.secondCloseDestroyed = asking.isDestroyed()
  if (!asking.isDestroyed()) asking.destroy()
  await until(() => asking.isDestroyed(), 'Fixture cleanup')

  phase('restart')
  // 3. Every native voter is asked; no early approval is destroyed before
  //    the complete quorum votes, and the host closes afterward.
  restarting = true
  const cancel = beginWindowCloseTransaction([a, b])
  const closer = new UpdateRestartWindowClose(() => BrowserWindow.getAllWindows())
  report.restartTargets = BrowserWindow.getAllWindows().map(w => w.id)
  assert.deepEqual([...report.restartTargets].sort(), [host.id, a.id, b.id].sort())
  const asked = new Set()
  for (const window of [a, b]) {
    window.once('close', () => asked.add(window.id))
    window.once('closed', () => assert.equal(asked.size, 2, 'every native voter must be asked before any destruction'))
  }
  let ownedByRestart = false
  for (const [name, window] of [['host', host], ['a', a], ['b', b]]) {
    window.on('close', event => { globalThis.queueMicrotask(() => report.events.push(`${name}:close${event.defaultPrevented ? ':deferred' : ''}`)) })
    window.on('browser-window-close-cancelled', () => report.events.push(`${name}:cancelled`))
    window.on('closed', () => report.events.push(`${name}:closed`))
  }
  app.on('window-all-closed', () => { ownedByRestart = closer.allClosed() })
  const closedInOrder = []
  for (const window of [host, a, b]) window.once('closed', () => closedInOrder.push(window === host ? 'host' : window === a ? 'a' : 'b'))
  assert.equal(await closer.closeAll(), true)
  cancel()
  assert.deepEqual(closedInOrder.slice(0, 2).sort(), ['a', 'b'])
  assert.equal(closedInOrder.at(-1), 'host')
  assert.deepEqual(report.stalledCloses, [])
  assert.equal(BrowserWindow.getAllWindows().length, 0)
  assert.equal(ownedByRestart, true)
  report.restartClosed = closedInOrder
  report.passed = true
}).catch(error => { report.errors.push(error.stack); console.error(error) }).finally(() => {
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
})
