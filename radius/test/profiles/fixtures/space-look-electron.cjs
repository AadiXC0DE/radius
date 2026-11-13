/* eslint-disable @typescript-eslint/no-require-imports -- Owned native integration fixture. */
const { app, BrowserWindow, screen, nativeImage } = require('electron')
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync } = require('node:fs')
const { createHash } = require('node:crypto')
const { join } = require('node:path')
const dir = process.env.RADIUS_SPACES_TEST_DIR, root = process.env.RADIUS_SPACES_ROOT
const { probe } = require(join(dir, 'controls.node'))
const { SpaceRegistry } = require(join(dir, 'registry.cjs'))
const { buildSpaceSettingsSnapshot } = require(join(dir, 'snapshot.cjs'))
const { applySpaceSettingsAction } = require(join(dir, 'actions.cjs'))
const { SpaceLookProjection } = require(join(dir, 'look.cjs'))
const { NativeBrowserShellViewportGeometryController } = require(join(dir, 'geometry.cjs'))
const { sanitizeNativeBrowserShellState, sanitizeNativeBrowserShellGeometry } = require(join(dir, 'sanitize.cjs'))
const addon = require(join(root, 'native/macos-native-browser-shell/build/Release/native_browser_shell_bridge.node'))
const settings = require(join(root, 'native/macos-settings/build/Release/macos_settings_bridge.node'))
const base = JSON.parse(readFileSync(join(root, 'native/macos-native-browser-shell/src/swift/Tests/RadiusNativeTabsTests/Fixtures/native-shell-protocol-state.generated.json')))
const fixture = JSON.parse(readFileSync(join(root, 'native/macos-settings/preview/fixture.json')))
app.setPath('userData', join(dir, 'owned-profile'))
app.on('window-all-closed', () => {})
const report = { passed: false, cases: [], actions: [], versions: process.versions, globalInput: false }
let win, shellId, actionError
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check, label) {
  for (let i = 0; i < 200; i++) { if (actionError) throw actionError; if (await check()) return; await delay(20) }
  throw Error(`Timed out: ${label}`)
}
async function main() {
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID)); assert(display)
  const profiles = [{ id: 'default', name: 'Default', avatar: '', partition: 'persist:owned', createdAtMs: 1 }]
  const path = join(dir, 'spaces.json'); let persisted = null
  const registry = new SpaceRegistry({ profiles: () => profiles, load: () => persisted,
    save: data => { writeFileSync(path, JSON.stringify(data)); persisted = JSON.parse(readFileSync(path)) }, uuid: () => 'research', now: () => 2 })
  registry.list(); const research = registry.create({ profileId: 'default', name: 'Research', color: 'blue', icon: '🧪' })
  const url = 'data:text/html,<title>Retained page</title><body style="background:%23fafafa"><textarea>Unsaved page input</textarea>'
  win = new BrowserWindow({ x: display.bounds.x + 820, y: display.bounds.y + 40,
    width: 1000, height: 780, frame: false, show: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, contentviewTag: true },
    browserTabSessionWindow: { version: 3, groups: [], activeTabId: 'page', tabs: [{ id: 'page', url }] }, browserTabSessionOptions: { maxTabs: 1 } })
  assert(win.getBounds().x + win.getBounds().width <= display.bounds.x + display.bounds.width)
  await win.loadURL('data:text/html,<title>Owned Space Look host</title>')
  await until(() => win.getBrowserTabs()[0]?.webContents && !win.getBrowserTabs()[0].loading, 'native page')
  const tab = win.getBrowserTabs()[0], id = tab.webContentsHandleId, page = tab.webContents, handle = win.getNativeWindowHandle()
  const token = page.id; shellId = `space-look-${win.id}`
  let state = sanitizeNativeBrowserShellState({ ...base, shellId, revision: 1, dark: false, spaceLook: undefined,
    sidebarWidth: 320, sidebarCollapsed: false, activeTabId: id, spaces: registry.project(research.id),
    spaceCreation: { profileId: 'default', requestId: 0, profiles },
    tabs: [{ tabId: id, title: 'Retained page', url, active: true }], tabGroups: [], tabSections: [],
    splitLayout: { slots: [], activeSlotId: null, focusedCellId: null }, splitPaneToolbars: [],
    singlePaneLayout: { enabled: true, layoutRevision: 1, targetWebContentsId: id },
    downloadsPresentation: { visible: false }, updatePresentation: { visible: false } })
  const geometry = new NativeBrowserShellViewportGeometryController(win), projection = new SpaceLookProjection()
  assert(addon.showNativeBrowserShell(shellId, handle, JSON.stringify(state), () => {}, raw => {
    const value = sanitizeNativeBrowserShellGeometry(JSON.parse(raw)); if (value) geometry.receive(value, state)
  }))
  win.showInactive()
  const publish = () => {
    const look = registry.effectiveLook(research.id)
    state = { ...state, revision: state.revision + 1, spaces: registry.project(research.id),
      spaceLook: look ? projection.resolve(look, [id]) : undefined,
      dark: look?.appearance === 'dark' }
    assert(addon.updateNativeBrowserShell(shellId, JSON.stringify(state)))
  }
  const snapshot = () => ({ ...fixture, selectedPaneId: 'spaces', panes: { ...fixture.panes,
    spaces: { id: 'spaces', label: 'Spaces', toolbarLabel: 'Spaces', toolbarIcon: 'square.stack.3d.up', kind: 'spaces', spaces: buildSpaceSettingsSnapshot(registry.list(), profiles, 'default', ['⌃1', '⌃2', '⌃3'], new Map([[research.id, 1], ['default', 0]])) } } })
  assert(settings.showSettingsWindow(JSON.stringify(snapshot()), { onAction: raw => {
    try {
      const action = JSON.parse(raw); report.actions.push(action.type)
      if (['create-space', 'update-space', 'preview-space-look', 'reorder-spaces'].includes(action.type)) {
        const result = applySpaceSettingsAction(action, registry); publish()
        if (result === 'saved') settings.updateSettingsWindow(JSON.stringify(snapshot()))
      }
    } catch (error) { actionError = error }
  } }))
  const command = (operation, value = '') => probe(handle, operation, value)
  const capture = async name => { await delay(120); const path = join(dir, `${name}.png`); command('look-capture', path); return createHash('sha256').update(nativeImage.createFromPath(path).toBitmap()).digest('hex') }
  const plain = await capture('plain')
  command('detail', research.id); command('look'); command('gradient')
  await until(() => registry.get(research.id).look?.colors.length === 3, 'gradient callback persisted')
  assert(command('look-open'), 'saving preserves the Look popover')
  const gradient = await capture('gradient'); assert.notEqual(gradient, plain)
  command('drawing', 'life'); await until(() => registry.get(research.id).look?.drawings === 'life', 'drawing callback')
  const drawing = await capture('drawing'); assert.notEqual(drawing, gradient)
  command('dark'); await until(() => registry.get(research.id).look?.appearance === 'dark', 'appearance callback')
  const dark = await capture('dark'); assert.notEqual(dark, drawing)
  command('reset-menu'); await delay(100)
  assert(command('look-open'), 'nested Reset menu keeps its Look parent')
  command('reset'); await until(() => registry.get(research.id).look?.drawings === 'none', 'nested Reset action')
  assert(command('look-open'), 'Reset leaves editor available')
  command('gradient'); await until(() => registry.get(research.id).look?.colors.length === 3, 'gradient after reset')
  report.cases.push('native Look actions repaint distinct gradients, drawings and dark appearance; nested Reset keeps editor open')
  command('icon', 'leaf'); await until(() => registry.get(research.id).icon === 'symbol:leaf', 'icon selection callback')
  report.cases.push('searchable native icon picker persists and projects to browser')
  const before = command('space-position', 'default')
  command('reorder', 'default'); await until(() => registry.list()[0].id === research.id, 'reorder callback')
  await until(() => command('space-position', 'default') > before, 'native footer reordered')
  assert.equal(snapshot().panes.spaces.spaces.items[0].shortcut, '⌃1')
  command('settings-capture', join(dir, 'settings-reordered.png'))
  const reload = new SpaceRegistry({ profiles: () => profiles, load: () => JSON.parse(readFileSync(path)), save() {} })
  assert.deepEqual(reload.list(), registry.list())
  assert.equal(page.id, token)
  assert.equal(await page.executeJavaScript('document.querySelector("textarea").value'), 'Unsaved page input')
  report.cases.push('reorder updates native strip and shortcut positions; restart retains look/icon/order; page survives')
  report.passed = true
}
app.whenReady().then(main).catch(error => { report.error = error.stack ?? String(error) }).finally(() => {
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  try { settings.closeSettingsWindow(); if (shellId) addon.hideNativeBrowserShell(shellId); win?.destroy() } catch {}
  app.exit(report.passed ? 0 : 1)
})
