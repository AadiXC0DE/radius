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
const nativeRoot = process.env.RADIUS_SPACE_LOOK_NATIVE_ROOT ?? root
const addon = require(join(nativeRoot, 'native/macos-native-browser-shell/build/Release/native_browser_shell_bridge.node'))
const settings = require(join(nativeRoot, 'native/macos-settings/build/Release/macos_settings_bridge.node'))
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
  if (process.env.RADIUS_SPACE_TOOLTIP_TEST) probe(handle, 'tooltip-isolate', '')
  const token = page.id; shellId = `space-look-${win.id}`
  let state = sanitizeNativeBrowserShellState({ ...base, shellId, revision: 1, dark: false, spaceLook: undefined,
    sidebarWidth: 320, sidebarCollapsed: false, activeTabId: id, spaces: registry.project(research.id),
    spaceCreation: { profileId: 'default', requestId: 0, profiles },
    tabs: [{ tabId: id, title: 'Retained page', url, active: true }], tabGroups: [], tabSections: [],
    splitLayout: { slots: [], activeSlotId: null, focusedCellId: null }, splitPaneToolbars: [],
    singlePaneLayout: { enabled: true, layoutRevision: 1, targetWebContentsId: id },
    downloadsPresentation: { visible: false }, updatePresentation: { visible: false } })
  const geometry = new NativeBrowserShellViewportGeometryController(win), projection = new SpaceLookProjection()
  const shellIntents = []
  assert(addon.showNativeBrowserShell(shellId, handle, JSON.stringify(state), raw => {
    const intent = JSON.parse(raw); shellIntents.push(intent)
    if (intent.action === 'reorder-spaces') {
      registry.reorderVisible(intent.spaceIds); publish()
      addon.acknowledgeNativeBrowserShellCommand(shellId, JSON.stringify({ ...intent,
        status: 'accepted', acceptedRevision: null, acceptedLayoutRevision: null, message: null }))
    }
  }, raw => {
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
  if (process.env.RADIUS_PAGE_ACTIONS_SHORTCUT_TEST) {
    const command = (operation, value = '') => probe(handle, operation, value)
    const show = (tabId = id) => addon.showNativeBrowserShellSiteMenu(shellId,
      JSON.stringify({ presentation: 'page-actions', sourceTabId: tabId, url }))
    assert.equal(show(id + 999), null, 'Stale shortcut targets cannot open a popup')
    for (const collapsed of [false, true]) {
      if (command('page-actions-collapsed') !== collapsed) {
        assert(addon.requestNativeBrowserShellSidebarToggle(shellId))
        await delay(150)
      }
      assert(show()); await until(() => command('page-actions-open'), 'page actions after sidebar reveal')
      command('page-actions-check', collapsed ? 'collapsed' : '')
      await delay(250) // Capture after AppKit's popover presentation settles.
      const bounds = win.getBounds()
      require('node:child_process').execFileSync('/usr/sbin/screencapture', ['-x',
        '-R', [bounds.x, bounds.y, bounds.width, bounds.height].join(','), join(dir, `page-actions-${collapsed}.png`)])
      assert(show()); await delay(100)
      assert.equal(command('page-actions-open'), false, 'Second shortcut toggles the same popup closed')
      assert(show()); await until(() => command('page-actions-open'), 'page actions reopen')
      command('page-actions-manage'); await delay(100)
      assert.equal(shellIntents.at(-1)?.action, 'open-extensions')
      assert.equal(command('page-actions-open'), false)
    }
    assert.equal(page.id, token)
    report.cases.push('page-actions shortcut opens Share/Copy/Split/Extensions, toggles closed, routes Manage, rejects stale targets, and reveals collapsed sidebar')
    report.passed = true
    return
  }
  if (process.env.RADIUS_SPACE_TOOLTIP_TEST) {
    const command = (operation, value = research.id) => probe(handle, operation, value)
    state = { ...state, revision: state.revision+1, spaces: state.spaces.map((space, index) => ({ ...space, shortcut: `⌃${index+1}` })) }
    assert(addon.updateNativeBrowserShell(shellId, JSON.stringify(state)))
    await delay(200)
    command('tooltip-enter'); await delay(150)
    assert.equal(command('tooltip-visible'), false, 'hover delay')
    await delay(450); assert(command('tooltip-visible'), 'styled tooltip visible')
    const bounds = win.getBounds()
    require('node:child_process').execFileSync('/usr/sbin/screencapture', ['-x',
      '-R', [bounds.x, bounds.y, bounds.width, bounds.height].join(','), join(dir, 'styled-tooltip.png')])
    command('tooltip-exit'); assert.equal(command('tooltip-visible'), false)
    command('tooltip-enter'); command('tooltip-exit'); await delay(600)
    assert.equal(command('tooltip-visible'), false, 'cancel pending hover')
    command('tooltip-enter'); await delay(600); assert(command('tooltip-visible'))
    command('space-drag-start'); command('space-drag-move', '18'); await delay(100)
    assert.equal(command('tooltip-visible'), false, 'drag dismisses tooltip')
    command('space-drag-cancel'); await delay(100)
    command('tooltip-enter'); await delay(600); assert(command('tooltip-visible'))
    command('tooltip-hide-source'); await delay(100)
    assert.equal(command('tooltip-visible'), false, 'hidden source cleanup')
    report.cases.push('styled native tooltip over real page, delayed appearance, exit, pending cancellation and hidden source cleanup')
    report.passed = true
    return
  }
  if (process.env.RADIUS_SPACE_ICON_EDITOR_TEST) {
    const { openSpaceIconEditor } = require(join(dir, 'icon-editor.cjs'))
    const command = (operation, value = '') => probe(handle, operation, value)
    const targetId = registry.list().find(space => space.id !== research.id).id
    const originalActiveIcon = registry.get(research.id).icon
    const show = () => openSpaceIconEditor({ window: win, spaceId: targetId, registry,
      bridge: {
        showSpaceIconEditor: (handle, icon, choose) => settings.showSpaceIconEditor(handle, JSON.stringify({ icon }), raw => choose(JSON.parse(raw).icon)),
        closeSpaceIconEditor: () => settings.closeSpaceIconEditor(),
      },
      saved: publish, reportError: error => { actionError = error },
    })
    assert(show()); command('standalone-isolate'); await delay(100)
    command('standalone-placement'); command('standalone-icon-focus')
    const bounds = win.getBounds()
    require('node:child_process').execFileSync('/usr/sbin/screencapture', ['-x',
      '-R', [bounds.x, bounds.y, bounds.width, bounds.height].join(','), join(dir, 'standalone-icon.png')])
    win.setBounds({ ...bounds, height: bounds.height - 80 }); await delay(100)
    command('standalone-placement')
    win.setBounds(bounds); await delay(100)
    command('standalone-placement')
    for (const icon of ['🚀', 'symbol:leaf']) {
      command('standalone-icon-search', icon)
      command('standalone-icon-choose', icon); await delay(100)
      assert.equal(command('standalone-open'), false)
      assert.equal(registry.get(targetId).icon, icon)
      assert.equal(state.spaces.find(space => space.id === targetId).icon, icon)
      assert.equal(registry.get(research.id).icon, originalActiveIcon)
      assert(show()); command('standalone-isolate'); await delay(100)
      command('standalone-icon-selected', icon)
    }
    const saved = JSON.stringify(persisted)
    command('standalone-escape'); await delay(100)
    assert.equal(command('standalone-open'), false)
    assert.equal(JSON.stringify(persisted), saved)
    assert(show()); command('standalone-isolate'); command('standalone-outside'); await delay(100)
    assert.equal(command('standalone-open'), false)
    assert.equal(JSON.stringify(persisted), saved)
    assert.equal(page.id, token); assert.equal(await page.executeJavaScript('document.querySelector("textarea").value'), 'Unsaved page input')
    assert(show()); command('standalone-isolate'); win.close(); await delay(100)
    assert.equal(command('standalone-open'), false)
    assert.equal(JSON.stringify(persisted), saved)
    assert.equal(actionError, undefined)
    report.cases.push('standalone icon picker over native page; focused search; emoji/symbol selection; clicked-space persistence and projection; reopen selection; Escape, outside click and parent close')
    report.passed = true
    return
  }
  if (process.env.RADIUS_SPACE_THEME_EDITOR_TEST) {
    const command = (operation, value = '') => probe(handle, operation, value)
    const look = { appearance: 'inherit', colors: [{ hex: '#7DAFEF', x: 0.38, y: 0.25 }], glass: true,
      transparency: 1, grain: 0.05, shiftWithTabs: false, takeSiteColor: false, drawings: 'none' }
    const show = () => settings.showSpaceThemeEditor(handle, JSON.stringify({ look }), raw => {
      const action = JSON.parse(raw); report.actions.push(action)
      if (action.type === 'preview') registry.previewLook(research.id, action.look)
      else { registry.update(research.id, { look: action.look }); registry.previewLook(research.id, null) }
      publish()
    })
    assert(show()); command('standalone-isolate'); await delay(100)
    assert(command('standalone-placement'))
    const before = JSON.stringify(persisted)
    command('standalone-drag-start'); command('standalone-drag-move'); await delay(100)
    assert(command('standalone-open')); assert.equal(JSON.stringify(persisted), before)
    assert(registry.effectiveLook(research.id)); command('standalone-drag-end'); await delay(100)
    assert(command('standalone-open')); assert(registry.get(research.id).look)
    assert.equal(page.id, token); assert(page.getURL().startsWith('data:text/html'))
    const bounds = win.getBounds()
    require('node:child_process').execFileSync('/usr/sbin/screencapture', ['-x',
      '-R', [bounds.x, bounds.y, bounds.width, bounds.height].join(','), join(dir, 'standalone-theme.png')])
    win.setBounds({ ...bounds, height: bounds.height - 80 }); await delay(100)
    command('standalone-placement')
    win.setBounds(bounds); await delay(100)
    command('standalone-placement')
    const committed = JSON.stringify(persisted)
    command('standalone-escape'); await delay(100)
    assert.equal(command('standalone-open'), false); assert.equal(JSON.stringify(persisted), committed)
    assert.deepEqual(registry.effectiveLook(research.id), registry.get(research.id).look)
    assert(show()); command('standalone-isolate'); await delay(100); command('standalone-outside'); await delay(100)
    assert.equal(command('standalone-open'), false)
    assert(settings.showSpaceThemeEditor(handle, JSON.stringify({ look }), raw => {
      if (JSON.parse(raw).look !== null) settings.closeSpaceThemeEditor()
    }))
    command('standalone-isolate'); command('standalone-drag-start'); await delay(100)
    assert.equal(command('standalone-open'), false, 'callback can synchronously close without invalidating its native handle scope')
    assert(show()); command('standalone-isolate'); await delay(100); win.close(); await delay(100)
    assert.deepEqual(report.actions.at(-1), { type: 'preview', look: null })
    report.cases.push('standalone editor beside sidebar over native contentview; held drag previews; release saves; Escape, outside click and parent close clean up')
    report.passed = true
    return
  }
  const snapshot = () => ({ ...fixture, selectedPaneId: 'spaces', panes: { ...fixture.panes,
    spaces: { id: 'spaces', label: 'Spaces', toolbarLabel: 'Spaces', toolbarIcon: 'square.stack.3d.up', kind: 'spaces', spaces: buildSpaceSettingsSnapshot(registry.list(), profiles, 'default', ['⌃1', '⌃2', '⌃3'], new Map([[research.id, 1], ['default', 0]])) } } })
  assert(settings.showSettingsWindow(JSON.stringify(snapshot()), { onAction: raw => {
    try {
      const action = JSON.parse(raw); report.actions.push(action.type)
      if (['create-space', 'update-space', 'preview-space-look', 'reorder-spaces'].includes(action.type)) {
        const result = applySpaceSettingsAction(action, registry); publish()
        if (result === 'saved') settings.updateSettingsWindow(JSON.stringify(snapshot()))
        // Match the production router's post-action focus acknowledgement.
        settings.focusSettingsWindow()
      }
    } catch (error) { actionError = error }
  } }))
  const command = (operation, value = '') => probe(handle, operation, value)
  const capture = async name => { await delay(120); const path = join(dir, `${name}.png`); command('look-capture', path); return createHash('sha256').update(nativeImage.createFromPath(path).toBitmap()).digest('hex') }
  const plain = await capture('plain')
  const footerCapture = async name => {
    await delay(120); const path = join(dir, `${name}.png`); command('footer-capture', path)
    return createHash('sha256').update(nativeImage.createFromPath(path).toBitmap()).digest('hex')
  }
  const emojiFooter = await footerCapture('footer-emoji')
  command('detail', research.id); command('look')
  const savedBeforeDrag = JSON.stringify(persisted)
  command('drag-start'); command('drag-move')
  await until(() => registry.effectiveLook(research.id), 'live drag preview')
  await delay(100) // Allow asynchronous key-window dismissal to run if focus was stolen.
  assert(command('look-open'), 'preview acknowledgements keep the popup open during a held drag')
  assert.equal(JSON.stringify(persisted), savedBeforeDrag, 'held drag does not persist intermediate values')
  assert.equal(state.spaces.find(space => space.active).color, registry.effectiveLook(research.id).colors[0].hex)
  assert.notEqual(await footerCapture('footer-preview'), emojiFooter, 'native selected icon plate previews color')
  command('drag-end')
  await until(() => registry.get(research.id).look, 'mouse-up commits')
  await delay(100)
  assert(command('look-open'), 'commit/rebuild/focus keeps the popup open for another drag')
  report.cases.push('held color drag previews native footer without writing disk; release commits and retains popup focus')
  command('gradient')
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
  const beforeIcon = await footerCapture('footer-before-symbol')
  command('icon', 'leaf'); await until(() => registry.get(research.id).icon === 'symbol:leaf', 'icon selection callback')
  assert.notEqual(await footerCapture('footer-symbol'), beforeIcon, 'native footer paints chosen symbol')
  report.cases.push('searchable native icon picker persists and paints emoji/symbol in browser footer')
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
  const beforeFooterDrag = JSON.stringify(persisted)
  const dragX = command('space-position', 'default'), dragWidth = command('space-width', 'default')
  command('space-drag-start', 'default')
  for (const dx of [-6, -10, -15, -20]) {
    command('space-drag-move', String(dx))
    assert.equal(command('space-position', 'default'), dragX + dx, 'native drag tracks exact horizontal pointer delta')
    assert.equal(command('space-width', 'default'), dragWidth, 'drag never changes target width')
  }
  await footerCapture('footer-drag-held')
  assert.equal(JSON.stringify(persisted), beforeFooterDrag, 'held drag does not write order')
  command('space-drag-end')
  await until(() => registry.list()[0].id === 'default', 'footer reorder persisted')
  assert.equal(shellIntents.filter(intent => intent.action === 'reorder-spaces').length, 1)
  assert.equal(shellIntents.filter(intent => intent.action === 'select-space').length, 0, 'drag does not activate its Space')
  assert.deepEqual(new SpaceRegistry({ profiles: () => profiles, load: () => JSON.parse(readFileSync(path)), save() {} }).list(), registry.list())
  assert.equal(state.spaces.find(space => space.active).id, research.id)
  await footerCapture('footer-drag-dropped')
  report.cases.push('real footer mouse events preserve width and pointer offset, save once on release, retain selection, and survive restart')
  const normalState = state
  state = { ...state, spaces: Array.from({ length: 24 }, (_, index) => ({
    id: `compact-${index}`, name: `Space ${index}`, color: '#CC4466', icon: index === 0 ? '🧪' : 'symbol:leaf', active: index === 0,
  })) }
  assert(addon.updateNativeBrowserShell(shellId, JSON.stringify(state)))
  const compact = await footerCapture('footer-compact-dots')
  const compactPosition = command('space-position', 'compact-1')
  assert.equal(command('space-width', 'compact-0'), 12)
  command('space-hover', 'compact-0')
  assert.notEqual(await footerCapture('footer-compact-hover'), compact, 'crowded dot reveals its emoji on hover')
  assert.equal(command('space-position', 'compact-1'), compactPosition, 'hover cannot reflow neighboring Spaces')
  command('space-exit', 'compact-0')
  assert.equal(await footerCapture('footer-compact-exit'), compact, 'leaving restores the compact dot')
  const scrollBefore = command('space-scroll-position', 'compact-0')
  command('space-drag-start', 'compact-0')
  command('space-drag-move', String(command('space-lane-width', 'compact-0') - 8))
  await until(() => command('space-scroll-position', 'compact-0') > scrollBefore, 'held footer drag scrolls at its edge')
  assert.equal(command('space-width', 'compact-0'), 12)
  command('space-drag-cancel')
  assert.equal(shellIntents.filter(intent => intent.action === 'reorder-spaces').length, 1, 'Escape cancels without saving')
  state = normalState; assert(addon.updateNativeBrowserShell(shellId, JSON.stringify(state)))
  report.cases.push('crowded footer uses compact dots and reveals emoji on hover without moving neighbors')
  report.passed = true
}
app.whenReady().then(main).catch(error => { report.error = error.stack ?? String(error) }).finally(() => {
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  try { settings.closeSpaceThemeEditor?.(); settings.closeSettingsWindow(); if (shellId) addon.hideNativeBrowserShell(shellId); win?.destroy() } catch {}
  app.exit(report.passed ? 0 : 1)
})
