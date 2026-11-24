/* eslint-disable @typescript-eslint/no-require-imports -- Owned Electron integration fixture. */
/* global require, process, __dirname, setTimeout, clearTimeout */
const { app, BrowserWindow, screen } = require('electron')
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')
const { readFileSync, writeFileSync } = require('node:fs')
const assert = require('node:assert/strict')
const output = process.env.RADIUS_PROMPT_OUTPUT
const addon = require(join(output, 'native_browser_shell_bridge.node'))
const { probe } = require(join(output, 'controls.node'))
const fixture = JSON.parse(readFileSync(join(__dirname,
  '../../../native/macos-native-browser-shell/src/swift/Tests/RadiusNativeTabsTests/Fixtures/native-shell-protocol-state.generated.json')))
app.setPath('userData', join(output, 'owned-profile'))
app.on('window-all-closed', () => {})
const report = { passed: false, cases: [], globalInputUsed: false, versions: process.versions }
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
let win
async function main() {
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display)
  win = new BrowserWindow({ x: display.bounds.x + 40, y: display.bounds.y + 40,
    width: 1100, height: 760, show: false, frame: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, contentviewTag: true },
    browserTabSessionOptions: { maxTabs: 1 },
    browserTabSessionWindow: { version: 3, groups: [], activeTabId: 'one',
      tabs: [{ id: 'one', url: 'data:text/html,<body style="background:lightblue"><h1>Owned test page</h1><script>window.clicks=0;document.addEventListener("click",()=>window.clicks++)</script>' }] } })
  await win.loadURL('data:text/html,<title>Owned prompt host</title>')
  for (let i = 0; i < 200 && (!win.getBrowserTabs()[0]?.webContents || win.getBrowserTabs()[0].loading); i++) await delay(10)
  const tab = win.getBrowserTabs()[0], id = tab.webContentsHandleId
  const state = { ...fixture, shellId: 'prompt-pointer', revision: 1, nativeRevision: 1, nativeLayoutRevision: 1,
    activeTabId: id, sidebarWidth: 250, sidebarCollapsed: false, dark: false, tabGroups: [], tabSections: [],
    // agentControlId: the protocol fixture's agent claim would cover the page
    // (RadiusNativeAgentControlView) and swallow every click under test.
    tabs: [{ ...fixture.tabs[0], tabId: id, title: 'Owned page', url: tab.url, active: true, pinned: false,
      agentControlId: undefined }],
    splitLayout: { slots: [{ id: 'one', root: { kind: 'leaf', id: 'cell', tabId: id } }], activeSlotId: 'one', focusedCellId: 'cell' },
    singlePaneLayout: { ...fixture.singlePaneLayout, enabled: true, targetWebContentsId: id }, splitPaneToolbars: [] }
  const handle = win.getNativeWindowHandle()
  const foreground = probe(handle, 'foreground', '')
  assert(addon.showNativeBrowserShell(state.shellId, handle, JSON.stringify(state), () => {}, () => {}))
  const viewports = [{ webContentsHandleId: id, bounds: { x: 250, y: 8, width: 842, height: 744 },
    visible: true, cornerRadii: [12, 12, 12, 12] }]
  assert(win.setBrowserTabViewports(viewports))
  const b = win.getBounds()
  assert(b.x >= display.bounds.x && b.y >= display.bounds.y && b.x + b.width <= display.bounds.x + display.bounds.width && b.y + b.height <= display.bounds.y + display.bounds.height)
  win.showInactive()
  await delay(120)
  for (const retainedSpaceHost of [false, true]) {
    if (retainedSpaceHost) assert(addon.setNativeBrowserShellSpacePresented(state.shellId, true))
    for (const dark of [false, true]) { for (const action of ['save', 'decline', 'never']) {
      const decisions = []
      state.dark = dark
      state.revision++
      assert(addon.updateNativeBrowserShell(state.shellId, JSON.stringify(state)))
      assert(addon.showNativeBrowserShellPasswordSavePrompt(state.shellId, action,
        JSON.stringify({ host: 'accounts.example.test', origin: 'https://accounts.example.test',
          username: 'test-only', isUpdate: dark, appearance: dark ? 'dark' : 'light' }), decision => decisions.push(decision)))
      if (retainedSpaceHost) {
        // Resize while the prompt is open, not only before presentation.
        const width = dark ? 1200 : 1100
        win.setContentSize(width, 760)
        viewports[0].bounds.width = width - 258
      }
      // Normal viewport and metadata refreshes must not take input from the popup.
      assert(win.setBrowserTabViewports(viewports))
      state.revision++
      assert(addon.updateNativeBrowserShell(state.shellId, JSON.stringify(state)))
      await delay(80)
      const identifier = `radius.password-save-prompt.${action}`
      report.cases.push({ action, dark, retainedSpaceHost, button: JSON.parse(probe(handle, 'inspect', identifier)),
        hitTest: JSON.parse(probe(handle, 'hit-test', identifier)) })
      if (action === 'save' && retainedSpaceHost) {
        const geometry = JSON.parse(probe(handle, 'geometry', ''))
        execFileSync('/usr/sbin/screencapture', ['-x', '-o', '-l', String(geometry.windowID), join(output, `prompt-${dark ? 'dark' : 'light'}.png`)])
      }
      const hover = JSON.parse(probe(handle, 'verify-popup-hover', identifier))
      assert(hover.hit && hover.tracked && hover.changed && hover.restored)
      probe(handle, 'press', identifier)
      await delay(80)
      assert.deepEqual(decisions, [action])
      assert.equal(await tab.webContents.executeJavaScript('window.clicks'), 0, 'Prompt clicks must not reach the web page')
    } }
    for (const choose of [false, true]) {
      const decisions = []
      const prompt = `chooser-${choose}`
      assert(addon.showNativeBrowserShellChooserDialog(state.shellId, prompt,
        JSON.stringify({ kind: 'usb-device', origin: 'https://devices.example.test', devices: [{ deviceId: 'test-device', name: 'Test device' }] }),
        decision => decisions.push(JSON.parse(decision))))
      assert(win.setBrowserTabViewports(viewports))
      state.revision++
      assert(addon.updateNativeBrowserShell(state.shellId, JSON.stringify(state)))
      await delay(80)
      // Selection is setup, not the input under test. NSButton hit routing and
      // tracking are exercised below without activating the user's desktop.
      if (choose) assert(probe(handle, 'select-chooser-item', '0'))
      const identifier = `radius.chooser-dialog.${choose ? 'primary' : 'cancel'}`
      report.cases.push({ action: choose ? 'choose-device' : 'cancel-chooser', retainedSpaceHost,
        hitTest: JSON.parse(probe(handle, 'hit-test', identifier)) })
      probe(handle, 'press', identifier)
      await delay(80)
      assert.deepEqual(decisions, [choose ? { action: 'select-device', deviceId: 'test-device' } : { action: 'cancel' }])
    }
  }
  probe(handle, 'press-page', JSON.stringify({ x: 700, y: 180 }))
  await delay(80)
  assert.equal(await tab.webContents.executeJavaScript('window.clicks'), 1, 'Page clicks resume after prompt cleanup')
  assert.equal(probe(handle, 'foreground', ''), foreground, 'The test must not activate over the user')
  assert.equal(win.isFocused(), false)
  report.passed = true
}
const timer = setTimeout(() => finish(new Error('Prompt fixture timed out')), 40_000)
function finish(error) {
  clearTimeout(timer)
  if (error) report.error = error.stack || String(error)
  if (win && !win.isDestroyed()) { addon.hideNativeBrowserShell('prompt-pointer'); win.destroy() }
  writeFileSync(join(output, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
}
app.whenReady().then(main).then(() => finish(), finish)
