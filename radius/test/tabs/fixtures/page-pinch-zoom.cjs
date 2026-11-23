/* eslint-disable @typescript-eslint/no-require-imports -- Disposable Electron fixture. */
/* global require, process */
const { app, BrowserWindow, screen, webContents } = require('electron')
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

const output = process.env.RADIUS_PINCH_ZOOM_OUTPUT
app.setPath('userData', join(output, 'profile'))
app.on('window-all-closed', () => {})
const report = { passed: false, cases: [], electron: process.versions.electron }
let win, legacy, server
async function until(check, label) {
  for (let i = 0; i < 250; i++) {
    if (await check()) return
    await delay(20)
  }
  throw new Error(`Timed out: ${label}`)
}
const metrics = page => page.executeJavaScript(`({
  scale: visualViewport.scale, width: innerWidth, dpr: devicePixelRatio,
  offsetX: visualViewport.offsetLeft, offsetY: visualViewport.offsetTop,
  scrollY, wheels: window.pinchWheels || 0
})`)
async function pinch(page, scaleFactor) {
  if (!page.debugger.isAttached()) page.debugger.attach('1.3')
  const anchor = await page.executeJavaScript(`({
    x: Math.min(180, visualViewport.width / 2),
    y: Math.min(180, visualViewport.height / 2)
  })`)
  // "mouse" selects Chromium's SyntheticTouchpadPinchGesture, not touchscreen
  // emulation or Emulation.setPageScaleFactor (which bypasses gesture policy).
  await page.debugger.sendCommand('Input.synthesizePinchGesture', {
    ...anchor, scaleFactor, relativeSpeed: 800, gestureSourceType: 'mouse',
  })
  await delay(100)
  return metrics(page)
}

async function run() {
  await app.whenReady()
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display, 'requires an isolated virtual display')
  server = createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html')
    res.end(`<title>Pinch zoom</title><style>body{margin:0;background:#e5eef8}
      main{width:1800px;height:2400px;background:repeating-linear-gradient(45deg,#c1d5ee 0 40px,#e5eef8 40px 80px)}
      h1{margin:0;padding:100px;font:48px system-ui}</style><main><h1>Native trackpad pinch</h1></main>
      <script>addEventListener('wheel', e => { if(e.ctrlKey) window.pinchWheels=(window.pinchWheels||0)+1 },{passive:true})</script>`)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}/`
  win = new BrowserWindow({
    show: false, frame: false, x: display.bounds.x + 40, y: display.bounds.y + 40,
    width: 1000, height: 700, webPreferences: { contentviewTag: true },
    browserTabSessionWindow: { version: 3, groups: [], activeTabId: 'first',
      tabs: [{ id: 'first', url }, { id: 'second', url: `${url}second` }] },
    browserTabSessionOptions: { maxTabs: 2 },
  })
  const bounds = win.getBounds()
  assert(bounds.x >= display.bounds.x && bounds.y >= display.bounds.y &&
    bounds.x + bounds.width <= display.bounds.x + display.bounds.width &&
    bounds.y + bounds.height <= display.bounds.y + display.bounds.height)
  await win.loadURL('data:text/html,<h1>Unzoomed browser shell</h1>')
  await until(() => win.getBrowserTabs().length === 2 &&
    win.getBrowserTabs().every(t => t.webContents && !t.loading), 'restored tabs')
  const tabs = win.getBrowserTabs()
  const first = tabs[0].webContents, second = tabs[1].webContents
  await win.webContents.executeJavaScript(readFileSync(join(output, 'page-zoom.js'), 'utf8'))
  const reset = async () => {
    assert.equal(await win.webContents.executeJavaScript(`radiusPageZoom.applyPageZoom(
      window.webContents.fromId(${tabs[0].webContentsHandleId}, {adopt:true, assumeInCurrentWindow:true}), 'reset')`), true)
    await until(async () => first.getZoomFactor() === 1 &&
      Math.abs((await metrics(first)).scale - 1) < 0.01, 'Reset Zoom clears layout and pinch')
  }
  win.setBrowserTabViewports(tabs.map((t, i) => ({
    webContentsHandleId: t.webContentsHandleId,
    bounds: { x: 20 + i * 480, y: 80, width: 460, height: 600 }, visible: true,
  })))
  win.showInactive()
  const initial = await metrics(first)
  report.initial = initial
  assert.equal(initial.scale, 1)
  writeFileSync(join(output, 'normal.png'), (await first.capturePage()).toPNG())
  const enlarged = await pinch(first, 2)
  report.enlarged = enlarged
  assert(enlarged.scale > 1.5, 'trackpad pinch must enlarge the visual viewport')
  assert(enlarged.offsetX > 0 && enlarged.offsetY > 0, 'zoom is anchored under the gesture')
  assert.equal(enlarged.width, initial.width, 'pinch must not reflow page layout')
  assert.equal(enlarged.dpr, initial.dpr, 'pinch must not change layout zoom')
  assert.equal(first.getZoomFactor(), 1)
  assert.equal((await metrics(second)).scale, 1, 'split sibling is independent')
  assert.equal((await metrics(win.webContents)).scale, 1, 'shell stays unzoomed')
  assert((await pinch(second, 1.5)).scale > 1.25, 'either split pane can be magnified')
  assert(Math.abs((await metrics(first)).scale - enlarged.scale) < 0.01)
  await pinch(second, 0.1)
  report.cases.push('anchored trackpad zoom, stable layout, independent split sibling and shell')
  writeFileSync(join(output, 'pinched.png'), (await first.capturePage()).toPNG())

  await first.debugger.sendCommand('Input.synthesizeScrollGesture', {
    x: 180, y: 180, yDistance: -120, gestureSourceType: 'mouse',
  })
  await until(async () => {
    const panned = await metrics(first)
    return panned.scrollY + panned.offsetY > enlarged.scrollY + enlarged.offsetY
  }, 'panning while magnified')
  assert(Math.abs((await metrics(first)).scale - enlarged.scale) < 0.01)
  report.cases.push('trackpad panning while magnified')

  const maximum = await pinch(first, 10)
  report.maximum = maximum
  assert(Math.abs(maximum.scale - (process.platform === 'darwin' ? 3 : 4)) < 0.05)
  const minimum = await pinch(first, 0.05)
  assert(Math.abs(minimum.scale - 1) < 0.01, 'pinch back stops at normal size')
  report.cases.push('Chromium platform maximum and 1x minimum')

  first.setZoomFactor(1.25)
  const layoutZoom = await metrics(first)
  assert((await pinch(first, 1.5)).scale > 1.2)
  assert.equal(first.getZoomFactor(), 1.25)
  assert.equal((await metrics(first)).width, layoutZoom.width)
  await reset()
  report.cases.push('keyboard/layout zoom remains independent')
  await pinch(first, 2)
  await reset()
  report.cases.push('production Reset Zoom clears combined and pinch-only magnification')

  first.reload()
  await until(() => !first.isLoading(), 'reload')
  assert((await pinch(first, 2)).scale > 1.5, 'pinch survives reload')
  await first.loadURL(url.replace('127.0.0.1', 'localhost') + 'cross-site')
  assert((await pinch(first, 2)).scale > 1.5, 'pinch survives cross-site navigation')
  report.cases.push('reload and cross-site renderer navigation')

  // Ordinary two-finger scrolling is not converted into zoom.
  await pinch(first, 0.1)
  const beforeScroll = await metrics(first)
  await first.debugger.sendCommand('Input.synthesizeScrollGesture', {
    x: 180, y: 180, yDistance: -200, gestureSourceType: 'mouse',
  })
  await until(async () => (await metrics(first)).scrollY > beforeScroll.scrollY, 'ordinary scrolling')
  assert.equal((await metrics(first)).scale, 1)
  report.cases.push('ordinary trackpad scrolling')

  // The page still owns cancellable ctrl-wheel gestures (maps/canvases).
  await first.executeJavaScript("addEventListener('wheel', e => { if(e.ctrlKey) e.preventDefault() }, {passive:false})")
  assert.equal((await pinch(first, 2)).scale, 1)
  report.cases.push('page-owned cancellable pinch gestures')
  // Send the same real gesture to the shell: it must retain Electron's clamp.
  assert.equal((await pinch(win.webContents, 2)).scale, 1)
  report.cases.push('shell rejects visual pinch')

  legacy = new BrowserWindow({ show: false, frame: false,
    x: display.bounds.x + 60, y: display.bounds.y + 60, width: 800, height: 600,
    webPreferences: { contentviewTag: true, nodeIntegration: true, contextIsolation: false },
  })
  await legacy.loadURL('data:text/html,' + encodeURIComponent(
    `<style>body{margin:0}contentview{position:fixed;left:0;top:0;width:800px;height:600px;display:inline-flex}</style><contentview src="${url}legacy"></contentview>`))
  let guest
  await until(async () => {
    const contentsId = await legacy.webContents.executeJavaScript(
      "document.querySelector('contentview').getWebContentsId()")
    const manager = process._linkedBinding('electron_browser_content_view_manager')
    const guestId = manager.getGuestWebContentsIdForContentsId(contentsId)
    guest = webContents.fromId(guestId > 0 ? guestId : contentsId)
    return guest && guest.getURL() === `${url}legacy` && !guest.isLoading()
  }, 'legacy contentview')
  legacy.showInactive()
  await until(async () => {
    report.legacy = await metrics(guest)
    return report.legacy.width >= 700
  }, 'legacy guest viewport layout')
  assert((await pinch(guest, 2)).scale > 1.5, 'legacy contentviews share native page policy')
  assert.equal((await metrics(legacy.webContents)).scale, 1)
  report.cases.push('legacy contentview guest with fixed-size embedder')
  report.passed = true
}
run().catch(error => { report.error = error.stack || String(error) }).finally(() => {
  writeFileSync(join(output, 'result.json'), JSON.stringify(report, null, 2))
  win?.destroy()
  legacy?.destroy()
  server?.close()
  app.exit(report.passed ? 0 : 1)
})
