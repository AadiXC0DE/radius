/* eslint-disable @typescript-eslint/no-require-imports -- Owned Electron integration fixture. */
/* global require, process, setTimeout, clearTimeout */
const { app, BrowserWindow, screen } = require('electron')
const { createServer } = require('node:http')
const { join } = require('node:path')
const { writeFileSync } = require('node:fs')
const assert = require('node:assert/strict')
const dir = process.env.RADIUS_HISTORY_TEST_DIR
const { probe } = require(join(dir, 'probe.node'))
app.setPath('userData', join(dir, 'owned-profile'))
app.on('window-all-closed', () => {})
const report = { passed: false, cases: [], globalInputUsed: false, versions: process.versions }
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
let win, server, page, handle, origin
const inspect = () => JSON.parse(probe(handle, 'inspect', ''))
const send = (command, values = {}) => probe(handle, command, JSON.stringify({ x: 0.5, y: 0.5, dx: 0, dy: 0, ...values }))
async function until(check, label) {
  const deadline = Date.now() + 5000
  while (!(await check())) { if (Date.now() > deadline) throw new Error(`Timed out: ${label}`); await delay(20) }
}
async function swipe({ forward = false, cancel = false, small = false, vertical = false, inverted = true } = {}) {
  const sign = forward ? -1 : 1
  const touchSign = inverted ? sign : -sign
  send('touch-began', { inverted })
  send('wheel', { phase: 1, cgPhase: 1, inverted })
  for (let i = 1; i <= 8; i++) {
    const distance = (small ? 0.003 : 0.018) * i
    const x = 0.5 + (vertical ? 0 : touchSign * distance), y = 0.5 + (vertical ? distance : 0)
    send('touch-moved', { x, y, inverted })
    send('wheel', { dx: vertical ? 0 : sign * 24, dy: vertical ? -24 : 0, phase: 4, cgPhase: 2, inverted })
    // Let the real page compositor acknowledge each scroll before continuing.
    await delay(25)
  }
  const distance = small ? 0.024 : 0.144
  send(cancel ? 'touch-cancelled' : 'touch-ended', {
    x: 0.5 + (vertical ? 0 : touchSign * distance), y: 0.5 + (vertical ? distance : 0), inverted,
  })
  send('wheel', { phase: cancel ? 16 : 8, cgPhase: cancel ? 8 : 4, inverted })
  await delay(150)
}
async function main() {
  app.setActivationPolicy('accessory')
  server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html')
    res.end(`<!doctype html><title>${req.url}</title><style>
      html,body {margin:0; ${req.url.includes('contain') ? 'overscroll-behavior-x:contain;' : ''}}
      body {font:20px system-ui; min-height:2200px}
      #scroller {height:700px;overflow:auto} #wide {width:4000px;height:700px;background:linear-gradient(90deg,#ddf,#dfd)}
      </style>${req.url.includes('wide') ? '<div id="scroller"><div id="wide">Horizontal scroller</div></div>' : `<h1>${req.url}</h1><textarea>Draft</textarea>`}`)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${server.address().port}`
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display)
  win = new BrowserWindow({ x: display.bounds.x + 40, y: display.bounds.y + 40,
    width: 900, height: 700, show: false, frame: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, contentviewTag: true },
    browserTabSessionOptions: { partition: 'persist:history-test', maxTabs: 1 },
    browserTabSessionWindow: { version: 3, groups: [], activeTabId: 'one',
      tabs: [{ id: 'one', url: `${origin}/first` }] } })
  const b = win.getBounds()
  assert(b.x >= display.bounds.x && b.y >= display.bounds.y && b.x + b.width <= display.bounds.x + display.bounds.width && b.y + b.height <= display.bounds.y + display.bounds.height)
  await win.loadURL('data:text/html,<title>Owned host</title>')
  await until(() => win.getBrowserTabs()[0]?.webContents && !win.getBrowserTabs()[0].loading, 'first tab')
  const tab = win.getBrowserTabs()[0]; page = tab.webContents
  assert(win.setBrowserTabViewports([{ webContentsHandleId: tab.webContentsHandleId,
    bounds: { x: 220, y: 8, width: 672, height: 684 }, visible: true, cornerRadii: [12, 12, 12, 12] }]))
  handle = win.getNativeWindowHandle()
  const foreground = probe(handle, 'foreground', '')
  win.showInactive()
  report.systemSwipeSetting = probe(handle, 'prepare', '')
  await page.loadURL(`${origin}/second`)
  await delay(150)
  assert(inspect().clipped)
  await swipe()
  await until(() => page.getURL() === `${origin}/first`, 'back navigation')
  assert.equal(inspect().overlays, 0)
  report.cases.push('back')
  send('wheel', { dx: -240, momentum: 1, cgMomentum: 1 })
  send('wheel', { dx: -240, momentum: 4, cgMomentum: 2 })
  send('wheel', { momentum: 8, cgMomentum: 3 })
  await delay(100)
  assert.equal(page.getURL(), `${origin}/first`, 'Momentum must not navigate to another entry')
  await swipe()
  assert.equal(page.getURL(), `${origin}/first`, 'Back at the start of history is a no-op')
  report.cases.push('momentum-does-not-navigate', 'history-boundary')
  await swipe({ forward: true })
  await until(() => page.getURL() === `${origin}/second`, 'forward navigation')
  await swipe({ forward: true })
  assert.equal(page.getURL(), `${origin}/second`, 'Forward at the end of history is a no-op')
  report.cases.push('forward')
  for (const options of [{ cancel: true }, { small: true }, { vertical: true }]) {
    await swipe(options)
    assert.equal(page.getURL(), `${origin}/second`)
    assert.equal(inspect().overlays, 0)
  }
  report.cases.push('cancelled-and-short-swipes', 'vertical-page-scroll')
  assert(await page.executeJavaScript('scrollY > 0'))
  await page.loadURL(`${origin}/wide`)
  await page.executeJavaScript('document.querySelector("#scroller").scrollLeft=900')
  await delay(100)
  await swipe()
  assert.equal(page.getURL(), `${origin}/wide`)
  assert(await page.executeJavaScript('document.querySelector("#scroller").scrollLeft < 900'))
  report.cases.push('nested-horizontal-scroll-wins')
  await page.loadURL(`${origin}/contain`)
  await swipe()
  assert.equal(page.getURL(), `${origin}/contain`)
  assert.equal(inspect().overlays, 0)
  report.cases.push('css-overscroll-contain')
  await page.loadURL(`${origin}/last`)
  await swipe({ inverted: false })
  await until(() => page.getURL() === `${origin}/contain`, 'non-natural direction back')
  report.cases.push('natural-scrolling-preference')
  assert.equal(win.getBrowserTabs().length, 1)
  assert.equal(probe(handle, 'foreground', ''), foreground)
  report.cases.push('foreground-unchanged', 'native-tab-identity-preserved')
  report.passed = true
}
const timeout = setTimeout(() => finish(new Error('History gesture fixture timed out')), 45000)
function finish(error) {
  clearTimeout(timeout)
  if (error) report.error = error.stack || String(error)
  if (win && !win.isDestroyed()) {
    if (handle) probe(handle, 'cleanup', '')
    win.destroy()
  }
  server?.close()
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
}
app.whenReady().then(main).then(() => finish(), finish)
