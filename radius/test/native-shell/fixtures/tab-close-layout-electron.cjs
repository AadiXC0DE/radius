/* global require, process, __dirname, setTimeout, clearTimeout */
/* eslint-disable @typescript-eslint/no-require-imports -- Owned Electron regression fixture. */
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync, mkdirSync, existsSync } = require('node:fs')
const { join } = require('node:path')
const { spawn } = require('node:child_process')
const { app, BrowserWindow, screen } = require('electron')
const output = process.env.RADIUS_TAB_CLOSE_RUN_DIR
const addon = require(join(output, 'native_browser_shell_bridge.node'))
const { probe } = require(join(output, 'controls.node'))
const fixture = JSON.parse(readFileSync(join(__dirname,
  '../../../native/macos-native-browser-shell/src/swift/Tests/RadiusNativeTabsTests/Fixtures/native-shell-protocol-state.generated.json')))
app.setPath('userData', join(output, 'owned-profile'))
app.on('window-all-closed', () => {})
const pause = ms => new Promise(done => setTimeout(done, ms))
const report = { passed: false, versions: process.versions, cases: [], errors: [], globalInputUsed: false }
let win, recorder
async function waitFor(check, message) {
  for (let i = 0; i < 500; i++) { if (check()) return; await pause(10) }
  throw Error(`Timed out: ${message}`)
}
async function runCase({ name, count, closingIndex, activeIndex, trackingIndex, pinned = false, bottom = true, top = false }) {
  const dir = join(output, name); mkdirSync(dir)
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display)
  win = new BrowserWindow({ x: display.bounds.x + 40, y: display.bounds.y + 40,
    width: 1000, height: 650, show: false, frame: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, contentviewTag: true },
    browserTabSessionWindow: { version: 3, groups: [], activeTabId: `tab-${activeIndex}`,
      tabs: Array.from({ length: count }, (_, i) => ({ id: `tab-${i}`, pinned: pinned && i === 0,
        url: `data:text/html,<title>Tab ${i + 1}</title><body style="background:white">Owned test page</body>` })) },
    browserTabSessionOptions: { maxTabs: count } })
  await win.loadURL('data:text/html,<title>Owned close-layout test</title>')
  await waitFor(() => win.getBrowserTabs().length === count && win.getBrowserTabs().every(t => t.webContents && !t.loading), 'native tabs')
  const ids = win.getBrowserTabs().map(t => t.webContentsHandleId)
  const handle = win.getNativeWindowHandle()
  const foreground = probe(handle, 'foreground', '')
  probe(handle, 'seed-preferences', '320')
  await win.webContents.executeJavaScript(`window.webContents.getAll({adopt:true}); window.webContents.activateTab(${ids[activeIndex]}); void 0`)
  let revision = 0
  async function readState() {
    const native = await win.webContents.executeJavaScript(`(() => { const ns=window.webContents;
      const s=ns.getCurrentWindowSnapshot(); return {active:s.activeTabId,revision:s.revision,layoutRevision:s.layoutRevision,layout:ns.getTabLayout()}; })()`)
    return { ...fixture, shellId: name, revision: ++revision, nativeRevision: native.revision,
      nativeLayoutRevision: native.layoutRevision, activeTabId: native.active, splitLayout: native.layout,
      sidebarWidth: 320, sidebarCollapsed: false, dark: name === 'last', tabGroups: [], tabSections: [], splitPaneToolbars: [],
      chatPanel: { mode: 'closed', surfaceId: null, browserViewId: null, conversationId: null },
      singlePaneLayout: { ...fixture.singlePaneLayout, enabled: true, targetWebContentsId: native.active },
      tabs: win.getBrowserTabs().map(t => ({ ...fixture.tabs[0], agentControlId: undefined, tabId: t.webContentsHandleId,
        title: `Tab ${ids.indexOf(t.webContentsHandleId) + 1}`, url: t.url, active: t.webContentsHandleId === native.active,
        pinned: t.pinned, favicons: [], loading: false })) }
  }
  let state = await readState()
  assert(addon.showNativeBrowserShell(name, handle, JSON.stringify(state), () => {}, () => {}))
  const bounds = win.getBounds()
  assert(bounds.x >= display.bounds.x && bounds.y >= display.bounds.y
    && bounds.x + bounds.width <= display.bounds.x + display.bounds.width
    && bounds.y + bounds.height <= display.bounds.y + display.bounds.height)
  win.showInactive(); await pause(150)
  const target = `radius.native-shell.tab.${ids[trackingIndex]}`
  if (bottom) probe(handle, 'scroll-bottom', target)
  if (top) probe(handle, 'scroll-top-row', `radius.native-shell.tab.${ids[closingIndex]}`)
  const geometry = JSON.parse(probe(handle, 'geometry', ''))
  writeFileSync(join(dir, 'sidebar-geometry.json'), JSON.stringify(geometry))
  if (process.env.RADIUS_TAB_CLOSE_RECORDER) {
    recorder = spawn(process.env.RADIUS_TAB_CLOSE_RECORDER, ['--mode', 'duration', '--pid', String(process.pid),
      '--bundle-id', 'com.github.Electron', '--geometry-file', join(dir, 'sidebar-geometry.json'),
      '--output-dir', join(dir, 'capture'), '--duration', '1.5', '--fps', '100', '--hide-cursor',
      '--ready-file', join(dir, 'capture-ready.json')])
    let captureLog = ''
    recorder.stdout.on('data', d => { captureLog += d }); recorder.stderr.on('data', d => { captureLog += d })
    recorder.once('exit', () => writeFileSync(join(dir, 'recorder.log'), captureLog))
    await waitFor(() => existsSync(join(dir, 'capture-ready.json')) || recorder.exitCode !== null, 'capture barrier')
    assert.equal(recorder.exitCode, null, captureLog)
  }
  await pause(100)
  const sample = () => JSON.parse(probe(handle, 'sample-layout', target))
  const before = sample()
  const nextActive = ids[closingIndex === count - 1 ? closingIndex - 1 : closingIndex + 1]
  const closed = win.closeBrowserTabFastIfNoBeforeUnload(ids[closingIndex], { activateTabId: nextActive })
  assert.equal(closed.closed, true)
  state = await readState()
  assert(addon.updateNativeBrowserShell(name, JSON.stringify(state)))
  const entry = { name, before, immediate: sample(), samples: [], remaining: state.tabs.length }
  report.cases.push(entry)
  for (let i = 0; i < 30; i++) {
    await pause(5)
    entry.samples.push(sample())
    if (i === 3) {
      state = { ...state, revision: ++revision, tabs: state.tabs.map(t => ({ ...t, title: `${t.title} updated` })) }
      assert(addon.updateNativeBrowserShell(name, JSON.stringify(state)))
    }
  }
  const final = entry.samples.at(-1)
  entry.jump = Math.abs(entry.immediate.y - before.y)
  entry.excursion = Math.max(...entry.samples.map(s => Math.max(0,
    Math.min(before.y, final.y) - s.y, s.y - Math.max(before.y, final.y))))
  if (entry.jump > 1 || entry.excursion > 1) report.errors.push({ name, jump: entry.jump, excursion: entry.excursion })
  assert.equal(entry.remaining, count - 1)
  assert.equal(probe(handle, 'foreground', ''), foreground)
  assert.equal(win.isFocused(), false)
  const afterGeometry = JSON.parse(probe(handle, 'geometry', ''))
  assert.deepEqual(afterGeometry.rect, geometry.rect)
  writeFileSync(join(dir, 'samples.json'), JSON.stringify(entry, null, 2))
  if (recorder) {
    await waitFor(() => recorder.exitCode !== null, 'capture completion')
    assert.equal(recorder.exitCode, 0)
    const manifest = JSON.parse(readFileSync(join(dir, 'capture/manifest.json')))
    assert.equal(manifest.valid, true)
    assert.deepEqual(manifest.failureReasons, [])
    assert.equal(manifest.targetWindowID, geometry.windowID)
    for (const segment of manifest.segments) {
      assert.deepEqual(segment.sourceRect, geometry.rect)
      assert.equal(segment.encodedWidth, geometry.rect.width * geometry.devicePixelRatio)
      assert.equal(segment.encodedHeight, geometry.rect.height * geometry.devicePixelRatio)
    }
    entry.captureValidity = { valid: manifest.valid, deliveredFrames: manifest.deliveredFrameCount,
      uniqueFrames: manifest.visuallyUniqueFrameCount }
    const frames = readFileSync(join(dir, 'capture/frames.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
    const events = [{ event: 'before-close', ...before }, { event: 'immediate', ...entry.immediate },
      ...entry.samples.map((s, i) => ({ event: `sample-${i}`, ...s }))].map(s => {
      const timestamp = BigInt(s.hostAbsoluteNs)
      const beforeFrame = frames.findLast(f => BigInt(f.displayTimeNs) <= timestamp)
      const afterFrame = frames.find(f => BigInt(f.displayTimeNs) >= timestamp)
      return { ...s, before: beforeFrame, after: afterFrame,
        frameBracketNs: beforeFrame && afterFrame
          ? String(BigInt(afterFrame.displayTimeNs) - BigInt(beforeFrame.displayTimeNs)) : null }
    })
    writeFileSync(join(dir, 'correlation.json'), JSON.stringify({ clock: 'mach_absolute_time', events }, null, 2))
    recorder = undefined
  }
  addon.hideNativeBrowserShell(name); win.destroy(); win = undefined
}
async function run() {
  app.setActivationPolicy('accessory')
  await runCase({ name: 'middle', count: 30, closingIndex: 25, activeIndex: 25, trackingIndex: 27 })
  await runCase({ name: 'last', count: 30, closingIndex: 29, activeIndex: 29, trackingIndex: 28 })
  await runCase({ name: 'pinned', count: 5, closingIndex: 0, activeIndex: 0, trackingIndex: 2, pinned: true, bottom: false })
  await runCase({ name: 'top-edge', count: 30, closingIndex: 14, activeIndex: 14, trackingIndex: 15, bottom: false, top: true })
  report.passed = report.errors.length === 0
}
const timer = setTimeout(() => finish(new Error('Close-layout fixture timed out')), 65_000)
function finish(error) {
  clearTimeout(timer)
  if (error) report.errors.push(String(error.stack || error))
  if (recorder) recorder.kill('SIGTERM')
  if (win && !win.isDestroyed()) win.destroy()
  writeFileSync(join(output, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed && !error ? 0 : 1)
}
app.whenReady().then(run).then(() => finish(), finish)
