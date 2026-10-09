/* eslint-disable @typescript-eslint/no-require-imports -- Isolated Electron ASAR integration fixture. */
/* global require, process, __dirname, setTimeout, clearTimeout, console, URL, Response */
const { app, BrowserWindow, screen, protocol, ipcMain } = require('electron')
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync } = require('node:fs')
const { join, resolve, sep, extname } = require('node:path')
const { BrowserShellTerminalService, subscribeTerminalEvent, unsubscribeTerminalEvent,
  publishTerminalDataToSubscriber } = require('./service.cjs')
const dir = process.env.RADIUS_PACKAGED_TERMINAL_DIR
const service = new BrowserShellTerminalService()
const report = { passed: false, cases: [], packagedAsar: __dirname.endsWith('.asar'), versions: process.versions }
const pause = ms => new Promise(done => setTimeout(done, ms))
let win
app.setPath('userData', join(dir, 'profile'))
// Deliberately model the packaged page's missing secure-context capability.
// Chromium itself omits Web Crypto; no crypto mock/polyfill or Node integration
// is injected into the renderer. Privileges apply only to this test process.
protocol.registerSchemesAsPrivileged([{ scheme: 'radius', privileges: {
  standard: true, secure: false, supportFetchAPI: true, corsEnabled: true,
} }])
ipcMain.handle('packaged-terminal:invoke', (_event, method, request) => {
  assert(['start', 'write', 'resize', 'stop', 'stopSession', 'list', 'setOutputPaused'].includes(method))
  return method === 'stop' ? service.stop(request.terminalId, request.ownerId) : service[method](request)
})
ipcMain.on('packaged-terminal:subscribe', (event, channel, cursor) => {
  assert(/^browser-shell:terminal:(data|state):term-/.test(channel))
  subscribeTerminalEvent(channel, event.sender)
  const id = channel.split(':').at(-1)
  if (channel.includes(':data:') && cursor !== undefined) publishTerminalDataToSubscriber(event.sender, id, service.getReplayDataSince(id, cursor))
  if (channel.includes(':state:')) event.sender.send(channel, service.getSnapshot(id))
})
ipcMain.on('packaged-terminal:unsubscribe', (event, channel) => unsubscribeTerminalEvent(channel, event.sender))

async function waitFor(check, label) {
  for (let i = 0; i < 200; i++) {
    if (await check()) return
    await pause(25)
  }
  const state = await win.webContents.executeJavaScript('({text:document.body.innerText,subtle:typeof crypto?.subtle,require:typeof require})')
  throw new Error(`${label}: ${JSON.stringify(state)}`)
}

app.whenReady().then(async () => {
  assert(report.packagedAsar)
  app.setActivationPolicy('accessory')
  protocol.handle('radius', request => {
    const url = new URL(request.url)
    const root = join(__dirname, 'page')
    const file = resolve(root, '.' + (url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)))
    assert.equal(url.hostname, 'terminal')
    assert(file.startsWith(root + sep))
    const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' }[extname(file)]
    return new Response(readFileSync(file), { headers: { 'Content-Type': type ?? 'application/octet-stream' } })
  })
  const display = screen.getAllDisplays().find(d => String(d.id) === process.env.CODEX_VIRTUAL_DISPLAY_ID)
  assert(display)
  assert.equal(display.bounds.x, Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_X))
  assert.equal(display.bounds.y, Number(process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_Y))
  win = new BrowserWindow({ show: false, x: display.bounds.x + 20, y: display.bounds.y + 20,
    width: 900, height: 680, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true,
      backgroundThrottling: false, preload: join(__dirname, 'ghostty-packaged-startup-preload.cjs') } })
  const bounds = win.getBounds()
  assert(bounds.x >= display.bounds.x && bounds.y >= display.bounds.y
    && bounds.x + bounds.width <= display.bounds.x + display.bounds.width
    && bounds.y + bounds.height <= display.bounds.y + display.bounds.height)
  win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_request, done) => done({ cancel: true }))
  win.webContents.on('console-message', event => console.log(event.message))
  await win.loadURL('about:blank')
  // Observe what the production renderer actually paints, not just PTY output.
  win.webContents.debugger.attach('1.3')
  await win.webContents.debugger.sendCommand('Page.enable')
  await win.webContents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.browserShell = window.__packagedTerminalBridge;
    window.__terminalPaint = '';
    const draw = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function(text, ...args) {
      if (this.canvas.classList.contains('ghostty-terminal-canvas')) window.__terminalPaint += text;
      return draw.call(this, text, ...args);
    };
  ` })
  for (let index = 0; index < 3; index++) {
    console.log('Opening packaged terminal', index)
    await win.loadURL(`radius://terminal/?scopeId=packaged-${index}&conversationId=test&terminalInstanceId=${index}&allowHomeDirectory=1`)
    if (index === 0) win.showInactive()
    await waitFor(async () => (await win.webContents.executeJavaScript('!!document.querySelector(".ghostty-terminal-canvas")'))
      && service.list().some(s => s.state === 'running' && s.scopeId === `packaged-${index}`), 'terminal initialization')
    const terminal = service.list().find(s => s.state === 'running' && s.scopeId === `packaged-${index}`)
    assert(terminal)
    const command = `printf 'PACKAGED_%s_${index}\\n' READY\r`
    const reply = await win.webContents.executeJavaScript(`browserShell.terminal.write(${JSON.stringify({ terminalId: terminal.id, data: command })})`)
    assert(reply.success)
    const marker = `PACKAGED_READY_${index}`
    await waitFor(async () => (await win.webContents.executeJavaScript('window.__terminalPaint')).includes(marker), 'shell output paint')
    const state = await win.webContents.executeJavaScript(`({subtle:typeof crypto.subtle,randomUUID:typeof crypto.randomUUID,require:typeof require,
      secure:isSecureContext,canvas:!!document.querySelector('.ghostty-terminal-canvas'),
      outputPainted:window.__terminalPaint.includes(${JSON.stringify(marker)}),text:document.body.innerText})`)
    assert.equal(state.subtle, 'undefined')
    assert.equal(state.randomUUID, 'undefined')
    assert.equal(state.require, 'undefined')
    assert(!state.text.includes('Terminal unavailable'))
    assert.equal(win.isFocused(), false, 'Do not activate over the user')
    report.cases.push(state)
    if (index === 2) writeFileSync(join(dir, 'terminal.png'), (await win.webContents.capturePage()).toPNG())
    service.stopAll()
  }
  report.passed = true
}).then(() => finish(), finish)
const timeout = setTimeout(() => finish(new Error('Packaged terminal test timed out')), 30_000)
function finish(error) {
  clearTimeout(timeout)
  if (error) { report.error = error.stack; console.error(error) }
  service.stopAll()
  if (win && !win.isDestroyed()) win.destroy()
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
}
