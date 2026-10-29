/* eslint-disable @typescript-eslint/no-require-imports -- Owned native integration fixture. */
/* global require, process, setTimeout, clearTimeout */
const { app, BrowserWindow, screen } = require('electron')
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const dir = process.env.RADIUS_SPACES_TEST_DIR
const root = process.env.RADIUS_SPACES_ROOT
const { probe } = require(join(dir, 'controls.node'))
const { NativeBrowserShellViewportGeometryController } = require(join(dir, 'geometry.cjs'))
const { sanitizeNativeBrowserShellState, sanitizeNativeBrowserShellGeometry } = require(join(dir, 'sanitize.cjs'))
const addon = require(join(root, 'native/macos-native-browser-shell/build/Release/native_browser_shell_bridge.node'))
const base = JSON.parse(readFileSync(join(root, 'native/macos-native-browser-shell/src/swift/Tests/RadiusNativeTabsTests/Fixtures/native-shell-protocol-state.generated.json')))
app.setPath('userData', join(dir, 'owned-profile'))
app.on('window-all-closed', () => {})
const report = { passed: false, cases: [], globalInput: false, versions: process.versions }
let win, shellId
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check, label) {
  for (let i = 0; i < 250; i++) { if (await check()) return; await delay(20) }
  throw new Error(`Timed out: ${label}`)
}
async function main() {
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display)
  const url = 'data:text/html,<title>Retained page</title><body style="background:%23ce3030"><textarea>Unsaved page input</textarea><script>window.draftToken=Math.random()</script>'
  win = new BrowserWindow({ x: display.bounds.x + 30, y: display.bounds.y + 30,
    width: 1000, height: 780, frame: false, show: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, contentviewTag: true },
    browserTabSessionWindow: { version: 3, groups: [], activeTabId: 'retained', tabs: [{ id: 'retained', url }] },
    browserTabSessionOptions: { maxTabs: 1 } })
  const bounds = win.getBounds()
  assert(bounds.x >= display.bounds.x && bounds.y >= display.bounds.y
    && bounds.x + bounds.width <= display.bounds.x + display.bounds.width
    && bounds.y + bounds.height <= display.bounds.y + display.bounds.height)
  await win.loadURL('data:text/html,<title>Owned Space creation host</title>')
  await until(() => win.getBrowserTabs()[0]?.webContents && !win.getBrowserTabs()[0].loading, 'real page loaded')
  const tab = win.getBrowserTabs()[0], id = tab.webContentsHandleId, page = tab.webContents
  const token = await page.executeJavaScript('window.draftToken')
  const handle = win.getNativeWindowHandle()
  probe(handle, 'seed-preferences', '320')
  shellId = `draft-canvas-${win.id}`
  const state = sanitizeNativeBrowserShellState({ ...base, shellId, revision: 1,
    sidebarWidth: 320, sidebarCollapsed: false, activeTabId: id,
    spaces: [{ id: 'work', name: 'Work', color: '#7DAFEF', active: true }],
    spaceCreation: { profileId: 'work', requestId: 0, profiles: [
      { id: 'work', name: 'Default' }, { id: 'personal', name: 'Personal' },
    ] },
    tabs: [{ tabId: id, title: 'Retained page', url, active: true }], tabGroups: [], tabSections: [],
    splitLayout: { slots: [], activeSlotId: null, focusedCellId: null }, splitPaneToolbars: [],
    singlePaneLayout: { enabled: true, layoutRevision: 1, targetWebContentsId: id },
    downloadsPresentation: { visible: false }, updatePresentation: { visible: false },
  })
  const geometry = new NativeBrowserShellViewportGeometryController(win)
  const applied = [], intents = []
  assert(addon.showNativeBrowserShell(shellId, handle, JSON.stringify(state), raw => intents.push(JSON.parse(raw)), raw => {
    const value = sanitizeNativeBrowserShellGeometry(JSON.parse(raw))
    assert(value)
    applied.push({ draft: value.spaceCreationActive, visible: value.visibleViewportTargetWebContentsIds,
      result: geometry.receive(value, state) })
  }))
  const inspect = id => JSON.parse(probe(handle, 'inspect', id))
  const click = id => probe(handle, 'click', id)
  const setUpdate = (patch = {}) => assert(addon.updateNativeBrowserShellAppUpdate(shellId, JSON.stringify({
    visible: true, enabled: true, label: 'Update', tooltip: 'Update button preview', action: 'download-update', ...patch,
  })))
  const updateFrame = () => {
    const { x, y, width, height, hidden } = inspect('radius.native-shell.app-update')
    assert.equal(hidden, false, 'update remains visible in fixed chrome')
    return { x, y, width, height }
  }
  setUpdate()
  win.showInactive()
  await until(() => page.executeJavaScript('document.visibilityState === "visible"'), 'initial page visible')
  for (const height of [780, 420, 780]) {
    win.setSize(1000, height)
    const plus = inspect('radius.native-shell.add-space')
    assert.equal(plus.hidden, false)
    const sidebar = inspect('radius.native-shell.sidebar')
    assert.equal(plus.x + plus.width, sidebar.x + sidebar.width - 8)
    assert.equal(plus.width, 32)
    const originalUpdateFrame = updateFrame()
    assert.equal(originalUpdateFrame.width, 24)
    assert.equal(originalUpdateFrame.height, 24)
    assert.equal(inspect('radius.native-shell.tab-search'), null)
    probe(handle, 'capture', join(dir, `footer-plus-${height}.png`))
    click('radius.native-shell.space.work')
    assert.equal(inspect('radius.native-shell.space-creation').hidden, true)
    probe(handle, 'press', 'radius.native-shell.add-space')
    const entrySlide = inspect('radius.space.transition')
    assert.deepEqual(updateFrame(), originalUpdateFrame, 'entering the draft must not hide or move Update')
    assert.equal(inspect('radius.native-shell.space-theme').title, 'Theme: Blue')
    if (entrySlide) assert(entrySlide.pages.some(page => page.visualX === entrySlide.width), 'draft enters from the right')
    if (process.env.RADIUS_SPACE_CREATION_MOTION_ONLY === '1') {
      await delay(60)
      const moving = inspect('radius.space.transition')
      assert(moving, 'creation keeps a readable settling tail beyond short feedback')
      assert(moving.pages.some(page => page.visualX + moving.trackVisualX > 0
        && page.visualX + moving.trackVisualX < moving.width),
        'draft travels continuously toward its final slot')
      const address = inspect(`radius.toolbar.url-surface.${id}:n`)
      assert(address && !address.hidden, 'outgoing address bar stays mounted during creation')
      assert(Math.abs(address.translationX - moving.trackVisualX) < 0.01,
        'address bar moves with the outgoing tab page, not independently')
    }
    await until(() => applied.at(-1)?.draft && applied.at(-1)?.result === 'applied', 'draft viewport accepted')
    await until(() => page.executeJavaScript('document.visibilityState === "hidden"'), 'retained Chromium guest hidden')
    assert.equal(inspect('radius.native-shell.space-creation-canvas').hidden, false)
    assert.equal(inspect('radius.native-shell.space-creation').hidden, false)
    await until(() => inspect('radius.space.transition') === null, 'draft entry slide settles')
    assert.deepEqual(updateFrame(), originalUpdateFrame)
    assert.equal(win.getBrowserTabs().length, 1, 'draft must never create a dummy tab')
    assert.deepEqual(applied.at(-1).visible, [])
    if (process.env.RADIUS_SPACE_CREATION_MOTION_ONLY === '1') {
      click('radius.native-shell.cancel-space')
      await until(() => inspect('radius.space.transition') === null, 'creation cancel settles')
      await until(() => page.executeJavaScript('document.visibilityState === "visible"'), 'same page restored')
      assert.equal(win.getBrowserTabs().length, 1)
      assert.equal(inspect(`radius.toolbar.url-surface.${id}:n`).translationX, 0,
        'cancel restores the address bar without a stale transform')
      assert.equal(inspect('radius.native-shell.space-creation').hidden, true)
      assert.equal(intents.length, 0)
      report.cases.push({ height, motionSettled: true, sameGuestRestored: true })
      continue
    }
    const hover = {}
    const verifyHover = (id, enabled = true) => {
      const result = JSON.parse(probe(handle, 'verify-hover', `radius.native-shell.${id}`))
      assert.equal(result.enabled, enabled, id)
      assert.equal(result.changed, enabled, `${id}: only enabled controls respond to hover`)
      assert.equal(result.restored, true, `${id}: leaving restores the resting appearance`)
      assert.equal(result.tracked, true, `${id}: native tracking area is visible and bounded`)
      assert.equal(result.hit, true, `${id}: window hit testing reaches the control`)
      return result
    }
    hover.disabledCreate = verifyHover('create-space', false)
    hover.update = verifyHover('app-update')
    setUpdate({ enabled: false, label: 'Updating…', tooltip: 'Downloading 43%' })
    assert.deepEqual(updateFrame(), originalUpdateFrame, 'download progress keeps the same footer slot')
    assert.equal(inspect('radius.native-shell.app-update').enabled, false, 'busy updates cannot be invoked twice')
    setUpdate({ visible: false, enabled: false })
    assert.equal(inspect('radius.native-shell.app-update').hidden, true, 'updater visibility still takes precedence')
    setUpdate({ label: 'Restart', action: 'install-update' })
    assert.deepEqual(updateFrame(), originalUpdateFrame, 'updates arriving while the draft is open appear normally')
    probe(handle, 'space-name', 'Discarded draft')
    for (const id of ['space-profile', 'space-theme', 'space-profile-info', 'create-space', 'cancel-space']) {
      hover[id] = verifyHover(id)
    }
    const profileMenu = JSON.parse(probe(handle, 'pick-menu', JSON.stringify({
      identifier: 'radius.native-shell.space-profile', index: 1,
    })))
    assert.equal(profileMenu.opened, true)
    assert.deepEqual(profileMenu.items, ['Default', 'Personal'])
    assert.equal(profileMenu.selectedId, 'personal')
    assert.equal(profileMenu.title, 'Personal')
    const themeMenu = JSON.parse(probe(handle, 'pick-menu', JSON.stringify({
      identifier: 'radius.native-shell.space-theme', index: 2,
    })))
    assert.equal(themeMenu.opened, true)
    assert.equal(themeMenu.items[2], 'Green')
    assert.equal(themeMenu.selectedId, 'green')
    assert.equal(themeMenu.title, 'Theme: Green')
    const helpStatus = () => JSON.parse(probe(handle, 'info-status', ''))
    const pressInfo = () => probe(handle, 'press', 'radius.native-shell.space-profile-info')
    assert.equal(helpStatus().open, false)
    pressInfo()
    const help = helpStatus()
    assert.equal(help.open, true)
    assert.equal(help.text[0], 'Profiles and Spaces')
    assert.match(help.text[1], /share logins, cookies, and extensions/)
    assert.match(help.text[1], /Each Space keeps its own tabs/)
    probe(handle, 'info-escape', '')
    assert.equal(helpStatus().open, false)
    assert.equal(inspect('radius.native-shell.space-creation').hidden, false, 'Escape dismisses only help')
    assert.equal(inspect('radius.native-shell.space-name').text, 'Discarded draft')
    pressInfo()
    assert.equal(helpStatus().open, true)
    pressInfo()
    assert.equal(helpStatus().open, false, 'the info button toggles one popover')
    pressInfo()
    probe(handle, 'info-outside', '')
    assert.equal(helpStatus().open, false, 'outside clicks dismiss help')
    pressInfo()
    click('radius.native-shell.cancel-space')
    assert.equal(helpStatus().open, false, 'leaving the draft closes help')
    const exitSlide = inspect('radius.space.transition')
    assert.deepEqual(updateFrame(), originalUpdateFrame, 'leaving the draft keeps Update in place')
    if (exitSlide) assert(exitSlide.pages.some(page => page.visualX === -exitSlide.width), 'cancel returns to the Space on the left')
    await until(() => !applied.at(-1)?.draft && applied.at(-1)?.result === 'applied', 'cancel geometry accepted')
    await until(() => page.executeJavaScript('document.visibilityState === "visible"'), 'original page visible again')
    assert.equal(inspect('radius.native-shell.space-creation-canvas').hidden, true)
    assert.equal(await page.executeJavaScript('window.draftToken'), token)
    assert.equal(await page.executeJavaScript('document.querySelector("textarea").value'), 'Unsaved page input')
    assert.equal(win.getBrowserTabs()[0].webContentsHandleId, id)
    assert.equal(intents.length, 0, 'opening/cancelling never mutates tabs or persists a Space')
    await until(() => inspect('radius.native-shell.space-creation').hidden, 'cancel slide finishes cleanup')
    report.cases.push({ height, guestHidden: true, sameGuestRestored: true, draftPreserved: true,
      inheritedTheme: 'blue', entryAnimated: Boolean(entrySlide), exitAnimated: Boolean(exitSlide),
      profileMenu, themeMenu, profileHelp: help, hover })
  }
  report.passed = true
}
const timer = setTimeout(() => finish(new Error('Space canvas verification timed out')), 35000)
function finish(error) {
  clearTimeout(timer)
  if (error) { report.passed = false; report.error = error.stack || String(error) }
  if (shellId) addon.hideNativeBrowserShell(shellId)
  if (win && !win.isDestroyed()) win.destroy()
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
}
app.whenReady().then(main).then(() => finish(), finish)
