/* global require, process, performance, setTimeout, clearTimeout, __dirname */
/* eslint-disable @typescript-eslint/no-require-imports -- Electron CommonJS fixture. */
const { app, BrowserWindow, screen, ipcMain, protocol, net, session, contentTracing } = require('electron')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { pathToFileURL, URL } = require('node:url')
const assert = require('node:assert/strict')
const dir = process.env.GHOSTTY_STARTUP_DIR
const productionPage = process.env.GHOSTTY_BENCH_PRODUCTION_PAGE === '1'
const { BrowserShellTerminalService, BrowserShellTerminalSession, TerminalStartupIntegrationOutputFilter,
  subscribeTerminalEvent, unsubscribeTerminalEvent, publishTerminalDataToSubscriber } = require(join(dir, 'service.cjs'))
const service = new BrowserShellTerminalService()
const now = () => performance.timeOrigin + performance.now()
let events = [], results = [], pending, window, memory
const record = (name, start = now(), detail) => events.push({ name, start, end: now(), detail })
for (const [klass, key, name] of [[BrowserShellTerminalSession, 'start', 'session.spawn'],
  [TerminalStartupIntegrationOutputFilter, 'removeSetupOutput', 'shell.bootstrap']]) {
  const original = klass.prototype[key]
  klass.prototype[key] = function (...args) {
    const start = now(), wasActive = this.active
    const result = original.apply(this, args)
    if (name !== 'shell.bootstrap' || (wasActive && !this.active)) record(name, start)
    return result
  }
}
const push = BrowserShellTerminalSession.prototype.pushData
const seen = new WeakSet()
BrowserShellTerminalSession.prototype.pushData = function (...args) {
  if (!seen.has(this)) { seen.add(this); record('shell.first-byte') }
  return push.apply(this, args)
}
ipcMain.handle('startup:terminal', (event, method, request) => {
  const start = now()
  const result = method === 'stop' ? service.stop(request.terminalId, request.ownerId) : service[method](request)
  record('service.' + method, start)
  return result
})
ipcMain.on('startup:subscribe', (event, channel, cursor) => {
  subscribeTerminalEvent(channel, event.sender)
  const id = channel.split(':').at(-1)
  if (channel.includes(':data:') && cursor !== undefined) publishTerminalDataToSubscriber(event.sender, id, service.getReplayDataSince(id, cursor))
  if (channel.includes(':state:')) event.sender.send(channel, service.getSnapshot(id))
})
ipcMain.on('startup:unsubscribe', (event, channel) => unsubscribeTerminalEvent(channel, event.sender))
ipcMain.on('startup:result', (_event, report) => {
  if (!pending) return
  pending({ ...report, mainEvents: [...events] }); pending = null
})
const nextResult = () => new Promise((done, reject) => {
  const timeout = setTimeout(() => reject(Error('Startup timed out')), 7000)
  pending = result => { clearTimeout(timeout); done(result) }
})
app.setPath('userData', join(dir, 'profile'))
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  // Exercise the emitted terminal page, without production credentials or
  // network services. The bridge and project settings remain explicit fixtures.
  if (productionPage) {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_details, done) => done({ cancel: true }))
    protocol.handle('radius', request => {
      const path = new URL(request.url).pathname
      assert(!path.includes('..'))
      return net.fetch(pathToFileURL(join(process.env.GHOSTTY_PRODUCTION_PAGE_ROOT, path === '/' ? 'index.html' : path)).href)
    })
  }
  const display = screen.getAllDisplays().find(d => String(d.id) === process.env.CODEX_VIRTUAL_DISPLAY_ID)
  assert(display)
  assert.equal(display.bounds.x, Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_X))
  assert.equal(display.bounds.y, Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_Y))
  window = new BrowserWindow({ show: false, x: display.bounds.x + 20, y: display.bounds.y + 20,
    width: 900, height: 700, webPreferences: { contentviewTag: true } })
  await window.loadURL('data:text/html,<title>Terminal startup investigation</title>')
  const b = window.getBounds()
  assert(b.x >= display.bounds.x && b.y >= display.bounds.y && b.x + b.width <= display.bounds.x + display.bounds.width && b.y + b.height <= display.bounds.y + display.bounds.height)
  window.showInactive()
  if (process.env.GHOSTTY_BENCH_TRACE === '1') await contentTracing.startRecording({
    included_categories: ['devtools.timeline', 'v8', 'v8.wasm', 'blink.user_timing', 'loading', 'toplevel'],
  })
  for (let i = 0; i < 5; i++) {
    events = []
    const ready = nextResult(), at = now()
    const created = window.createBrowserTab({ active: true, highlighted: true, resultMode: 'details',
      url: productionPage ? `radius://terminal/?scopeId=bench${i}&conversationId=startup&terminalInstanceId=${i}&allowHomeDirectory=1`
        : pathToFileURL(join(dir, 'page.html')).href + '?run=' + i,
      webPreferences: `preload=${join(__dirname, 'ghostty-startup-preload.cjs')},nodeIntegration=yes,contextIsolation=no,sandbox=no,backgroundThrottling=no` })
    record('native.create', at, created)
    const tab = window.getBrowserTabs().at(-1)
    tab.webContents.on('console-message', (_event, _level, message) => record('console', now(), message))
    tab.webContents.on('did-fail-load', (_event, code, description) => record('load.failed', now(), { code, description }))
    tab.webContents.on('dom-ready', () => record('document.dom-ready'))
    tab.webContents.on('did-finish-load', () => record('document.loaded'))
    const bind = now()
    window.setBrowserTabViewports([{ webContentsHandleId: tab.webContentsHandleId, visible: true, bounds: { x: 0, y: 0, width: 900, height: 700 } }])
    record('native.viewport', bind)
    const result = await ready
    results.push({ kind: 'native-document', input: at, ...result, processes: app.getAppMetrics().length })
    if (i === 4 && !productionPage) {
      for (let j = 0; j < 8; j++) {
        events = []
        const ready = nextResult()
        await tab.webContents.executeJavaScript('startupProbe.next()')
        results.push({ kind: 'same-document', ...await ready })
      }
      writeFileSync(join(dir, 'screenshot.png'), (await tab.webContents.capturePage()).toPNG())
      memory = await tab.webContents.executeJavaScript('startupProbe.memoryCheck?.()')
    }
    if (productionPage) {
      if (i === 4) writeFileSync(join(dir, 'screenshot.png'), (await tab.webContents.capturePage()).toPNG())
      service.stopAll()
    } else await tab.webContents.executeJavaScript('startupProbe.cleanup()')
    window.closeBrowserTabFastIfNoBeforeUnload(tab.webContentsHandleId)
  }
  const summary = results.map(r => {
    const e = [...r.events, ...r.mainEvents], origin = r.input ?? r.started
    const at = name => e.find(e => e.name === name)?.end - origin
    const duration = name => e.filter(e => e.name === name).reduce((n, e) => n + e.end - e.start, 0)
    return { kind: r.kind, nativeMs: duration('native.create'), preloadMs: at('preload'), bundleMs: at('bundle.evaluated'),
      reactCommitMs: at('react.commit'), fetchMs: duration('asset.fetch'), bodyMs: duration('asset.body'), hashMs: duration('wasm.hash'),
      compileMs: duration('wasm.compile'), instantiateMs: duration('wasm.instantiate'),
      openMs: duration('terminal.open'), resetMs: duration('terminal.reset'), allocations: r.allocations,
      canvasMs: at(productionPage ? 'canvas.attached-frame' : 'canvas.first'), canvasDrawMs: duration('canvas.first'), spawnMs: duration('session.spawn'), ipcStartMs: duration('ipc.start'),
      shellByteMs: at('shell.first-byte'), bootstrapMs: at('shell.bootstrap'), outputPaintMs: at('canvas.output'),
      wasmBytes: r.wasmBytes, canvasBytes: r.canvasBytes, jsHeapBytes: r.jsHeapBytes }
  })
  if (process.env.GHOSTTY_BENCH_TRACE === '1') await contentTracing.stopRecording(join(dir, 'trace.json'))
  writeFileSync(join(dir, 'summary.json'), JSON.stringify(summary, null, 2))
  writeFileSync(join(dir, 'result.json'), JSON.stringify({ passed: true, runtime: 'diagnostic', versions: process.versions,
    shell: 'isolated HOME/ZDOTDIR; system zsh startup enabled', productionPage, memory, results,
    retainedMainSessions: service.list().length,
    retainedMainReplayCharacters: service.list().reduce((sum, s) => sum + service.getReplayDataSince(s.id, 0).length, 0),
  }, null, 2))
  service.stopAll(); window.destroy(); app.exit(0)
}).catch(async error => {
  writeFileSync(join(dir, 'failure.txt'), error.stack)
  writeFileSync(join(dir, 'failure-events.json'), JSON.stringify({ events, tabs: await Promise.all((window?.getBrowserTabs() ?? []).map(async tab => ({
    url: tab.webContents.getURL(), state: await tab.webContents.executeJavaScript('({html:document.body.innerHTML.slice(0,3000),probe:window.startupProbe?.events,shell:!!window.browserShell})').catch(String),
  }))) }, null, 2))
  service.stopAll(); app.exit(1)
})
