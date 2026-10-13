/* global require, process, __dirname, setTimeout */
/* eslint-disable @typescript-eslint/no-require-imports -- Electron fixture is CommonJS. */
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const console = require('node:console')
const { writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
const runDir = process.env.RADIUS_INLINE_RENAME_RUN_DIR
const probe = require(join(runDir, 'rename-probe.node'))
const addon = require(resolve(__dirname, '../../../native/macos-native-browser-shell/build/Release/native_browser_shell_bridge.node'))
const shellId = 'inline-rename-fixture'
app.setPath('userData', join(runDir, 'profile'))
app.on('window-all-closed', () => {})
const pause = () => new Promise(resolvePause => setTimeout(resolvePause, 30))

app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  const window = new BrowserWindow({ show: false, width: 900, height: 650,
    webPreferences: { contextIsolation: true, sandbox: true } })
  const commands = []
  const state = { shellId, revision: 1, nativeRevision: 1, nativeLayoutRevision: 1,
    activeTabId: 1, sidebarWidth: 320,
    tabs: [{ tabId: 1, title: 'One', active: true }, { tabId: 2, title: 'New Chat' }] }
  try {
    await window.loadURL('data:text/html,<title>Owned rename fixture</title><input>')
    assert.equal(addon.showNativeBrowserShell(shellId, window.getNativeWindowHandle(),
      JSON.stringify(state), payload => commands.push(JSON.parse(payload)), () => {}), true)
    const check = action => JSON.parse(probe.run(window.getNativeWindowHandle(), action))
    await pause()
    const started = check('begin')
    assert.equal(started.editing, true)
    assert.equal(started.sheetCount, 0)
    assert.equal(started.rowUnchanged, true)
    check('type')
    state.revision = 2
    assert.equal(addon.updateNativeBrowserShell(shellId, JSON.stringify(state)), true)
    assert.equal(check('state').value, 'Renamed café')
    assert.equal(check('state').editing, true)
    assert.equal(check('commit').editing, false)
    await pause()
    let renames = commands.filter(command => command.command === 'rename-tab')
    assert.equal(renames.length, 1)
    assert.equal(renames[0].tabId, 2)
    assert.equal(renames[0].value, 'Renamed café')
    assert.equal(renames[0].sourceRevision, 2)
    assert.equal(check('begin').editing, true)
    check('type')
    assert.equal(check('cancel').editing, false)
    await pause()
    renames = commands.filter(command => command.command === 'rename-tab')
    assert.equal(renames.length, 1)
    assert.equal(window.isVisible(), false)
    writeFileSync(join(runDir, 'result.json'), JSON.stringify({ passed: true,
      electron: process.versions.electron, started, rename: renames[0],
      escapeCancelled: true, globalInput: false, hiddenWindowsOnly: true }, null, 2))
  } finally {
    addon.hideNativeBrowserShell(shellId)
    window.destroy()
  }
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
