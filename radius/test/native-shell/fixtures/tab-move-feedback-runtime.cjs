/* global require, process, __dirname, setTimeout, clearTimeout */
/* eslint-disable @typescript-eslint/no-require-imports -- Electron integration fixture uses CommonJS. */
// Actual shipping AppKit shell + production dispatcher/workspace model + fork
// transactions. Only profile/page setup and stale-revision injection are fixtures.
const assert = require('node:assert/strict')
const { app, BrowserWindow, screen } = require('electron')
const { existsSync, readFileSync, writeFileSync } = require('node:fs')
const { spawn } = require('node:child_process')
const { join } = require('node:path')
const output = process.env.S03_OUTPUT
const build = process.env.S03_BUILD
const addon = require(join(build, 'native_browser_shell_bridge.node'))
const { probe } = require(join(build, 'controls.node'))
const { dispatchNativeBrowserShellIntent, TabWorkspaceModel } = require(join(build, 'commands.cjs'))
const fixture = JSON.parse(readFileSync(join(__dirname,
  '../../../native/macos-native-browser-shell/src/swift/Tests/RadiusNativeTabsTests/Fixtures/native-shell-protocol-state.generated.json')))
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const report = { passed: false, scope: 'Shipping AppKit shell and production renderer dispatcher/workspace model, real Electron transactions. Disposable pages; stale revision injected, not a fabricated rejection.',
  intents: [], outcomes: [], transactions: [], globalInputUsed: false, versions: process.versions }
assert(app.commandLine.hasSwitch('use-mock-keychain'))
app.setPath('userData', join(output, 'profile'))
app.on('window-all-closed', () => {})
let win, capture, captureDone, failure, operations = Promise.resolve(), state, revision = 0, geometry, latest
let rejectNextMove = true
const shellId = 's03-move-feedback'
const model = new TabWorkspaceModel()
const save = (name, value) => writeFileSync(join(output, name), JSON.stringify(value, null, 2))
async function until(check, label) {
  for (let i = 0; i < 400; i++) {
    if (failure) throw failure
    if (await check()) return
    await pause(20)
  }
  throw Error('Timed out: ' + label)
}
async function main() {
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display && display.id !== screen.getPrimaryDisplay().id, 'Requires non-main leased display')
  const bounds = { x: display.bounds.x + 40, y: display.bounds.y + 40, width: 1100, height: 760 }
  assert(bounds.x >= display.bounds.x && bounds.y >= display.bounds.y &&
    bounds.x + bounds.width <= display.bounds.x + display.bounds.width &&
    bounds.y + bounds.height <= display.bounds.y + display.bounds.height)
  win = new BrowserWindow({ ...bounds, show: false, frame: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, contentviewTag: true },
    browserTabSessionOptions: { maxTabs: 3 },
    browserTabSessionWindow: { version: 3, groups: [], activeTabId: 'one',
      tabs: ['one', 'two', 'three'].map((id, i) => ({ id, url: 'data:text/html,' + encodeURIComponent(
        '<title>Research ' + (i + 1) + '</title><body style="font:20px system-ui;padding:60px;background:#f4f4f2;color:#292929"><h1>Research ' +
        (i + 1) + '</h1><p>Disposable local page — native browser tab</p><button onclick="this.textContent=\'Page remains interactive\'">Check page interaction</button>') })) } })
  await win.loadURL('data:text/html,<title>S03 owned runtime</title>')
  await until(() => win.getBrowserTabs().length === 3 && win.getBrowserTabs().every(t => t.webContents && !t.loading), 'native tabs ready')
  const ids = win.getBrowserTabs().map(t => t.webContentsHandleId)
  const handle = win.getNativeWindowHandle()
  const foreground = probe(handle, 'foreground', '')
  probe(handle, 'seed-preferences', '290')
  const evaluate = code => win.webContents.executeJavaScript(code)
  report.api = await evaluate(`({transaction:typeof window.webContents.applyTabTransaction,snapshot:typeof window.webContents.getCurrentWindowSnapshot})`)
  assert.equal(report.api.transaction, 'function')
  assert.equal(report.api.snapshot, 'function')
  await evaluate(`window.webContents.getAll({adopt:true});window.webContents.activateTab(${ids[0]});void 0`)
  async function readState() {
    latest = JSON.parse(await evaluate('JSON.stringify(window.webContents.getCurrentWindowSnapshot())'))
    const layout = JSON.parse(await evaluate('JSON.stringify(window.webContents.getTabLayout())'))
    model.restoreCommittedSnapshot(latest, { groups: [], splits: layout })
    return { ...fixture, shellId, revision: ++revision, nativeRevision: latest.revision,
      nativeLayoutRevision: latest.layoutRevision, activeTabId: latest.activeTabId,
      sidebarWidth: 290, sidebarCollapsed: false, browserContentHidden: false, contentFullscreen: false,
      tabGroups: [], tabSections: [], splitPaneToolbars: [], splitLayout: layout,
      singlePaneLayout: { ...fixture.singlePaneLayout, enabled: true, targetWebContentsId: latest.activeTabId,
        permissionPromptId: null, permissionPromptHost: null, permissionPromptKind: null, extensionActions: [] },
      tabs: win.getBrowserTabs().map(t => ({ ...fixture.tabs[0], tabId: t.webContentsHandleId,
        title: 'Research ' + (ids.indexOf(t.webContentsHandleId) + 1), url: t.url,
        pinned: false, loading: false, audible: false, favicons: [], active: t.webContentsHandleId === latest.activeTabId,
        agentControlId: null })) }
  }
  model.bindNativeCapabilities({
    readNativeSnapshot: () => latest,
    resolveLiveNativeGroupId: () => null,
    applyTransactionAsync: async transaction => {
      report.transactions.push(transaction)
      try {
        return JSON.parse(await evaluate(`JSON.stringify(window.webContents.applyTabTransaction(${JSON.stringify({source:'radius', ...transaction})}))`))
      } catch (error) {
        report.nativeRejection = String(error)
        throw error
      }
    },
  })
  async function publish() {
    state = await readState()
    assert(addon.updateNativeBrowserShell(shellId, JSON.stringify(state)))
  }
  state = await readState()
  assert(addon.showNativeBrowserShell(shellId, handle, JSON.stringify(state), raw => {
    const intent = JSON.parse(raw)
    report.intents.push(intent)
    if (intent.action !== 'reorder-tab' && intent.action !== 'activate-tab') return
    operations = operations.then(async () => {
      if (intent.action === 'reorder-tab' && rejectNextMove) {
        rejectNextMove = false
        // Inject the structural race AFTER the native gesture has captured its
        // envelope. The mouse-down activation may otherwise refresh that envelope.
        await evaluate(`window.webContents.moveTabs([${ids[0]}],{placement:{after:${ids[2]}}});window.webContents.moveTabs([${ids[0]}],{placement:{before:${ids[1]}}});void 0`)
        latest = JSON.parse(await evaluate('JSON.stringify(window.webContents.getCurrentWindowSnapshot())'))
        assert(latest.revision > intent.sourceNativeRevision)
        report.stale = { sourceRevision: intent.sourceNativeRevision, nativeRevision: latest.revision }
      }
      const outcome = await dispatchNativeBrowserShellIntent({ intent, state, effects: {},
        actions: { tabs: state.tabs, tabGroups: [], tabSlots: [],
          setActiveTab: async id => evaluate(`window.webContents.activateTab(${id});void 0`),
          moveTabToSidebarSlot: async (tabIds, index, group, options) => {
            const result = await model.moveTabsToSlot(tabIds, index, group, { ...options, operationId: intent.commandId })
            return result ? { acceptedRevision: result.committedResult.acceptedRevision,
              acceptedLayoutRevision: result.committedResult.acceptedLayoutRevision } : null
          } } })
      report.outcomes.push({ action: intent.action, ...outcome })
      await publish()
      assert(addon.acknowledgeNativeBrowserShellCommand(shellId, JSON.stringify({
        protocolVersion: state.protocolVersion, shellId, commandId: intent.commandId,
        sourceRevision: intent.sourceRevision, sourceNativeRevision: intent.sourceNativeRevision,
        sourceNativeLayoutRevision: intent.sourceNativeLayoutRevision, ...outcome })))
    }).catch(error => { failure = error })
  }, raw => {
    geometry = JSON.parse(raw)
    if (geometry.viewportRect) assert(win.setBrowserTabViewports([{ webContentsHandleId: geometry.targetWebContentsId,
      bounds: Object.fromEntries(Object.entries(geometry.viewportRect).map(([key, value]) => [key, Math.round(value)])),
      visible: true, cornerRadii: [12,12,12,12] }]))
  }))
  win.showInactive()
  await until(() => geometry?.viewportRect, 'native viewport')
  save('running.json', { display, pid: process.pid, bounds: win.getBounds(), foreground })
  capture = spawn(process.env.S03_CAPTURE, [output, join(output, 'capture')], { stdio: 'inherit' })
  captureDone = new Promise((resolve, reject) => { capture.once('exit', resolve); capture.once('error', reject) })
  await until(() => existsSync(join(output, 'capture/ready')), 'capture ready')
  await pause(1200)
  report.initial = { ids: [...latest.ids], active: latest.activeTabId }
  assert(addon.performNativeBrowserShellTabDragForTest(shellId, ids[0], ids[2], 'sidebar-reorder', 600, 36))
  await until(() => report.outcomes.some(o => o.action === 'reorder-tab'), 'rejected move acknowledgement')
  await operations
  assert.equal(report.outcomes.find(o => o.action === 'reorder-tab').status, 'rejected')
  assert(report.nativeRejection, 'real native transaction must reject')
  assert.deepEqual(latest.ids, ids, 'failed move cannot reorder Chromium')
  assert.equal(latest.activeTabId, report.initial.active)
  report.afterRejection = { ids: [...latest.ids], active: latest.activeTabId }
  await pause(1800)
  if (process.env.S03_EXPECT_FIXED === '1') {
    const feedback = JSON.parse(probe(handle, 'inspect', 'radius.native-shell.command-status'))
    assert.equal(feedback, null, 'Silent failures must not create status chrome')
    report.feedback = feedback
    report.headerHit = JSON.parse(probe(handle, 'hit-test', 'radius.native-shell.add-project'))
    assert.equal(report.headerHit.reached, true, 'Failure handling must not intercept Add Project')
  }
  const count = report.outcomes.filter(o => o.action === 'reorder-tab').length
  assert(addon.performNativeBrowserShellTabDragForTest(shellId, ids[0], ids[2], 'sidebar-reorder', 600, 36))
  await until(() => report.outcomes.filter(o => o.action === 'reorder-tab').length > count, 'retry acknowledgement')
  await operations
  assert.equal(report.outcomes.at(-1).status, 'accepted')
  assert.deepEqual(latest.ids, [ids[1], ids[2], ids[0]])
  if (process.env.S03_EXPECT_FIXED === '1')
    assert.equal(JSON.parse(probe(handle, 'inspect', 'radius.native-shell.command-status')), null)
  await pause(1500)
  const next = report.outcomes.length
  probe(handle, 'press-tab', 'radius.native-shell.tab.' + ids[1])
  await until(() => report.outcomes.length > next && latest.activeTabId === ids[1], 'page activation after recovery')
  await operations
  report.final = { ids: [...latest.ids], active: latest.activeTabId,
    rows: latest.ids.map(id => JSON.parse(probe(handle, 'sample-layout', 'radius.native-shell.tab.' + id))) }
  await pause(1200)
  writeFileSync(join(output, 'capture/stop'), '')
  assert.equal(await captureDone, 0)
  capture = null
  assert.equal(probe(handle, 'foreground', ''), foreground)
  assert.equal(win.isFocused(), false)
  report.passed = true
}
const timer = setTimeout(() => finish(Error('S03 runtime deadline exceeded')), 55000)
function finish(error) {
  clearTimeout(timer)
  if (error) report.error = String(error.stack || error)
  if (capture) capture.kill('SIGTERM')
  save('result.json', report)
  if (win && !win.isDestroyed()) win.destroy()
  app.exit(error ? 1 : 0)
}
app.whenReady().then(main).then(() => finish(), finish)
