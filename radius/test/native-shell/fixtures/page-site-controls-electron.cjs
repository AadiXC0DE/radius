/* eslint-disable @typescript-eslint/no-require-imports -- Disposable Electron fixture. */
/* global require, process, setTimeout, clearTimeout */
const { app, BrowserWindow, screen } = require('electron')
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { readFileSync, writeFileSync } = require('node:fs')
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')
const dir = process.env.RADIUS_PAGE_SITE_CONTROLS_DIR
const root = process.env.RADIUS_PAGE_SITE_CONTROLS_ROOT
const { probe } = require(join(dir, 'controls.node'))
const { RendererSiteToolbarService } = require(join(dir, 'service.cjs'))
const { siteContentSettingPattern } = require(join(dir, 'pattern.cjs'))
const { sanitizeNativeBrowserShellState, sanitizeNativeBrowserShellGeometry } = require(join(dir, 'sanitize.cjs'))
const { NativeBrowserShellViewportGeometryController } = require(join(dir, 'geometry.cjs'))
const addon = require(join(root, 'native/macos-native-browser-shell/build/Release/native_browser_shell_bridge.node'))
const base = JSON.parse(readFileSync(join(root, 'native/macos-native-browser-shell/src/swift/Tests/RadiusNativeTabsTests/Fixtures/native-shell-protocol-state.generated.json')))
app.setPath('userData', join(dir, 'profile'))
app.on('window-all-closed', () => {})
const report = { passed: false, globalInput: false, cases: [], iconTransitions: [] }
let win, shellId, server, failure, service
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check, label) {
  for (let i = 0; i < 200; i++) { if (failure) throw failure; if (await check()) return; await delay(20) }
  throw new Error(`Timed out: ${label}`)
}
async function main() {
  app.setActivationPolicy('accessory')
  assert(app.commandLine.hasSwitch('use-mock-keychain'))
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display)
  server = createServer((_request, response) => {
    response.setHeader('Content-Type', 'text/html')
    response.end('<title>Site Controls Test</title><body style="background:#e9eff6;font:24px system-ui;padding:70px"><h1>Site Controls</h1><p>Real webpage beneath the native popup.</p><textarea>Preserved page content</textarea></body>')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}/`
  win = new BrowserWindow({ x: display.bounds.x + 60, y: display.bounds.y + 60,
    width: 1000, height: 780, frame: false, show: false, transparent: true,
    webPreferences: { contentviewTag: true, devTools: true },
    browserTabSessionWindow: { version: 3, groups: [], activeTabId: 'owned', tabs: [{ id: 'owned', url }] },
    browserTabSessionOptions: { maxTabs: 1 } })
  const bounds = win.getBounds()
  assert(bounds.x >= display.bounds.x && bounds.y >= display.bounds.y &&
    bounds.x + bounds.width <= display.bounds.x + display.bounds.width &&
    bounds.y + bounds.height <= display.bounds.y + display.bounds.height)
  await win.loadURL('data:text/html,<title>Owned native site controls fixture</title><style>html,body{background:transparent}</style>')
  await until(() => win.getBrowserTabs()[0]?.webContents && !win.getBrowserTabs()[0].loading, 'webpage load')
  const tab = win.getBrowserTabs()[0], id = tab.webContentsHandleId, page = tab.webContents
  report.page = { before: page.getURL(), preferences: { devTools: page.getLastWebPreferences().devTools } }
  await page.loadURL(url)
  assert.equal(page.getURL(), url)
  const handle = win.getNativeWindowHandle()
  shellId = `site-controls-${win.id}`
  let state = sanitizeNativeBrowserShellState({ ...base, shellId, revision: 1, dark: false,
    sidebarWidth: 320, sidebarCollapsed: false, activeTabId: id,
    tabs: [{ tabId: id, title: 'Site Controls Test', url, active: true }], tabGroups: [], tabSections: [],
    splitLayout: { slots: [{ id: 'owned-slot', root: { kind: 'leaf', id: 'owned-cell', tabId: id } }],
      activeSlotId: 'owned-slot', focusedCellId: 'owned-cell' }, splitPaneToolbars: [],
    singlePaneLayout: { enabled: true, layoutRevision: 1, targetWebContentsId: id,
      siteMenuVisible: true, siteActionEnabled: true }, downloadsPresentation: { visible: false }, updatePresentation: { visible: false } })
  const geometry = new NativeBrowserShellViewportGeometryController(win, undefined,
    (sequence, tabId) => addon.acknowledgeNativeBrowserShellViewportPresentation(shellId, sequence, tabId))
  const requests = [], intents = []
  service = new RendererSiteToolbarService({
    getWindowScreenOrigin: () => ({ x: bounds.x, y: bounds.y }),
    showMenu: async request => {
      requests.push(request)
      const result = addon.showNativeBrowserShellSiteMenu(shellId, JSON.stringify(request))
      return result ? JSON.parse(result) : { action: null }
    }, showCertificate: async () => ({ shown: false }),
  })
  const pip = expression => win.webContents.executeJavaScript(`(() => {
    const handle = window.webContents.fromId(${id}, {adopt:true, assumeInCurrentWindow:true});
    return ${expression};
  })()`)
  assert.equal(await pip('"devToolsOpened" in handle'), true, 'production Developer Mode capability guard')
  assert.equal(typeof page.session.setContentBlockingPrefs, 'function')
  page.session.setContentBlockingPrefs({ enabled: true, blockAds: true, blockTrackers: true })
  service.updateTarget({ tabId: id, url, webContents: null,
    getAdsBlocked: async () => page.session.getContentBlockingStateForURL(url).effectiveEnabled,
    setAdsBlocked: async enabled => { page.session.setContentBlockingEnabledForURL(url, enabled) },
    getAutoPipEnabled: async () => (await pip(`handle.contentSettings.get('auto-picture-in-picture', ${JSON.stringify(url)})`)) !== 'block',
    setAutoPipEnabled: async enabled => { await pip(`handle.contentSettings.set('auto-picture-in-picture', ${JSON.stringify(siteContentSettingPattern(url))}, '${enabled ? 'allow' : 'block'}')`) },
    getDeveloperModeEnabled: async () => Boolean(await pip('handle.devToolsOpened')),
    setDeveloperModeEnabled: async enabled => {
      await pip(`new Promise((resolve, reject) => {
        if (handle.devToolsOpened === ${enabled}) return resolve();
        const event = '${enabled ? 'devtools-opened' : 'devtools-closed'}';
        const done = () => { clearTimeout(timer); resolve(); };
        const timer = setTimeout(() => { handle.removeEventListener(event, done); reject(new Error('DevTools event timed out')); }, 5000);
        handle.addEventListener(event, done, {once:true});
        ${enabled ? 'handle.openDevTools({mode:"right", activate:false})' : 'handle.closeDevTools()'};
      })`)
    },
    copyLink: async () => {}, share: async () => {}, clearCache: async () => {}, clearCookies: async () => {},
    openAdvancedSettings: () => {}, openThreatProtectionSettings: () => {},
  })
  assert(addon.showNativeBrowserShell(shellId, handle, JSON.stringify(state), raw => {
    const intent = JSON.parse(raw); intents.push(intent)
    if (intent.action !== 'page-site-control') return
    service.performPageAction(intent.tabId, intent.url, intent.command, intent.sessionId, intent.cellId).then(ok => {
      assert(ok, `Site action rejected: ${intent.command}`)
      addon.acknowledgeNativeBrowserShellCommand(shellId, JSON.stringify({ ...intent, status: 'accepted',
        acceptedRevision: null, acceptedLayoutRevision: null, message: null }))
    }).catch(error => { failure = error })
  }, raw => {
    const value = sanitizeNativeBrowserShellGeometry(JSON.parse(raw))
    if (value) { report.geometry = { value, outcome: geometry.receive(value, state) } }
  }))
  if (typeof win.waitForBrowserTabViewportPresentation === 'function') addon.enableNativeBrowserShellViewportPresentation(shellId, true)
  win.showInactive()
  const inspect = (identifier = '') => JSON.parse(probe(handle, 'inspect', identifier))
  const row = command => `radius.page-actions.${command}`
  const open = async () => {
    assert(await service.openMenuFromShortcut(id))
    await until(() => inspect(row('toggle-ads')).enabled, 'loaded native site rows')
  }
  for (const dark of [false, true]) {
    state = { ...state, revision: state.revision + 1, dark }
    assert(addon.updateNativeBrowserShell(shellId, JSON.stringify(state)))
    await open()
    assert.equal(inspect(row('toggle-ads')).value, 'On')
    assert.equal(inspect(row('toggle-auto-pip')).value, 'On for 127.0.0.1')
    assert.equal(inspect(row('toggle-developer-mode')).present, false)
    await delay(150)
    execFileSync('/usr/sbin/screencapture', ['-x', '-R', [bounds.x, bounds.y, bounds.width, bounds.height].join(','), join(dir, dark ? 'native-dark.png' : 'native-light.png')])
    execFileSync('/usr/sbin/screencapture', ['-x', '-R', inspect().frame.map(Math.round).join(','),
      join(dir, dark ? 'popup-dark.png' : 'popup-light.png')])
    probe(handle, 'hover', row('toggle-ads'))
    await delay(100)
    execFileSync('/usr/sbin/screencapture', ['-x', '-R', inspect().frame.map(Math.round).join(','),
      join(dir, dark ? 'popup-hover-dark.png' : 'popup-hover-light.png')])
    probe(handle, 'unhover', row('toggle-ads'))
    probe(handle, 'escape', '')
    await until(() => !inspect().open, 'Escape closes popup')
  }
  await open()
  const originalCard = inspect()
  for (const expected of ['Off', 'On']) {
    for (const command of ['toggle-ads', 'toggle-auto-pip']) {
      const previousIntents = intents.length
      probe(handle, 'hover', row(command))
      await until(() => !inspect(row(command)).backgroundAnimation, 'hover settles before click')
      const background = inspect(row(command)).background
      probe(handle, 'press', row(command))
      assert.equal(inspect().open, true, 'the card must stay open immediately after clicking')
      assert.deepEqual(inspect(row(command)).background, background, 'pending state must retain hover')
      assert.equal(inspect(row(command)).backgroundAnimation, false, 'click must not animate background')
      await until(() => {
        assert.equal(inspect().windowNumber, originalCard.windowNumber, 'never close/recreate the card')
        assert.deepEqual(inspect(row(command)).background, background, 'readback must not flash the background')
        assert.equal(inspect(row(command)).backgroundAnimation, false)
        return intents.slice(previousIntents).some(intent => intent.command === command) &&
          inspect(row(command)).enabled && inspect(row(command)).value.startsWith(expected)
      }, `${command} in-place ${expected} readback`)
      const iconState = inspect(row(command))
      assert.deepEqual(iconState.icons.map(icon => icon.opacity), expected === 'On' ? [0, 1] : [1, 0])
      report.iconTransitions.push({ command, expected, ...iconState })
      for (const icon of iconState.icons) {
        if (icon.duration) assert.equal(icon.duration, 0.08, 'icon transitions use the shared interaction duration')
      }
      await until(() => inspect(row(command)).icons.every(icon => icon.duration === 0), 'icon transition cleanup')
      probe(handle, 'unhover', row(command))
      assert.deepEqual(inspect().frame, originalCard.frame, 'toggle feedback preserves card geometry')
      report.cases.push(`${command}: ${expected} state visible in the same open native card`)
    }
    execFileSync('/usr/sbin/screencapture', ['-x', '-R', inspect().frame.map(Math.round).join(','),
      join(dir, `popup-${expected.toLowerCase()}.png`)])
  }
  probe(handle, 'escape', '')
  await until(() => !inspect().open, 'Escape closes card after repeated toggles')
  // Toolbar-button opening takes the asynchronous refresh path, not shortcut state.
  probe(handle, 'source', '')
  await until(() => requests.some(request => request.pageActionsSessionId), 'native refresh request')
  await until(() => inspect(row('toggle-ads')).enabled, 'native refresh applied')
  const stale = requests.filter(request => request.pageActionsSessionId).at(-1)
  probe(handle, 'escape', '')
  await until(() => !inspect().open, 'dismiss before stale reply')
  const staleResponse = addon.showNativeBrowserShellSiteMenu(shellId, JSON.stringify(stale))
  assert.equal(staleResponse ? JSON.parse(staleResponse).action : null, null)
  assert.equal(inspect().open, false)
  report.cases.push('late refresh cannot reopen a dismissed popup; light/dark layering; Escape')
  assert.equal(page.getURL(), url)
  assert.equal(await page.executeJavaScript('document.querySelector("textarea").value'), 'Preserved page content')
  // Same-tab SPA navigation does not change the native layout revision.
  // It must still dismiss the old document's card before a click can disable it.
  const navigationRequestCount = requests.length
  probe(handle, 'source', '')
  await until(() => requests.length > navigationRequestCount && inspect(row('toggle-ads')).enabled, 'navigation test card refresh')
  const navigationRefresh = requests.at(-1)
  const nextURL = new URL('/navigated', url).href
  await page.executeJavaScript('history.pushState({}, "", "/navigated")')
  state = { ...state, revision: state.revision + 1,
    tabs: state.tabs.map(tab => tab.tabId === id ? { ...tab, url: nextURL } : tab) }
  assert(addon.updateNativeBrowserShell(shellId, JSON.stringify(state)))
  await until(() => !inspect().open, 'same-tab URL update dismisses the stale card')
  addon.showNativeBrowserShellSiteMenu(shellId, JSON.stringify(navigationRefresh))
  assert.equal(inspect().open, false, 'late readback after navigation cannot reopen the card')
  assert.equal(page.getURL(), nextURL)
  report.cases.push('same-tab history.pushState dismisses the card with unchanged layout revision')
  report.passed = true
}
const timer = setTimeout(() => finish(new Error('Site controls deadline exceeded')), 40_000)
function finish(error) {
  clearTimeout(timer)
  if (error) { report.passed = false; report.error = error.stack || String(error) }
  service?.release()
  if (shellId) addon.hideNativeBrowserShell(shellId)
  if (win && !win.isDestroyed()) win.destroy()
  server?.close()
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
}
app.whenReady().then(main).then(() => finish(), finish)
