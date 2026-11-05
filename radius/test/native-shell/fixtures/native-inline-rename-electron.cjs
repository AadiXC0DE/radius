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

    const groupedCases = []
    for (const split of [false, true]) {
      for (const pinned of [false, true]) {
        state.revision += 1
        state.tabs = [
          { tabId: 1, title: 'One', active: true },
          { tabId: 2, title: 'New Chat' },
          { tabId: 3, title: 'Terminal' },
        ]
        state.tabGroups = [{ id: 'work', name: 'Work', tabIds: [2, 3], collapsed: false, pinned }]
        state.splitLayout = split ? {
          slots: [
            { id: 'one', root: { kind: 'leaf', id: 'one', tabId: 1 } },
            { id: 'pair', root: { kind: 'split', id: 'pair', axis: 'horizontal', sizes: [0.5, 0.5],
              children: [{ kind: 'leaf', id: 'two', tabId: 2 }, { kind: 'leaf', id: 'three', tabId: 3 }] } },
          ],
          activeSlotId: 'one', focusedCellId: 'one',
        } : { slots: [] }
        assert.equal(addon.updateNativeBrowserShell(shellId, JSON.stringify(state)), true)
        await pause()
        for (const entryPoint of ['double-click', 'context-menu']) {
          const previousCount = commands.filter(command => command.command === 'rename-tab').length
          if (entryPoint === 'double-click') {
            check('begin')
          } else {
            const menuCount = commands.filter(command => command.action === 'open-tab-context-menu').length
            check('context-menu')
            await pause()
            const menuIntents = commands.filter(command => command.action === 'open-tab-context-menu')
            assert.equal(menuIntents.length, menuCount + 1)
            const intent = menuIntents.at(-1)
            assert.equal(intent.tabId, 2)
            check('prepare-menu')
            try {
              const response = JSON.parse(addon.showNativeBrowserShellContextMenu(shellId, JSON.stringify({
                appearance: 'light', presentationTarget: 'native-shell-tab', tabId: intent.tabId,
                groupId: intent.groupId, nativeAnchorPoint: intent.point,
                items: [{ kind: 'action', identifier: 'rename-tab', label: 'Rename...', action: 'rename-tab' }],
              })))
              assert.equal(response.action, 'rename-tab')
              assert.equal(response.handledInNative, true)
            } finally { check('restore-menu') }
            await pause()
          }
          const editing = check('state')
          assert.equal(editing.editing, true, `split=${split}, pinned=${pinned}, entryPoint=${entryPoint}`)
          assert.equal(editing.value, 'New Chat')
          assert.equal(editing.sheetCount, 0)
          check('type')
          assert.equal(check('commit').editing, false)
          await pause()
          const committed = commands.filter(command => command.command === 'rename-tab')
          assert.equal(committed.length, previousCount + 1)
          assert.equal(committed.at(-1).tabId, 2)
          assert.equal(committed.at(-1).value, 'Renamed café')
          assert.equal(committed.at(-1).sourceRevision, state.revision)
          groupedCases.push({ split, pinned, entryPoint, opened: true, committed: true })
        }
      }
    }
    assert.equal(window.isVisible(), false)
    writeFileSync(join(runDir, 'result.json'), JSON.stringify({ passed: true,
      electron: process.versions.electron, started, rename: renames[0],
      groupedCases, escapeCancelled: true, globalInput: false, hiddenWindowsOnly: true }, null, 2))
  } finally {
    addon.hideNativeBrowserShell(shellId)
    window.destroy()
  }
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
