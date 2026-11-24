/* global require, process, __dirname, setTimeout, clearTimeout */
/* eslint-disable @typescript-eslint/no-require-imports -- Owned Electron integration fixture. */
const assert = require('node:assert/strict')
const { app, BrowserWindow, screen } = require('electron')
const { existsSync, readFileSync, writeFileSync } = require('node:fs')
const { execFileSync, spawn } = require('node:child_process')
const { join } = require('node:path')
const output = process.env.RADIUS_FOCUS_SIDEBAR_OUTPUT
const addon = require(join(output, 'native_browser_shell_bridge.node'))
const { probe } = require(join(output, 'controls.node'))
const fixture = JSON.parse(readFileSync(join(__dirname,
  '../../../native/macos-native-browser-shell/src/swift/Tests/RadiusNativeTabsTests/Fixtures/native-shell-protocol-state.generated.json')))
const report = { passed: false, cases: [], intents: [], globalInputUsed: false, versions: process.versions }
app.setPath('userData', join(output, 'owned-profile'))
app.on('window-all-closed', () => {})
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
let win, shellId = 'focus-sidebar', state, failure, operations = Promise.resolve(), claimed = true, collapsed = false
let capture, captureDone
const capturePath = join(output, 'interaction')
const capturePause = async handle => {
  if (!capture) return
  // Hold the process-local hover for the recording; the physical cursor stays
  // on the user's display and would otherwise dismiss the drawer after a drag.
  if (handle) probe(handle, 'hover', 'radius.native-shell.sidebar-reveal-edge')
  await pause(500)
}
async function until(check, label) {
  for (let i = 0; i < 250; i++) {
    if (failure) throw failure
    if (await check()) return
    await pause(10)
  }
  throw Error(`Timed out: ${label}`)
}
async function main() {
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display)
  win = new BrowserWindow({ x: display.bounds.x + 40, y: display.bounds.y + 40,
    width: 1100, height: 760, show: false, frame: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, contentviewTag: true },
    browserTabSessionOptions: { maxTabs: 3 },
    browserTabSessionWindow: { version: 3, groups: [], activeTabId: 'one', tabs: ['one', 'two', 'three'].map(id => ({ id,
      url: `data:text/html,<title>${id}</title><body style="background:white"><h1>${id}</h1><script>window.clicks=0;document.addEventListener('click',()=>window.clicks++)</script>` })) } })
  await win.loadURL('data:text/html,<title>Owned focus-sidebar test</title>')
  await until(() => win.getBrowserTabs().length === 3 && win.getBrowserTabs().every(t => t.webContents && !t.loading), 'native tabs')
  const ids = win.getBrowserTabs().map(t => t.webContentsHandleId)
  const handle = win.getNativeWindowHandle()
  const foreground = probe(handle, 'foreground', '')
  probe(handle, 'seed-preferences', '290')
  const evaluate = code => win.webContents.executeJavaScript(code)
  await evaluate(`window.webContents.getAll({adopt:true}); window.webContents.activateTab(${ids[0]}); void 0`)
  let revision = 0, geometry
  async function readState() {
    const native = JSON.parse(await evaluate(`(() => {const ns=window.webContents;return JSON.stringify({snapshot:ns.getCurrentWindowSnapshot(),layout:ns.getTabLayout()})})()`))
    return { ...fixture, shellId, revision: ++revision, nativeRevision: native.snapshot.revision,
      nativeLayoutRevision: native.snapshot.layoutRevision, activeTabId: native.snapshot.activeTabId,
      sidebarWidth: 290, sidebarCollapsed: collapsed, browserContentHidden: false, contentFullscreen: false,
      tabGroups: [], tabSections: [], splitPaneToolbars: [], splitLayout: native.layout,
      singlePaneLayout: { ...fixture.singlePaneLayout, enabled: true, targetWebContentsId: native.snapshot.activeTabId,
        permissionPromptId: null, permissionPromptHost: null, permissionPromptKind: null, extensionActions: [] },
      tabs: win.getBrowserTabs().map(t => ({ ...fixture.tabs[0], agentControlId: undefined, tabId: t.webContentsHandleId,
        title: `Tab ${ids.indexOf(t.webContentsHandleId) + 1}`, url: t.url, pinned: false, loading: false, audible: false, favicons: [],
        active: t.webContentsHandleId === native.snapshot.activeTabId,
        agentControlId: claimed && t.webContentsHandleId === ids[0] ? 'owned:turn' : null })) }
  }
  async function publish(intent) {
    state = await readState()
    assert(addon.updateNativeBrowserShell(shellId, JSON.stringify(state)))
    if (intent?.commandId) assert(addon.acknowledgeNativeBrowserShellCommand(shellId, JSON.stringify({
      protocolVersion: state.protocolVersion, shellId, commandId: intent.commandId,
      sourceRevision: intent.sourceRevision, sourceNativeRevision: intent.sourceNativeRevision,
      sourceNativeLayoutRevision: intent.sourceNativeLayoutRevision, status: 'accepted',
      acceptedRevision: state.nativeRevision, acceptedLayoutRevision: state.nativeLayoutRevision,
    })))
  }
  state = await readState()
  assert(addon.showNativeBrowserShell(shellId, handle, JSON.stringify(state), raw => {
    const intent = JSON.parse(raw); report.intents.push(intent)
    operations = operations.then(async () => {
      if (intent.action === 'set-sidebar-collapsed') collapsed = intent.collapsed
      else if (intent.action === 'activate-tab') await evaluate(`window.webContents.activateTab(${intent.tabId}); void 0`)
      else if (intent.action === 'reorder-tab') {
        const placement = { [intent.targetPosition]: intent.targetTabId }
        const order = await evaluate(`window.webContents.moveTabs(${JSON.stringify(intent.tabIds)}, {placement:${JSON.stringify(placement)}}).order`)
        assert(order.includes(intent.tabId))
      } else if (intent.action === 'tab-command' && intent.command === 'agent-take-control') {
        assert.equal(intent.value, 'owned:turn'); claimed = false
      } else return
      await publish(intent)
    }).catch(error => { failure = error })
  }, raw => {
    geometry = JSON.parse(raw)
    if (geometry.viewportRect) assert(win.setBrowserTabViewports([{ webContentsHandleId: geometry.targetWebContentsId,
      bounds: Object.fromEntries(Object.entries(geometry.viewportRect).map(([key, value]) => [key, Math.round(value)])),
      visible: true, cornerRadii: [12, 12, 12, 12] }]))
  }))
  const bounds = win.getBounds()
  assert(bounds.x >= display.bounds.x && bounds.y >= display.bounds.y
    && bounds.x + bounds.width <= display.bounds.x + display.bounds.width
    && bounds.y + bounds.height <= display.bounds.y + display.bounds.height)
  win.showInactive()
  await until(() => geometry?.viewportRect, 'native viewport')
  if (process.env.RADIUS_FOCUS_SIDEBAR_CAPTURE_TOOL) {
    const windowID = JSON.parse(probe(handle, 'geometry', '')).windowID
    capture = spawn(process.env.RADIUS_FOCUS_SIDEBAR_CAPTURE_TOOL, [String(windowID), capturePath], { stdio: 'inherit' })
    captureDone = new Promise((resolve, reject) => {
      capture.once('exit', resolve); capture.once('error', reject)
    })
    await until(() => existsSync(capturePath + '.ready'), 'window capture ready')
  }
  await capturePause()
  assert(addon.requestNativeBrowserShellSidebarToggle(shellId))
  await until(() => collapsed && geometry.viewportRect.x < 20, 'focus mode expands the page behind the drawer')
  await operations
  for (const retained of [false, true]) {
    if (retained) assert(addon.setNativeBrowserShellSpacePresented(shellId, true))
    await publish()
    probe(handle, 'hover', 'radius.native-shell.sidebar-reveal-edge')
    await pause(240)
    const hits = ids.map(id => JSON.parse(probe(handle, 'hit-test', `radius.native-shell.tab.${id}`)))
    assert(hits.every(hit => hit.reached), JSON.stringify(hits))
    assert(JSON.parse(probe(handle, 'hit-test', 'radius.native-shell.add-space')).reached)
    const caseResult = { retained, hits, viewport: geometry.viewportRect }
    report.cases.push(caseResult)
    const windowID = JSON.parse(probe(handle, 'geometry', '')).windowID
    execFileSync('/usr/sbin/screencapture', ['-x', '-o', '-l', String(windowID), join(output, `claimed-sidebar-${retained}.png`)])
    await capturePause()
    const count = report.intents.filter(i => i.action === 'reorder-tab').length
    assert(addon.performNativeBrowserShellTabDragForTest(shellId, ids[0], ids[2], 'after', 180, 18))
    await until(() => report.intents.filter(i => i.action === 'reorder-tab').length === count + 1, 'one native reorder intent')
    await operations
    if (failure) throw failure
    caseResult.order = win.getBrowserTabs().map(t => t.webContentsHandleId)
    assert.deepEqual(caseResult.order, [ids[1], ids[2], ids[0]])
    assert.deepEqual(geometry.viewportRect, caseResult.viewport)
    await until(() => {
      caseResult.rowY = caseResult.order.map(id => JSON.parse(probe(handle, 'sample-layout', `radius.native-shell.tab.${id}`)).y)
      return caseResult.rowY[0] > caseResult.rowY[1] && caseResult.rowY[1] > caseResult.rowY[2]
    }, 'visible native row order matches the committed tab order')
    await capturePause(handle)
    probe(handle, 'press-tab', `radius.native-shell.tab.${ids[1]}`)
    await until(() => state.activeTabId === ids[1], 'click activates unclaimed native tab')
    await capturePause()
    probe(handle, 'hover', 'radius.native-shell.sidebar-reveal-edge')
    await pause(240)
    probe(handle, 'press-tab', `radius.native-shell.tab.${ids[0]}`)
    await until(() => state.activeTabId === ids[0], 'click returns to claimed native tab')
    await capturePause()
    await evaluate(`window.webContents.moveTabs([${ids[0]}],{placement:{before:${ids[1]}}}); void 0`)
    await publish()
  }
  // Collapse leaves the actual guest protected, and Take over releases it.
  assert(collapsed)
  // Pin then collapse through the shortcut to dismiss an already revealed card.
  assert(addon.requestNativeBrowserShellSidebarToggle(shellId))
  await until(() => !collapsed, 'pin drawer')
  assert(addon.requestNativeBrowserShellSidebarToggle(shellId))
  await until(() => collapsed, 'dismiss drawer')
  await pause(240)
  assert.throws(() => probe(handle, 'press-page', JSON.stringify({ x: 700, y: 180 })),
    /Native page did not regain pointer ownership/)
  probe(handle, 'press', 'radius.agent-control.take-control')
  await until(() => !claimed, 'takeover releases the claim')
  await operations
  probe(handle, 'press-page', JSON.stringify({ x: 700, y: 180 }))
  await pause(80)
  const page = win.getBrowserTabs().find(t => t.webContentsHandleId === ids[0])
  assert.equal(await page.webContents.executeJavaScript('window.clicks'), 1)
  await capturePause()
  if (capture) {
    writeFileSync(capturePath + '.stop', '')
    assert.equal(await captureDone, 0, 'window capture completed')
  }
  assert.equal(probe(handle, 'foreground', ''), foreground)
  assert.equal(win.isFocused(), false)
  report.passed = true
}
const timer = setTimeout(() => finish(Error('Focus sidebar fixture timed out')), 40_000)
function finish(error) {
  clearTimeout(timer)
  if (capture && capture.exitCode == null) {
    writeFileSync(capturePath + '.stop', '')
    capture.kill('SIGTERM')
  }
  if (error) report.error = error.stack || String(error)
  if (win && !win.isDestroyed()) { addon.hideNativeBrowserShell(shellId); win.destroy() }
  writeFileSync(join(output, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
}
app.whenReady().then(main).then(() => finish(), finish)
