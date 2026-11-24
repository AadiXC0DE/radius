/* eslint-disable @typescript-eslint/no-require-imports -- Owned native integration fixture. */
/* global require, process, setTimeout, clearTimeout */
const { app, BrowserWindow, screen } = require('electron')
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const dir = process.env.RADIUS_SPACES_TEST_DIR
const root = process.env.RADIUS_TAB_SEARCH_ROOT
const routing = require(join(dir, 'routing.cjs'))
const { probe } = require(join(dir, 'controls.node'))
const addon = require(join(root, 'native/macos-native-browser-shell/build/Release/native_browser_shell_bridge.node'))
const base = JSON.parse(readFileSync(join(root, 'native/macos-native-browser-shell/src/swift/Tests/RadiusNativeTabsTests/Fixtures/native-shell-protocol-state.generated.json')))
app.setPath('userData', join(dir, 'owned-profile'))
app.on('window-all-closed', () => {})
const report = { passed: false, globalInput: false, cases: [] }
let win, shellId, stopActions, transport
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check, label) {
  for (let i = 0; i < 200; i++) { if (await check()) return; await delay(20) }
  throw new Error(`Timed out: ${label}`)
}
async function main() {
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display)
  const url = 'data:text/html,<title>Owned page</title><body style="background:%23c9d7e8">Retained page</body>'
  win = new BrowserWindow({ x: display.bounds.x + 30, y: display.bounds.y + 30,
    width: 1000, height: 780, frame: false, show: false,
    webPreferences: { contentviewTag: true },
    browserTabSessionWindow: { version: 3, groups: [], activeTabId: 'owned', tabs: [{ id: 'owned', url }] },
    browserTabSessionOptions: { maxTabs: 1 } })
  const bounds = win.getBounds()
  assert(bounds.x >= display.bounds.x && bounds.y >= display.bounds.y
    && bounds.x + bounds.width <= display.bounds.x + display.bounds.width
    && bounds.y + bounds.height <= display.bounds.y + display.bounds.height)
  await win.loadURL('data:text/html,<title>Owned Search Tabs test</title>')
  await until(() => win.getBrowserTabs()[0]?.webContents && !win.getBrowserTabs()[0].loading, 'page loaded')
  const id = win.getBrowserTabs()[0].webContentsHandleId
  const handle = win.getNativeWindowHandle()
  probe(handle, 'seed-preferences', '320')
  shellId = `owned-search-${win.id}`
  const state = routing.sanitizeNativeBrowserShellState({ ...base, shellId, revision: 1,
    sidebarWidth: 320, sidebarCollapsed: false, activeTabId: id,
    tabs: [{ tabId: id, title: 'Owned page', url, active: true }], tabGroups: [], tabSections: [],
    splitLayout: { slots: [], activeSlotId: null, focusedCellId: null }, splitPaneToolbars: [],
    singlePaneLayout: { enabled: true, layoutRevision: 1, targetWebContentsId: id },
  })
  const nativeSearch = new routing.NativeBrowserShellTabSearchService({ openActions,
    reportError: error => { throw error } })
  assert(addon.showNativeBrowserShell(shellId, handle, JSON.stringify(state), raw => {
    const intent = JSON.parse(raw)
    if (intent.action === 'open-tab-search') void nativeSearch.open(intent)
  }, () => {}))
  win.showInactive()
  let prompt = 0, currentPrompt, currentRows = [], onShortcut
  const inspect = identifier => JSON.parse(probe(handle, 'inspect', identifier))
  async function openActions(initialSubaction) {
    const promptId = currentPrompt = `owned-search-${++prompt}`
    currentRows = []
    const provider = routing.createTabSearchSubactions(promptId, {
      profileKey: () => 'owned',
      readTabs: () => ({ tabs: [{ tabId: id, title: 'Owned page', url, favicons: [] }], activeTabId: id,
        addTab: () => assert.fail('Opening Search Tabs must not create a tab'),
        setActiveTab: () => {}, restoreRecentlyClosedEntry: () => {},
      }),
      loadRecentlyClosed: async () => Array.from({ length: 8 }, (_, n) => ({
        id: `closed-${n}`, type: 'tab', title: `Closed page ${n}`, url: 'https://closed.test/', tabCount: 1,
      })),
    })
    return new Promise(resolve => {
      assert(addon.showNativeBrowserShellOmnibox(shellId, promptId, JSON.stringify({
        promptId, targetTabId: id, sourceNativeLayoutRevision: state.nativeLayoutRevision,
        anchorRect: { x: 0, y: 0, width: 720, height: 600 }, initialValue: '', selectInitialText: false,
        actions: [routing.tabSearchAction(promptId)], initialActionsMode: true, initialSubaction,
      }), () => resolve(true), async raw => {
        const event = JSON.parse(raw)
        if (!event.subaction) return
        currentRows = await provider.read(event.subaction)
        assert(addon.updateNativeBrowserShellOmnibox(shellId, promptId, JSON.stringify({
          promptId, suggestions: currentRows, subaction: event.subaction,
        })))
      }))
    })
  }
  stopActions = routing.startRendererActions(openActions)
  transport = new routing.RendererBrowserShortcutTransport(routing.rendererBrowserShortcutRegistry, {
    onBrowserShortcut: listener => { onShortcut = listener; return () => {} },
    addWebsiteKeybindingListener: () => () => {}, now: () => Date.now(),
    dispatchUnhandled: () => assert.fail('Shortcut must have a window-owned handler'),
  }, { ensureSubscription: () => {}, findWebsiteEntry: () => null })
  transport.start()
  assert.equal(routing.getShortcut('tabs.search').target, 'renderer')
  assert.equal(inspect('radius.native-shell.tab-search'), null, 'the search chevron is retired')
  for (const entry of ['shortcut', 'native-command']) {
    const previousPrompt = prompt
    if (entry === 'shortcut') onShortcut({ id: 'tabs.search' })
    else assert(addon.openNativeBrowserShellTabSearch(shellId, false))
    await until(() => prompt > previousPrompt && currentRows.length > 0, `${entry} results`)
    assert.equal(inspect('radius.omnibar.scope-label').text, 'Search Tabs')
    assert.equal(inspect('radius.omnibar.input').hidden, false)
    const rowFrames = currentRows.map(row => inspect(`radius.omnibar.suggestion.${row.id}`)).filter(Boolean)
    assert(rowFrames.length >= 5 && rowFrames.length <= currentRows.length, 'only the viewport and overscan need native rows')
    const diagnostics = JSON.parse(addon.getNativeBrowserShellOmniboxDiagnosticsForTest(shellId))
    assert.equal(diagnostics.suggestionCount, currentRows.length, 'recycling must retain all results')
    // Picker rows are RadiusNativeOmniboxPanelLayout.paletteRowHeight/Pitch.
    assert.deepEqual([...new Set(rowFrames.map(row => row.height))], [36], 'Search Tabs uses normal picker rows')
    // The probe reports unflipped NSWindow coordinates, unlike the list.
    assert.equal(Math.abs(rowFrames[2].y - rowFrames[1].y), 38, 'normal 2-point gap between rows')
    assert.deepEqual(currentRows.filter(row => row.sectionTitle).map(row => row.sectionTitle), ['Open Tabs', 'Recently Closed'])
    assert.deepEqual(currentRows.slice(-3).map(row => row.title), ['Show More', 'History', 'Bookmarks'])
    assert(addon.replaceNativeBrowserShellOmniboxTextForTest(shellId, currentPrompt, 'Owned page'))
    await until(() => currentRows.length === 3, 'filtered results')
    assert.equal(currentRows[0].title, 'Owned page')
    assert.equal(win.getBrowserTabs().length, 1)
    report.cases.push({ entry, scope: 'Search Tabs', filtered: true, noNewTab: true, rowHeight: 36, rowPitch: 38 })
    addon.hideNativeBrowserShellOmnibox(shellId, currentPrompt)
  }
  nativeSearch.dispose()
  report.passed = true
}
const timer = setTimeout(() => finish(new Error('Native Search Tabs timed out')), 35_000)
function finish(error) {
  clearTimeout(timer)
  if (error) { report.passed = false; report.error = error.stack || String(error) }
  transport?.dispose()
  stopActions?.()
  if (shellId) addon.hideNativeBrowserShell(shellId)
  if (win && !win.isDestroyed()) win.destroy()
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
}
app.whenReady().then(main).then(() => finish(), finish)
