/* eslint-disable @typescript-eslint/no-require-imports -- Owned Electron fixture. */
/* global require, process, setTimeout, clearTimeout */
const { app, BrowserWindow, screen, session } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const directory = process.env.NUX_FIXTURE_DIR
if (!directory || !process.env.CODEX_VIRTUAL_DISPLAY_ID) throw new Error('Fixture lease required')
assert.equal(process.versions.electron, process.env.NUX_FIXTURE_EXPECTED_ELECTRON)
assert.equal(fs.realpathSync(process.execPath), fs.realpathSync(process.env.NUX_FIXTURE_ELECTRON_EXECUTABLE))
app.setPath('userData', path.join(directory, 'user-data'))
app.setPath('sessionData', path.join(directory, 'session-data'))
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND')
app.on('window-all-closed', () => {})
const checks = [], failures = [], snapshots = [], events = []
const check = (name, value) => {
  (value ? checks : failures).push(name)
  fs.writeFileSync(path.join(directory, 'checks-in-progress.json'), JSON.stringify({ checks, failures }, null, 2))
  assert.ok(value, name)
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
let addon, probe, probeHost, host, bootstrap, target, isolation, finalIsolation, nativeId, externalRequests = 0
const presentation = require(path.join(directory, 'presentation.cjs'))
presentation.configureProfileSpacePresentation({ present: () => true, focus: window => {
  const tab = window.getBrowserTabs().find(tab => tab.active)
  if (tab) window.focusBrowserTabViewport(tab.webContentsHandleId, { preserveWindowActivation: true })
} }, {
  cancelSwitches: () => {}, ready: async () => {}, hide: window => window.hide(),
  show: window => window.showInactive(), selected: () => {}, rehost: () => {},
  reportError: error => { throw error },
})
const report = error => fs.writeFileSync(path.join(directory, 'result.json'), JSON.stringify({
  passed: !error && failures.length === 0, checks, failures, snapshots, events, isolation, finalIsolation, nativeId,
  externalRequests, error: error?.stack, electron: process.versions.electron, electronExecutable: process.execPath,
  nodePath: process.env.NODE_PATH, pid: process.pid,
  scope: 'Production NUX addon and presentation-window/coordinator modules on installed Electron; actual bootstrap retirement and retained tabs. Synthetic profiles; no auth or real import.',
}, null, 2))
function fatal(error) { report(error instanceof Error ? error : new Error(String(error))); app.exit(1) }
process.on('uncaughtException', fatal); process.on('unhandledRejection', fatal)
async function until(predicate, label) {
  for (let i = 0; i < 500; i++) { if (await predicate()) return; await delay(20) }
  throw new Error(`Timed out: ${label}`)
}
const state = () => JSON.parse(probeHost(host.getNativeWindowHandle(), 'snapshot'))
async function evidence(name) {
  probe('unhide'); await delay(120)
  const value = state(); snapshots.push({ name, ...value })
  check(`${name}: same native CGWindowID`, value.windowId === nativeId)
  check(`${name}: exactly one visible native browser window`, value.windows.filter(w => w.visible).length === 1)
  check(`${name}: Electron delegate retained`, value.delegatePreserved)
  fs.writeFileSync(path.join(directory, `${name}.json`), JSON.stringify(value, null, 2))
  fs.writeFileSync(path.join(directory, 'capture-request.json'), JSON.stringify({ name, windowId: value.windowId }))
  await until(() => fs.existsSync(path.join(directory, `${name}.capture.json`)), 'owned-window capture')
  check(`${name}: capture succeeded`, JSON.parse(fs.readFileSync(path.join(directory, `${name}.capture.json`))).status === 0)
  return value
}
function makeBrowser(name, bounds) {
  const window = new BrowserWindow({ ...bounds, show: false, titleBarStyle: 'hiddenInset',
    webPreferences: { partition: `nux-fixture-shell-${name}`, contextIsolation: true, nodeIntegration: false },
    browserTabSessionOptions: { partition: `nux-fixture-content-${name}`, maxTabs: 2 },
    browserTabSessionWindow: { version: 3, groups: [], activeTabId: `${name}-tab`, tabs: [{ id: `${name}-tab`,
      url: `data:text/html,${encodeURIComponent(`<body style="font:24px system-ui;padding:40px;background:#e4edf5"><h1>${name} browser</h1><input id="draft" value="Unsent ${name}"><button onclick="this.textContent='Clicked'">Browser works</button></body>`)}`,
    }] },
  })
  return window
}
async function ready(window, name) {
  await window.loadURL(`data:text/html,${encodeURIComponent(`<title>${name}</title><body style="margin:0;background:#d7dfeb"><div style="font:18px system-ui;padding:16px">Radius · ${name} Space</div></body>`)}`)
  await until(() => window.getBrowserTabs().length === 1 && window.getBrowserTabs().every(t => t.webContents && !t.loading), `${name} actual browser tab ready`)
  const tab = window.getBrowserTabs()[0]
  check(`${name}: actual Chromium content is ready`, await tab.webContents.executeJavaScript('document.querySelector("#draft").value') === `Unsent ${name}`)
  check(`${name}: native viewport installed`, window.setBrowserTabViewports([{ webContentsHandleId: tab.webContentsHandleId,
    bounds: { x: 0, y: 64, width: 1180, height: 656 }, visible: true, cornerRadii: [0,0,0,0] }]))
  return tab
}
function attach(phase = 'subscription') {
  const data = { phase, firstName: 'Fixture', agentHarnesses: [], assets: {}, nuxColor: '#9EBBDE' }
  return addon.showNuxInBrowserWindow(host.getNativeWindowHandle(), JSON.stringify(data), {
    onAction: json => events.push(JSON.parse(json)),
    onClose: completed => events.push({ type: 'closed', completed }),
  })
}
async function run() {
  await app.whenReady()
  await until(() => fs.existsSync(path.join(directory, 'launch-ready')), 'hidden launch completion')
  app.setActivationPolicy('accessory')
  app.on('session-created', s => s.webRequest.onBeforeRequest((details, callback) => {
    const external = /^(https?|wss?):/.test(details.url)
    if (external) externalRequests++
    callback({ cancel: external })
  }))
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: /^(https?|wss?):/.test(details.url) }))
  probe = require(path.join(directory, 'probe.node')).probe
  isolation = JSON.parse(probe('install'))
  addon = require(path.join(directory, 'macos-settings.node'))
  probeHost = require(path.join(directory, 'host-probe.node')).probeHost
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert.ok(display)
  const bounds = { x: display.bounds.x + 80, y: display.bounds.y + 80, width: 1180, height: 720 }
  host = presentation.createPresentationWindow()
  host.setBounds(bounds)
  check('presentation host session is ephemeral', host.webContents.session.getStoragePath() == null)
  presentation.installProfileSurfaceCloseHandler(host, () => true, () => false, error => { throw error })
  host.on('closed', () => presentation.forgetProfileSpacePresentation(host.id))
  bootstrap = makeBrowser('Original', bounds)
  bootstrap.on('closed', () => presentation.forgetProfileSpacePresentation(bootstrap.id))
  presentation.createProfileSpaceSurface(host, bootstrap)
  const before = state(); nativeId = before.windowId
  check('attach before browser load succeeds', attach())
  check('attaching creates no native window', state().windows.length === before.windows.length)
  check('attach does not show browser before caller requests it', !host.isVisible())
  await ready(bootstrap, 'Original')
  host.showInactive(); probe('unhide')
  await evidence('01-attached-browser')
  check('actual Electron delegate unchanged by NUX', state().delegate === before.delegate)
  probeHost(host.getNativeWindowHandle(), 'show-modal')
  await evidence('02-confirmation-modal')
  check('native confirmation is inside same host', state().modalVisible)
  const escape = JSON.parse(probeHost(host.getNativeWindowHandle(), 'escape'))
  snapshots.push({ name: 'escape-result', ...escape })
  check('inactive non-key window rejects Escape without affecting foreground app', !escape.key && !escape.escapeHandled && escape.modalVisible)
  probeHost(host.getNativeWindowHandle(), 'dismiss-modal')
  await until(() => !state().modalVisible, 'native Cancel dismisses confirmation only')
  check('Cancel does not close browser or NUX', !host.isDestroyed() && state().attached)
  const confirmation = JSON.stringify({ title: 'Import finished', detail: 'Synthetic fixture result. No real data was imported.',
    primaryLabel: 'Choose source…', secondaryLabel: 'Continue setup' })
  probeHost(host.getNativeWindowHandle(), 'arm-confirmation-primary')
  check('Settings confirmation preserves safe default result', addon.showNuxConfirmation(confirmation) === 0)
  probeHost(host.getNativeWindowHandle(), 'arm-confirmation-cancel')
  check('Settings confirmation cancellation never authorizes continuation', addon.showNuxConfirmation(confirmation) === -1)
  check('Settings confirmations retain native window identity and delegate', state().windowId === nativeId && state().delegate === before.delegate)
  target = makeBrowser('Imported', bounds)
  presentation.attachProfileSpacePresentation(bootstrap, target)
  target.on('closed', () => presentation.forgetProfileSpacePresentation(target.id))
  check('retained imported runtime attaches to original host', presentation.profileSpaceHost(target) === host)
  const importedTab = await ready(target, 'Imported')
  const importedId = importedTab.webContents.id
  presentation.presentProfileSpace(bootstrap, target)
  check('selecting imported default commits native viewport source', presentation.activeProfileSpaceWindow(host) === target)
  addon.updateNuxWindow(JSON.stringify({ phase: 'stamp' }))
  await evidence('03-imported-space-ready')
  check('imported Space has not created a second visible window', !target.isVisible())
  check('completion starts', addon.completeNuxInBrowserWindow())
  check('duplicate completion rejected', !addon.completeNuxInBrowserWindow())
  await until(() => events.some(e => e.type === 'closed' && e.completed === true), 'native fade completion')
  presentation.focusActiveProfileSpace(host)
  const mutationEvents = []
  for (const name of ['show', 'hide', 'closed', 'move', 'resize']) host.on(name, () => mutationEvents.push(name))
  const originalBounds = host.getBounds(), originalNativeHandle = host.getNativeWindowHandle()
  check('bootstrap retirement closes only the temporary runtime', await presentation.closeProfileSpaceMember(bootstrap))
  check('temporary bootstrap renderer is gone', bootstrap.isDestroyed())
  check('bootstrap retirement never hides, shows, moves, resizes or closes the native host', mutationEvents.length === 0)
  check('host native handle is unchanged', originalNativeHandle.equals(host.getNativeWindowHandle()))
  check('host bounds are unchanged', JSON.stringify(originalBounds) === JSON.stringify(host.getBounds()))
  check('imported runtime retains its original host after retirement', presentation.profileSpaceHost(target) === host)
  const after = await evidence('04-browser-after-fade')
  check('NUX removed, actual browser still lives', !after.attached && !host.isDestroyed())
  check('no replacement NSWindow at completion', after.windowId === before.windowId)
  check('browser delegate survives completion', after.delegate === before.delegate)
  check('retained imported webContents survives unchanged', target.getBrowserTabs()[0].webContents.id === importedId)
  check('imported tab keeps its own BrowserContext', importedTab.webContents.session === session.fromPartition('nux-fixture-content-Imported'))
  check('browser DOM usable after fade', await importedTab.webContents.executeJavaScript('document.querySelector("button").click(); document.querySelector("button").textContent') === 'Clicked')
  const created = target.createBrowserTab({ url: 'about:blank', active: false,
    partition: 'nux-fixture-content-Imported', resultMode: 'details' })
  events.push({ type: 'create-tab-result', created, tabs: target.getBrowserTabs().map(tab => ({ id: tab.id, url: tab.url })) })
  check('new tabs still belong to the imported runtime after retirement', created && target.getBrowserTabs().length === 2)
  check('presentation-only host owns no tabs', host.getBrowserTabs().length === 0)
  let cancelled = false
  await target.webContents.executeJavaScript('window.onbeforeunload = () => false; void 0')
  target.webContents.once('will-prevent-unload', () => { cancelled = true })
  host.close()
  await until(() => cancelled && !host.isDestroyed() && host.isVisible(), 'coordinated native unload veto')
  check('native unload veto preserves the host and selected imported runtime', !target.isDestroyed() && presentation.activeProfileSpaceWindow(host) === target)
  check('unload veto preserves one visible native window', state().windows.filter(window => window.visible).length === 1)
  await target.webContents.executeJavaScript('window.onbeforeunload = null')
  check('reattachment to same browser is supported after completion', attach('privacy'))
  addon.closeNuxWindow()
  await until(() => events.filter(e => e.type === 'closed').length === 2, 'explicit close cleanup')
  check('explicit NUX close is cancellation and leaves browser alive', events.filter(e => e.type === 'closed')[1].completed === false && !host.isDestroyed())
  // Production's Space-close coordinator releases retained members before the
  // physical host. Direct destroy with a live presentation lease bypasses it.
  check('third attachment succeeds', attach('privacy'))
  addon.completeNuxInBrowserWindow()
  host.destroy()
  await until(() => events.filter(e => e.type === 'closed').length === 3, 'browser close cancels fade')
  check('browser close during fade cannot record completion', events.filter(e => e.type === 'closed')[2].completed === false)
  if (!target.isDestroyed()) target.destroy()
  check('no external requests attempted', externalRequests === 0)
  const final = finalIsolation = JSON.parse(probe('snapshot'))
  check('all meaningful native window orders stayed on lease', final.orders.every(order => order.contained))
  check('foreground app unchanged', final.foregroundPid === isolation.foregroundPid)
  report()
}
const timeout = setTimeout(() => fatal(new Error('Same-window fixture watchdog timeout')), 45000)
run().then(() => { clearTimeout(timeout); app.exit(0) }, error => { clearTimeout(timeout); fatal(error) })
