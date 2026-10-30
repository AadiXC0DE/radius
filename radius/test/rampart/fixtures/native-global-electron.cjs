/* eslint-disable @typescript-eslint/no-require-imports -- Owned native policy regression. */
/* global require, process, setTimeout */
const { app, BrowserWindow, webContents, dialog, desktopCapturer } = require('electron')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createServer } = require('node:http')
const { performance } = require('node:perf_hooks')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
assert.match(execFileSync('/usr/sbin/sysctl', ['-n', 'hw.model'], { encoding: 'utf8' }), /^VirtualMac/)
const dir = process.env.RAMPART_TEST_DIR
const { toggleRampartPreview } = require(join(dir, 'controller.cjs'))
const report = { passed: false, electron: process.versions.electron, cases: [], screenChecks: [] }
const windows = []
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
app.setPath('userData', join(dir, 'profile'))
app.on('window-all-closed', () => {})
dialog.showMessageBox = async options => { throw Error(options.message) }
let server
function red(image) {
  const bytes = image.toBitmap(); let count = 0
  for (let i = 0; i < bytes.length; i += 4) if (bytes[i + 2] > 130 && bytes[i + 1] < 75 && bytes[i] < 90) count++
  return count
}
async function pageImage(contents) {
  try { return await contents.capturePage() }
  catch (error) {
    // A dormant renderer has no Viz surface until its first restored frame.
    // Treat that explicit capture result as pending, never as a passing sample.
    if (String(error).includes('UnknownVizError')) return null
    throw error
  }
}
async function protectedPixels(contents) {
  const image = await pageImage(contents)
  if (!image) return false
  const bytes = image.toBitmap(); let green = 0
  for (let i = 0; i < bytes.length; i += 4) if (bytes[i + 1] > 100 && bytes[i + 2] < 85 && bytes[i] < 100) green++
  return !image.isEmpty() && red(image) === 0 && green > 100
}
async function until(check, label, timeout = 15000) {
  const end = Date.now() + timeout
  while (Date.now() < end) { if (await check()) return; await delay(25) }
  throw Error(`Timed out: ${label}`)
}
async function createWindow(ids) {
  const window = new BrowserWindow({ show: false, x: 20, y: 20, width: 800, height: 650,
    webPreferences: { sandbox: true, preload: join(dir, 'shell-preload.cjs') },
    browserTabSessionWindow: { version: 3, tabs: ids.map(id => ({ id, url: 'about:blank' })), groups: [], activeTabId: ids[0] },
    browserTabSessionOptions: { maxTabs: ids.length } })
  windows.push(window)
  const image = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="650" height="80"><text x="20" y="50" font-size="30" fill="#dc0010">fictional@example.net</text></svg>')
  const markup = `<title>Rampart global policy fixture</title><body style="background:white;color:#008c38;font:28px Arial"><p>Public browser shell</p><div id="placeholder"></div><script>window.fixtureImage=${JSON.stringify(image)}</script><script>${readFileSync(join(dir, 'shell-renderer.js'), 'utf8')}</script>`
  await window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(markup))
  const tabs = window.getBrowserTabs().map(tab => webContents.fromId(tab.webContentsHandleId))
  return { window, tabs }
}
function show(window, tabs) {
  assert(window.setBrowserTabViewports(tabs.map((contents, i) => ({ webContentsHandleId: contents.id,
    bounds: { x: i * 390, y: 0, width: tabs.length === 1 ? 800 : 390, height: 600 }, visible: true }))))
  window.showInactive()
}
async function screenImage(window, name, expectPublic = false) {
  const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 800, height: 650 } })
  const source = sources.find(source => source.id === window.getMediaSourceId())
  assert(source && !source.thumbnail.isEmpty(), 'Own-window capture is required to validate presentation')
  writeFileSync(join(dir, `${name}.png`), source.thumbnail.toPNG())
  const pixels = red(source.thumbnail)
  let green = 0
  const bytes = source.thumbnail.toBitmap()
  for (let i = 0; i < bytes.length; i += 4) if (bytes[i + 1] > 100 && bytes[i + 2] < 85 && bytes[i] < 100) green++
  report.screenChecks.push({ name, redPixels: pixels, greenPixels: green })
  if (expectPublic) assert(green > 100, 'A stale native cover must not hide approved public text')
  return pixels
}
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  let requests = 0
  server = createServer((req, res) => {
    requests++
    res.writeHead(200, { 'Content-Type': 'text/html' })
    const child = req.url === '/child'
    res.end(`<!doctype html><style>body{background:white;color:#008c38;font:28px Arial;margin:24px} .private{color:#dc0010}input{color:#008c38}</style>
      <p>Public text</p><p class="private">fictional@example.net</p><input id="form" value="unsaved public draft"><div style="height:1000px"></div>
      ${child ? '' : `<iframe src="http://localhost:${server.address().port}/child"></iframe>`}`)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}/`
  const first = await createWindow(['a', 'b'])
  const second = await createWindow(['c'])
  await until(async () => red(await first.window.webContents.capturePage()) > 100, 'mounted shell screenshot positive control')
  const all = [...first.tabs, ...second.tabs]
  for (const contents of all) {
    const owner = first.tabs.includes(contents) ? first.window : second.window
    show(owner, [contents]); await contents.loadURL(url)
    await until(async () => red(await contents.capturePage()) > 100, 'unprotected positive control')
    await contents.executeJavaScript('window.sentinel = 42; document.querySelector("#form").value = "kept draft"')
  }
  const dormant = first.window.createBrowserTab({ url, active: false })
  assert(dormant)
  const dormantContents = webContents.fromId(dormant.webContentsHandleId)
  await until(() => !dormantContents.isLoading() && dormantContents.getURL() === url, 'discard fixture loaded')
  assert.equal(first.window.discardBrowserTab(dormant.id)?.discarded, true)
  const lazyIds = first.window.createBrowserTabs({ count: 2, url, active: false,
    lazyBrowserTabs: true, resultMode: 'ids', emitCreatedEvents: false })
  const lazyContents = lazyIds.map(id => webContents.fromId(id))
  for (const contents of lazyContents) assert.equal(contents.getLastWebPreferences(), null,
    'A restored tab wrapper exists before native preferences are initialized')
  second.window.hide(); show(first.window, [first.tabs[0]])
  assert(await screenImage(first.window, 'before-enabled') > 100, 'screen capture must see private text before protection')
  const beforeRequests = requests
  report.fences = []
  report.visibility = []
  for (const contents of all) {
    report.visibility.push({ id: contents.id, backgroundThrottling: contents.getBackgroundThrottling(),
      state: await contents.executeJavaScript('document.visibilityState') })
    for (const frame of contents.mainFrame.framesInSubtree) {
      const waitForFrame = frame._waitForTextPaintGateFrame
      frame._waitForTextPaintGateFrame = async function () {
        const fence = { contents: contents.id, main: !frame.parent, process: frame.processId, routing: frame.routingId, ready: null }
        report.fences.push(fence)
        const ready = await waitForFrame.call(frame)
        fence.ready = ready
        return ready
      }
    }
  }
  // The host applies its cover while the renderer cannot process the policy.
  const active = first.tabs[0]
  const stalled = new Promise(resolve => {
    const listener = (event) => {
      if (event.message === 'rampart-stall') { active.removeListener('console-message', listener); resolve() }
    }
    active.on('console-message', listener)
  })
  const script = active.executeJavaScript('console.log("rampart-stall"); { const end = performance.now() + 3000; while(performance.now() < end) {} }')
  await stalled
  await toggleRampartPreview()
  for (const { window } of [first, second]) {
    assert.equal(await window.webContents.executeJavaScript('document.querySelector("#cached-preview") === null'), true,
      'Real preload acknowledgement follows synchronous React placeholder removal, including hidden windows')
  }
  assert(all.every(contents => contents.getLastWebPreferences().textPaintGate), 'all preexisting tabs receive the native policy')
  assert(active.textPaintGatePresentationBlocked, 'activation is blocked until an actual post-policy frame')
  assert.equal(await screenImage(first.window, 'during-stalled-enable'), 0, 'old visible pixels must be covered while the renderer is stalled')
  await script
  try {
    await until(() => !active.textPaintGatePresentationBlocked, 'activated protected frame releases the native cover')
  } catch (error) {
    // Record a bounded diagnostic intervention while still failing this case.
    report.beforeThrottleDiagnostic = JSON.parse(JSON.stringify(report.fences))
    active.setBackgroundThrottling(false)
    await delay(1000)
    report.releasedWithoutThrottling = !active.textPaintGatePresentationBlocked
    throw error
  }
  assert.equal(requests, beforeRequests, 'enabling preview must not reload pages')
  assert.equal(first.window.getBrowserTab(dormant.id).discarded, true, 'enabling preview must not wake discarded tabs')
  for (const contents of lazyContents) {
    assert.equal(contents.getLastWebPreferences(), null, 'enabling must not create partial preferences')
    assert.equal(first.window.getBrowserTab(contents.id).materialized, false, 'enabling must not materialize lazy tabs')
  }
  for (const contents of all) {
    const owner = first.tabs.includes(contents) ? first.window : second.window
    show(owner, [contents])
    await until(() => !contents.textPaintGatePresentationBlocked, 'sleeping tab produces a protected frame after selection')
    await until(() => protectedPixels(contents), 'real model conceals private spans')
    assert.deepEqual(await contents.executeJavaScript('[window.sentinel, document.querySelector("#form").value]'), [42, 'kept draft'])
  }
  report.cases.push('existing tabs across windows; no reload; preserved form state; sleeping tab activation')
  show(first.window, [lazyContents[0]])
  await until(() => protectedPixels(lazyContents[0]), 'wrapped lazy tab loads under the enabled policy with the real model')
  assert.equal(lazyContents[0].getLastWebPreferences().textPaintGate, true)
  assert.equal(await screenImage(first.window, 'lazy-protected', true), 0)
  report.cases.push('wrapped lazy tabs stay dormant on enable and materialize with classified private spans')
  second.window.hide()
  let unsafeFrames = 0, frames = 0
  for (const contents of first.tabs) contents.beginFrameSubscription(false, image => {
    if (!contents.textPaintGatePresentationBlocked) { frames++; if (red(image) > 25) unsafeFrames++ }
  })
  for (let i = 0; i < 12; i++) { show(first.window, [first.tabs[i % 2]]); await delay(70) }
  show(first.window, first.tabs)
  await delay(250)
  for (const contents of first.tabs) contents.endFrameSubscription()
  assert(frames > 2); assert.equal(unsafeFrames, 0)
  assert.equal(await screenImage(first.window, 'split-protected', true), 0)
  report.cases.push('rapid tab switching; split panes')
  report.frames = { frames, unsafeFrames }
  show(first.window, [active])
  await active.loadURL(`${url}?navigation`)
  await until(() => !active.textPaintGatePresentationBlocked, 'navigation releases its native cover')
  await until(() => protectedPixels(active), 'navigation has classified public text')
  assert.equal(await screenImage(first.window, 'navigation-protected', true), 0)
  report.cases.push('navigation cannot retain a stale native cover')
  const resumed = first.window.getBrowserTab(dormant.id).webContents
  assert(resumed, 'discarded tab retains its native wrapper')
  show(first.window, [resumed])
  await until(() => protectedPixels(resumed), 'discarded tab resumes under the current policy')
  assert.equal(resumed.getLastWebPreferences().textPaintGate, true)
  assert.equal(await screenImage(first.window, 'resumed-protected', true), 0)
  report.cases.push('discarded tab stays asleep on enable and resumes protected')
  const created = first.window.createBrowserTab({ url, active: false })
  assert(created, 'native create tab')
  const newContents = webContents.fromId(created.webContentsHandleId)
  assert.equal(newContents.getLastWebPreferences().textPaintGate, true, 'creation inherits before loading')
  show(first.window, [newContents])
  await until(() => !newContents.isLoadingMainFrame() && newContents.getURL() === url, 'new tab navigation')
  await until(() => protectedPixels(newContents), 'new tab protected')
  report.cases.push('new tab inherits before first navigation')
  const restored = await createWindow(['restored'])
  assert.equal(restored.tabs[0].getLastWebPreferences().textPaintGate, true)
  show(restored.window, restored.tabs); await restored.tabs[0].loadURL(url)
  await until(() => protectedPixels(restored.tabs[0]), 'restored tab protected')
  report.cases.push('restored window inherits policy')
  await toggleRampartPreview()
  for (const contents of [...all, resumed, newContents, lazyContents[0], ...restored.tabs]) assert.equal(contents.getLastWebPreferences().textPaintGate, false)
  assert.equal(lazyContents[1].getLastWebPreferences(), null, 'global disable also preserves lazy initialization')
  assert.equal(first.window.getBrowserTab(lazyContents[1].id).materialized, false)
  show(first.window, [lazyContents[1]])
  await until(async () => {
    const image = await pageImage(lazyContents[1])
    return image && red(image) > 100
  }, 'lazy tab loads with the latest disabled policy')
  assert.equal(lazyContents[1].getLastWebPreferences().textPaintGate, false)
  await until(async () => red(await restored.tabs[0].capturePage()) > 100, 'global disable restores text')
  report.cases.push('global disable')

  show(first.window, [active])
  await active.loadURL(`${url}?child-crash`)
  const child = active.mainFrame.frames[0]
  assert.notEqual(child.osProcessId, active.getOSProcessId(), 'crash fixture must have a separate child renderer')
  const setEnabled = active.setTextPaintGateEnabled
  let partialFailure = false
  active.setTextPaintGateEnabled = async function (enabled) {
    try { return await setEnabled.call(this, enabled) }
    catch (error) { partialFailure = true; throw error }
  }
  child.setTextPaintGateEnabled = async () => {
    process.kill(child.osProcessId, 'SIGKILL')
    await delay(100)
    return false
  }
  await toggleRampartPreview()
  await until(() => partialFailure, 'all-frame activation reports the child crash')
  await until(() => !active.textPaintGatePresentationBlocked, 'surviving page releases the presentation cover')
  await until(() => protectedPixels(active), 'surviving page model reader restores public text and conceals private text')
  assert.equal(active.mainFrame.frames.length, 1, 'crashed iframe stays in the document')
  assert.equal(active.getLastWebPreferences().textPaintGate, true)
  assert.equal(await screenImage(first.window, 'child-crash-protected', true), 0)
  report.cases.push('partial activation failure retains the surviving page model reader and releases its cover safely')
  active.setTextPaintGateEnabled = setEnabled

  // A hung shell still owns a WebContents, but cannot acknowledge cache IPC.
  // Turning preview off must release responsive tabs before that shell wakes.
  const shell = second.window.webContents
  const shellStalled = new Promise(resolve => {
    const listener = event => {
      if (event.message === 'rampart-shell-stall') { shell.removeListener('console-message', listener); resolve() }
    }
    shell.on('console-message', listener)
  })
  const shellScript = shell.executeJavaScript('console.log("rampart-shell-stall"); { const end = performance.now() + 2500; while(performance.now() < end) {} }')
  await shellStalled
  const disablingStarted = performance.now()
  await toggleRampartPreview()
  report.stalledShellDisableMs = performance.now() - disablingStarted
  assert(report.stalledShellDisableMs < 1000, 'disabling must not wait for a stalled shell acknowledgement')
  assert.equal(active.getLastWebPreferences().textPaintGate, false)
  await until(async () => red(await active.capturePage()) > 100, 'responsive page restores text while another shell is stalled', 1000)
  await shellScript
  assert.equal(active.getLastWebPreferences().textPaintGate, false, 'late shell work cannot restore a superseded policy')
  report.cases.push('stalled shell cannot block global disable or responsive text recovery')
  report.passed = true
}).catch(error => { report.error = String(error.stack || error) }).finally(() => {
  for (const window of windows) if (!window.isDestroyed()) window.destroy()
  server?.closeAllConnections(); server?.close()
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
})
