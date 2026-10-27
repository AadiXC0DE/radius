/* eslint-disable @typescript-eslint/no-require-imports -- Owned Electron fixture. */
/* global require, process, performance, setTimeout */
const { app, BrowserWindow, screen, webContents } = require('electron')
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync, existsSync } = require('node:fs')
const { join } = require('node:path')
const { spawn } = require('node:child_process')
const dir = process.env.RADIUS_SPACES_TEST_DIR
const { ProfileSpacesController } = require(join(dir, 'controller.cjs'))
const { NativeSpaceCommandRouter } = require(join(dir, 'commands.cjs'))
const addon = require(join(dir, 'native_browser_shell_bridge.node'))
const { probe } = require(join(dir, 'controls.node'))
const seed = JSON.parse(readFileSync(process.env.RADIUS_SPACES_STATE_FIXTURE, 'utf8'))
app.setPath('userData', join(dir, 'fresh-user-data'))
app.on('window-all-closed', () => {})
const profiles = [
  { id: 'work', name: 'Work', color: '#8f84da' },
  { id: 'personal', name: 'Personal', color: '#d48591' },
  { id: 'research', name: 'Research', color: '#669f91' },
]
const windows = [], loads = new Map(), states = new Map(), errors = []
const report = { switches: [], commands: [], errors, windowMutationsDuringSwitch: 0, personalDataAccessed: false, globalInputUsed: false,
  timingScope: 'switches measure synchronous engine/native presentation only; commands include profile readiness',
  versions: process.versions, executable: process.execPath }
const rows = Math.max(2, Math.min(500, Number(process.env.RADIUS_SPACES_PROJECTED_ROWS) || 200))
report.projectedRows = rows
let host, active, bounds, switching = false
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(predicate, label) {
  const deadline = performance.now() + 15_000
  while (!predicate()) { if (performance.now() >= deadline) throw new Error(`Timed out: ${label}`); await delay(10) }
}
function makeWindow(id) {
  const w = new BrowserWindow({ ...bounds, show: false, frame: false,
    webPreferences: { partition: `owned-${id}-shell`, nodeIntegration: true, contextIsolation: false, contentviewTag: true },
    browserTabSessionOptions: { partition: `owned-${id}-content`, maxTabs: 2 },
    browserTabSessionWindow: { version: 3, groups: [], activeTabId: `${id}-1`, tabs: [1, 2].map(i => ({
      id: `${id}-${i}`, url: `data:text/html,${encodeURIComponent(`<body style="font:20px system-ui"><h1>${id} ${i}</h1><textarea>Unsent ${id}</textarea></body>`)}`,
    })) } })
  w.profile = id
  windows.push(w)
  if (!host) host = w
  else assert(w.setBrowserWindowPresentationHost(host))
  for (const method of ['show', 'showInactive', 'hide', 'setBounds', 'setFullScreen']) {
    const original = w[method].bind(w)
    w[method] = (...args) => { if (switching) report.windowMutationsDuringSwitch++; return original(...args) }
  }
  const loaded = (async () => {
    await w.loadURL(`data:text/html,${encodeURIComponent(`<title>Owned profile renderer</title><input id="shell-draft" value="Unsent shell ${id}">`)}`)
    await until(() => w.getBrowserTabs().length === 2 && w.getBrowserTabs().every(t => t.webContents && !t.loading), `tabs ${id}`)
    const tabs = w.getBrowserTabs(), p = profiles.find(p => p.id === id)
    const state = { ...seed, shellId: `retained-${id}`, revision: 1, nativeRevision: 1, nativeLayoutRevision: 1,
      profileName: p.name, accentColor: p.color, dark: process.env.RADIUS_SPACES_DARK === '1',
      spaces: profiles.map(p => ({ ...p, active: p.id === id })), sidebarWidth: 260, sidebarMinimumWidth: 180,
      sidebarCollapsed: false, contentFullscreen: false, browserContentHidden: false,
      activeTabId: tabs[0].webContentsHandleId, tabGroups: [], tabSections: [],
      tabs: Array.from({ length: rows }, (_, i) => ({ ...seed.tabs[0],
        tabId: i < 2 ? tabs[i].webContentsHandleId : 200_000 + i,
        title: `${p.name} ${i === 0 ? 'Notes' : `tab ${i + 1}`}`, url: 'about:blank', active: i === 0,
        pinned: false, favicons: [], audible: false, canGoBack: false })),
      splitLayout: { slots: [], activeSlotId: null, focusedCellId: null }, splitPaneToolbars: [],
      singlePaneLayout: { ...seed.singlePaneLayout, enabled: true, targetWebContentsId: tabs[0].webContentsHandleId },
    }
    states.set(w.id, state)
    const route = new NativeSpaceCommandRouter({ current: () => w.isDestroyed() ? null : state,
      select: profileId => controller.switchTo(w, profileId), acknowledge: result => {
        if (result.status !== 'accepted') errors.push(result.message)
        addon.acknowledgeNativeBrowserShellCommand(state.shellId, JSON.stringify(result))
      } })
    assert(addon.showNativeBrowserShell(state.shellId, host.getNativeWindowHandle(), JSON.stringify(state), raw => {
      const intent = JSON.parse(raw)
      if (intent.action === 'select-space') {
        const started = performance.now()
        const liveRuntimeCount = windows.length
        route.dispatch(intent).then(() => report.commands.push({ from: id,
          milliseconds: performance.now() - started, createdRuntime: windows.length > liveRuntimeCount }))
          .catch(e => errors.push(e.stack))
      }
    }, raw => {
      const geometry = JSON.parse(raw)
      if (w.isDestroyed() || !geometry.viewportRect) return
      assert(w.setBrowserTabViewports([{ webContentsHandleId: tabs[0].webContentsHandleId,
        bounds: geometry.viewportRect, visible: true, cornerRadii: [12, 12, 12, 12] }]))
    }))
    assert(addon.setNativeBrowserShellSpacePresented(state.shellId, w === host))
    await until(() => w.getBrowserViewportPresentation().viewportCount === 1, `native viewport ${id}`)
    w.identities = w.getBrowserTabs().map(t => ({ id: t.id, windowId: t.windowId, handle: t.webContentsHandleId }))
    return w
  })()
  loads.set(w.id, loaded)
  return w
}
const controller = new ProfileSpacesController({ spaceId: w => w.profile,
  hasSpace: id => profiles.some(p => p.id === id), create: makeWindow, ready: w => loads.get(w.id),
  ...(process.env.RADIUS_SPACES_PREWARM_TEST === '1' ? { prewarm: {
    candidates: () => profiles.map(p => p.id), create: makeWindow,
    schedule: work => { const timer = setTimeout(work, 0); return () => clearTimeout(timer) },
    discard: w => { if (!w.isDestroyed()) w.destroy() },
  } } : {}),
  present: (from, to) => {
    const start = performance.now(), direction = profiles.findIndex(p => p.id === to.profile) < profiles.findIndex(p => p.id === from.profile) ? -1 : 1
    switching = true
    let engineEnd
    try {
      assert(host.presentBrowserViewportSource(to))
      engineEnd = performance.now()
      assert(addon.presentNativeBrowserShellSpace(states.get(from.id).shellId, states.get(to.id).shellId, direction))
    } finally { switching = false }
    const end = performance.now()
    report.switches.push({ from: from.profile, to: to.profile, milliseconds: end - start,
      engineMs: engineEnd - start, shellMs: end - engineEnd })
  }, selected: id => { active = windows.find(w => w.profile === id) } })

app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display)
  bounds = { x: display.bounds.x + 40, y: display.bounds.y + 40, width: 980, height: 700 }
  active = makeWindow('work')
  probe(host.getNativeWindowHandle(), 'seed-preferences', '260')
  await loads.get(host.id)
  host.setTitle('Owned Stable Space Host')
  host.showInactive()
  const handle = host.getNativeWindowHandle(), hostBounds = host.getBounds()
  if (process.env.RADIUS_SPACES_PREWARM_TEST === '1') {
    controller.schedulePrewarm(host)
    await until(() => windows.length === 2, 'one bounded prewarm candidate')
    await loads.get(windows[1].id)
    await delay(150)
    assert.equal(windows.length, 2)
    assert.equal(windows.filter(w => w.isVisible()).length, 1)
    assert.equal(active.profile, 'work')
    report.prewarmedProfile = windows[1].profile
  }
  for (const id of ['personal', 'research', 'work', 'personal', 'research', 'work']) {
    probe(handle, 'click', `radius.native-shell.space.${id}`)
    await until(() => active.profile === id, `native dot ${id}`)
    await delay(120)
  }
  for (const id of ['personal', 'work', 'research', 'work']) await controller.switchTo(active, id)
  await delay(150)
  for (const w of windows) {
    assert.deepEqual(w.getBrowserTabs().map(t => ({ id: t.id, windowId: t.windowId, handle: t.webContentsHandleId })), w.identities)
    const t = w.getBrowserTabs()[0]
    assert.equal(await t.webContents.executeJavaScript("document.querySelector('textarea').value"), `Unsent ${w.profile}`)
    assert.equal(BrowserWindow.fromWebContents(w.webContents), w)
    assert.equal(w.getBrowserViewportPresentation().mainRendererInHost, true)
    assert.equal(await w.webContents.executeJavaScript("document.querySelector('#shell-draft').value"), `Unsent shell ${w.profile}`)
  }
  assert.equal(windows.filter(w => w.isVisible()).length, 1)
  assert.deepEqual(host.getNativeWindowHandle(), handle)
  assert.deepEqual(host.getBounds(), hostBounds)
  report.geometry = JSON.parse(probe(handle, 'geometry', ''))
  if (process.env.RADIUS_SPACES_CAPTURE) {
    const geometryPath = join(dir, 'sidebar-geometry.json'), readyPath = join(dir, 'capture-ready.json')
    writeFileSync(geometryPath, JSON.stringify(report.geometry))
    const recorder = spawn(process.env.RADIUS_SPACES_CAPTURE, ['--mode', 'duration', '--pid', String(process.pid),
      '--bundle-id', 'com.github.Electron', '--geometry-file', geometryPath, '--output-dir', join(dir, 'capture'),
      '--ready-file', readyPath, '--duration', '2', '--fps', '100'], { stdio: ['ignore', 'pipe', 'pipe'] })
    let log = ''; recorder.stdout.on('data', d => { log += d }); recorder.stderr.on('data', d => { log += d })
    const complete = new Promise(resolve => recorder.once('exit', resolve))
    await until(() => existsSync(readyPath) || recorder.exitCode !== null, 'first sidebar capture frame')
    assert.equal(recorder.exitCode, null, log)
    assert.equal(Number(JSON.parse(readFileSync(readyPath, 'utf8')).windowID), report.geometry.windowID)
    report.motionEvent = JSON.parse(probe(handle, 'geometry', ''))
    await controller.switchTo(active, 'personal')
    await delay(200)
    assert.equal(probe(handle, 'inspect', 'radius.space.transition'), 'null')
    assert.equal(await complete, 0, log)
    writeFileSync(join(dir, 'capture.log'), log)
  }
  const target = active.getBrowserTabs()[0]
  assert(active.focusBrowserTabViewport(target.webContentsHandleId, { preserveWindowActivation: true }))
  const topology = webContents._getContentViewHandleDevToolsTopologyForTest(target.webContentsHandleId)
  assert.equal(topology.renderWidgetNativeView.windowNumber, report.geometry.windowID)
  assert.equal(report.windowMutationsDuringSwitch, 0)
  assert.equal(errors.length, 0, errors.join('\n'))
  report.passed = true
}).catch(error => { report.passed = false; errors.push(error.stack) }).finally(async () => {
  if (process.env.RADIUS_NATIVE_PERFORMANCE_TRACE === '1') report.nativeTraces = [...states.values()].map(state => ({
    shellId: state.shellId, trace: JSON.parse(addon.getNativeBrowserShellPerformanceTraceForTest(state.shellId)),
  }))
  for (const state of states.values()) addon.hideNativeBrowserShell(state.shellId)
  for (const w of [...windows].reverse()) if (!w.isDestroyed()) w.destroy()
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
})
