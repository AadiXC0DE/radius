/* global require, process */
/* eslint-disable @typescript-eslint/no-require-imports -- Isolated Electron fixture. */
const { app, BrowserWindow, screen, session } = require('electron')
const { join } = require('node:path')
const { writeFileSync } = require('node:fs')
const { createServer } = require('node:http')
const assert = require('node:assert/strict')
const dir = process.env.RADIUS_EMPTY_AUTOCOMPLETE_RUN
app.setPath('userData', join(dir, 'profile'))
app.on('window-all-closed', () => {})
let server, window
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  server = createServer((_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<title>Owned autocomplete test</title>') })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  const partition = 'persist:owned-autocomplete'
  for (const name of [partition, 'persist:other-autocomplete', 'persist:autocomplete-shell']) {
    session.fromPartition(name).webRequest.onBeforeRequest((details, callback) => callback({ cancel: /^https?:/.test(details.url) && !details.url.startsWith(origin + '/') }))
  }
  const displayId = Number(process.env.CODEX_VIRTUAL_DISPLAY_ID)
  const display = screen.getAllDisplays().find(candidate => candidate.id === displayId)
  assert(display, 'Run through the virtual-display lab')
  window = new BrowserWindow({ show: false, x: display.bounds.x + 40, y: display.bounds.y + 40, width: 800, height: 600,
    profilePersistentTabs: false, browserTabSessionOptions: { partition, allowChromeHistory: true },
    webPreferences: { partition: 'persist:autocomplete-shell', contentviewTag: true, nodeIntegration: true, contextIsolation: false, sandbox: false } })
  await window.loadURL(origin + '/')
  const report = await window.webContents.executeJavaScript(`Promise.resolve().then(() => require(${JSON.stringify(join(dir, 'payload.cjs'))}).run(${JSON.stringify({ partition, origin })})).catch(error => ({ failure: error.stack }))`)
  assert.equal(window.isVisible(), false)
  if (report.failure) throw new Error(report.failure)
  finish({ passed: true, ...report }, 0)
}).catch(error => finish({ passed: false, failure: error.stack }, 1))
function finish(report, code) {
  window?.destroy()
  server?.close()
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(code)
}
