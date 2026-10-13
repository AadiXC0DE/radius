/* eslint-disable @typescript-eslint/no-require-imports -- Owned Electron integration fixture. */
/* global require, process, performance, setTimeout, setInterval, clearInterval */
const { app, BrowserWindow, session, screen, nativeTheme } = require('electron')
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { readFileSync, writeFileSync, existsSync } = require('node:fs')
const { spawn } = require('node:child_process')
const { join } = require('node:path')
const dir = process.env.RADIUS_SPACES_TEST_DIR
const { createProfileSpaces, readLastActiveSpace } = require(join(dir, 'spaces.cjs'))
const { registerProfileSpaceIpc } = require(join(dir, 'ipc.cjs'))
const { dispatchNativeBrowserShellIntent } = require(join(dir, 'intents.cjs'))
const { NativeSpaceCommandRouter } = require(join(dir, 'space-commands.cjs'))
const { probe } = require(join(dir, 'controls.node'))
const addon = require(join(dir, 'native_browser_shell_bridge.node'))
const fixture = JSON.parse(readFileSync(process.env.RADIUS_SPACES_STATE_FIXTURE, 'utf8'))
app.setPath('userData', join(dir, 'fresh-user-data'))
app.on('window-all-closed', () => {})
const profiles = [
  { id: 'work', name: 'Work', color: '#8f84da' },
  { id: 'personal', name: 'Personal', color: '#d48591' },
  { id: 'research', name: 'Research', color: '#669f91' },
]
const windows = [], loads = new Map(), states = new Map(), pending = []
const report = { cases: [], errors: [], spaceMenus: [], personalDataAccessed: false, globalInputUsed: false }
const floatingSidebar = process.env.RADIUS_SPACES_FLOATING === '1'
const sidebarPresentation = window => {
  const { x, y, width, height, alpha, hidden } = JSON.parse(probe(window.getNativeWindowHandle(), 'inspect', 'radius.native-shell.sidebar'))
  return { x, y, width, height, alpha, hidden }
}
if (floatingSidebar) report.floatingSidebarChecks = []
const projectedRows = Math.max(2, Math.min(500, Number(process.env.RADIUS_SPACES_PROJECTED_ROWS) || 2))
report.projectedRowsPerProfile = projectedRows
report.actualChromiumTabsPerProfile = 2
report.windowSpans = []
const stage = value => { report.stage = value; writeFileSync(join(dir, 'progress.json'), JSON.stringify(report, null, 2)) }
let origin, bounds, server, active
let captureSwitch = false
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const evalIn = async (window, code) => {
  try { return await window.webContents.executeJavaScript(code) }
  catch (error) { throw new Error(`Renderer ${window.profile}: ${code.slice(0, 100)}: ${error.message}`) }
}
const retainedState = `(() => { const s = window.webContents.getCurrentWindowSnapshot();
  return { snapshot: { ids:s.ids, layout:s.layout, states:s.states.map(t=>({id:t.id,groupId:t.groupId})) },
    draft:document.querySelector('textarea').value, ticks:window.ticks }; })()`
async function until(predicate, description) {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > 15_000) throw new Error(`Timed out: ${description}`)
    await sleep(20)
  }
}
function makeWindow(id) {
  const window = new BrowserWindow({ ...bounds, show: false, frame: false,
    webPreferences: { partition: `persist:owned-space-${id}`, contentviewTag: true,
      nodeIntegration: true, contextIsolation: false, sandbox: false, backgroundThrottling: false } })
  window.profile = id
  if (process.env.RADIUS_SPACES_TRACE === '1') for (const method of ['showInactive', 'hide', 'setBounds']) {
    const original = window[method].bind(window)
    window[method] = (...args) => {
      const started = performance.now()
      try { return original(...args) }
      finally { report.windowSpans.push({ profile: id, method, ms: performance.now() - started }) }
    }
  }
  probe(window.getNativeWindowHandle(), floatingSidebar ? 'seed-floating-preferences' : 'seed-preferences', '260')
  windows.push(window)
  window.on('focus', () => { for (const sibling of controller.activate(window)) sibling.hide() })
  window.on('closed', () => controller.forget(window.id))
  const loading = (async () => {
    stage(`loading-${id}`)
    const partition = session.fromPartition(`persist:owned-space-${id}`)
    partition.webRequest.onBeforeRequest((request, callback) => callback({
      cancel: /^https?:/.test(request.url) && !request.url.startsWith(origin + '/') }))
    await partition.cookies.set({ url: origin, name: 'account', value: id })
    await window.loadURL(`${origin}/?profile=${id}`)
    await evalIn(window, `window.spaceApi = require(${JSON.stringify(join(dir, 'preload.cjs'))}).profilesApi;
      localStorage.setItem('account', ${JSON.stringify(id)});
      document.querySelector('textarea').value = ${JSON.stringify(`Unsaved ${id}`)};
      window.ticks = 0; setInterval(() => window.ticks++, 10);
      const ns = window.webContents;
      window.ownedTabs = [ns.createTab({url:'about:blank',active:true}), ns.createTab({url:'about:blank',active:false})];
      ns.groupTabs(window.ownedTabs, {title:${JSON.stringify(id)}, color:'blue'});
      ns.splitTabs(window.ownedTabs[0], window.ownedTabs[1], {direction:'right'}); void 0;`)
    const profile = profiles.find(profile => profile.id === id)
    const ownedTabs = await evalIn(window, 'window.webContents.getCurrentWindowSnapshot().ids')
    const state = { ...fixture, shellId: `space-${window.id}`, revision: 1, nativeRevision: 1,
      nativeLayoutRevision: 1, profileName: profile.name, accentColor: profile.color, dark: process.env.RADIUS_SPACES_DARK === '1',
      spaces: profiles.map(profile => ({ ...profile, active: profile.id === id })),
      spaceCreation: { profileId: id, requestId: 0, profiles: profiles.map(profile => ({ id: profile.id, name: profile.name })) },
      updatePresentation: { ...fixture.updatePresentation, visible: false },
      downloadsPresentation: { ...fixture.downloadsPresentation, visible: false },
      sidebarWidth: 260, sidebarMinimumWidth: 180, sidebarCollapsed: floatingSidebar, contentFullscreen: false,
      activeTabId: ownedTabs[0], tabs: ownedTabs.map((tabId, index) => ({
        ...fixture.tabs[0], tabId, title: `${profile.name} ${index ? 'Research' : 'Notes'}`,
        url: `${origin}/?profile=${id}`, pinned: false, active: index === 0,
        favicons: [], audible: false, canGoBack: false,
      })), tabGroups: [], tabSections: [],
      splitLayout: { slots: [], activeSlotId: null, focusedCellId: null },
      splitPaneToolbars: [], singlePaneLayout: { ...fixture.singlePaneLayout, enabled: false },
    }
    for (let index = state.tabs.length; index < projectedRows; index++) state.tabs.push({
      ...state.tabs[0], tabId: 100_000 + index, title: `${profile.name} projected row ${index + 1}`, active: false,
    })
    states.set(window.id, state)
    const spaceCommands = new NativeSpaceCommandRouter({
      current: () => window.isDestroyed() ? null : state,
      select: async profileId => { await controller.switchTo(window, profileId) },
      acknowledge: result => {
        assert.equal(result.status, 'accepted', result.message)
        assert(addon.acknowledgeNativeBrowserShellCommand(state.shellId, JSON.stringify(result)))
      },
    })
    stage(`attaching-native-${id}`)
    assert(addon.showNativeBrowserShell(state.shellId, window.getNativeWindowHandle(), JSON.stringify(state), raw => {
      const intent = JSON.parse(raw)
      if (intent.action === 'open-profile-menu') { report.spaceMenus.push(intent); return }
      if (intent.action !== 'select-space') return
      const operation = process.env.RADIUS_SPACES_RENDERER_ROUTE === '1'
        ? dispatchNativeBrowserShellIntent({ state, intent, actions: {}, effects: {
        selectSpace: async profileId => {
          await evalIn(window, `window.spaceApi.switchProfile(${JSON.stringify(profileId)})`)
        },
      } }).then(outcome => { assert.equal(outcome.status, 'accepted') })
        : spaceCommands.dispatch(intent)
      operation.catch(error => report.errors.push(error.stack))
      pending.push(operation)
    }, () => {}), 'Attach real native sidebar')
    stage(`ready-${id}`)
    return window
  })()
  loads.set(window.id, loading)
  return window
}
const controller = createProfileSpaces({
  spaceId: window => window.profile,
  hasSpace: id => profiles.some(profile => profile.id === id),
  create: makeWindow,
  ready: window => loads.get(window.id),
  prepareTransition: (source, target) => {
    const originalSidebar = floatingSidebar ? sidebarPresentation(source) : null
    const from = profiles.findIndex(profile => profile.id === source.profile)
    const to = profiles.findIndex(profile => profile.id === target.profile)
    const direction = to < from ? -1 : 1
    const started = performance.now()
    assert(addon.transitionNativeBrowserShellSpace(states.get(source.id).shellId, states.get(target.id).shellId, direction),
      'Native animation must prepare for cold and retained Spaces')
    const prepareMs = performance.now() - started
    if (captureSwitch) {
      // Reproduce window activation work taking longer than the interaction
      // duration. This is a test-only stall, never a production input delay.
      const event = JSON.parse(probe(target.getNativeWindowHandle(), 'geometry', ''))
      report.motionEvent = event
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.RADIUS_SPACES_CAPTURE_STALL_MS ?? 0))
    }
    const overlay = JSON.parse(probe(target.getNativeWindowHandle(), 'inspect', 'radius.space.transition'))
    assert(overlay && overlay.height > 100)
    assert.equal(overlay.interactive, false)
    assert.equal(probe(source.getNativeWindowHandle(), 'inspect', 'radius.space.transition'), 'null', 'Old overlay released on retarget')
    if (floatingSidebar) {
      assert.deepEqual(sidebarPresentation(target), originalSidebar, 'The destination inherits the inset frame before showing')
      probe(source.getNativeWindowHandle(), 'resign-key', '')
      assert.deepEqual(sidebarPresentation(source), originalSidebar, 'Window focus handoff must not collapse the outgoing page')
    }
    report.cases.push({ name: 'native-transition-prepared', from: source.profile, to: target.profile, direction, prepareMs, overlay })
    if (!report.transitionStartCapture) {
      report.transitionStartCapture = join(dir, 'transition-start.png')
      assert(probe(target.getNativeWindowHandle(), 'capture', report.transitionStartCapture))
    }
  },
  selected: id => { active = windows.find(window => window.profile === id && window.isVisible()) },
})
registerProfileSpaceIpc(async (source, profileId) => {
  const result = await controller.switchTo(source, profileId)
  return { windowId: result.window.id, created: result.created, profile: profiles.find(profile => profile.id === profileId) }
})

app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(display => display.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display, 'A dedicated virtual display is required')
  assert.equal(display.bounds.width, Number(process.env.CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_WIDTH))
  bounds = { x: display.bounds.x + 40, y: display.bounds.y + 40, width: 980, height: 700 }
  report.display = { id: display.id, bounds: display.bounds, refresh: process.env.CODEX_VIRTUAL_DISPLAY_REFRESH_HZ }
  server = createServer((_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<body><textarea></textarea></body>') })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${server.address().port}`
  active = makeWindow('work')
  await loads.get(active.id)
  active.showInactive()
  if (floatingSidebar) {
    report.floatingInitialSidebar = sidebarPresentation(active)
    probe(active.getNativeWindowHandle(), 'hover', 'radius.native-shell.sidebar-reveal-edge')
    await until(() => {
      report.floatingRevealedSidebar = sidebarPresentation(active)
      return report.floatingRevealedSidebar.x === 6 && report.floatingRevealedSidebar.alpha === 1
    }, 'floating sidebar reveal')
  }
  const first = active, firstId = active.webContents.id
  const original = await evalIn(first, retainedState)
  for (const id of ['personal', 'research', 'work', 'personal', 'research', 'work']) {
    stage(`switching-${id}`)
    const source = active
    const originalSidebar = floatingSidebar ? sidebarPresentation(source) : null
    const identifier = `radius.native-shell.space.${id}`
    await until(() => probe(source.getNativeWindowHandle(), 'inspect', identifier) !== 'null', 'native Space dot')
    const before = performance.now(), count = pending.length
    probe(source.getNativeWindowHandle(), 'click', identifier)
    await until(() => pending.length > count, 'native intent')
    await pending.at(-1)
    await loads.get(active.id)
    assert.equal(active.profile, id)
    assert.deepEqual(active.getBounds(), bounds)
    assert.equal(windows.filter(window => window.isVisible()).length, 1)
    assert(windows.every(window => !window.isDestroyed()))
    const account = await evalIn(active, `({storage:localStorage.getItem('account'), cookie:document.cookie})`)
    assert.equal(account.storage, id)
    assert.equal(account.cookie, `account=${id}`)
    report.cases.push({ name: `native-dot-to-${id}`, windowId: active.id, elapsedMs: performance.now() - before })
    if (floatingSidebar) {
      assert.deepEqual(sidebarPresentation(active), originalSidebar)
      await until(() => probe(active.getNativeWindowHandle(), 'inspect', 'radius.space.transition') === 'null', 'floating transition cleanup')
      // Outlive both paging and any obsolete source/destination pointer-exit timer.
      await sleep(180)
      assert.deepEqual(sidebarPresentation(active), originalSidebar, 'The inset remains open after the handoff settles')
      report.floatingSidebarChecks.push({ profile: id, ...sidebarPresentation(active) })
    }
    if (!report.transitionEndCapture) {
      await until(() => probe(active.getNativeWindowHandle(), 'inspect', 'radius.space.transition') === 'null', 'first transition cleanup')
      report.transitionEndCapture = join(dir, 'transition-end.png')
      assert(probe(active.getNativeWindowHandle(), 'capture', report.transitionEndCapture))
    }
  }
  assert.equal(windows.length, 3)
  assert.equal(active, first)
  assert.equal(active.webContents.id, firstId)
  const after = await evalIn(first, retainedState)
  assert.deepEqual(after.snapshot.ids, original.snapshot.ids)
  assert.deepEqual(after.snapshot.layout, original.snapshot.layout)
  assert.deepEqual(after.snapshot.states.map(tab => tab.groupId), original.snapshot.states.map(tab => tab.groupId))
  assert.equal(after.draft, original.draft)
  assert(after.ticks > original.ticks)
  assert.equal(readLastActiveSpace(), 'work')
  assert.equal(probe(active.getNativeWindowHandle(), 'inspect', 'radius.native-shell.profile-button'), 'null')
  probe(active.getNativeWindowHandle(), 'click', 'radius.native-shell.add-space')
  assert.equal(JSON.parse(probe(active.getNativeWindowHandle(), 'inspect', 'radius.native-shell.space-creation')).hidden, false)
  probe(active.getNativeWindowHandle(), 'click', 'radius.native-shell.cancel-space')
  assert.equal(report.spaceMenus.length, 0, 'Space creation is a local sidebar draft, not a popup')
  report.cases.push({ name: 'retained-native-tab-group-split-draft-and-runtime', ids: after.snapshot.ids })
  // Reversal starts before waiting for the first animation to settle.
  await controller.switchTo(active, 'personal')
  await controller.switchTo(active, 'work')
  await until(() => probe(active.getNativeWindowHandle(), 'inspect', 'radius.space.transition') === 'null', 'Space transition cleanup')
  assert.equal(active, first)
  assert.equal(windows.filter(window => window.isVisible()).length, 1)
  report.cases.push({ name: 'rapid-reversal-completes-without-stale-overlay' })
  if (process.env.RADIUS_SPACES_CAPTURE) {
    const target = windows.find(window => window.profile === 'personal')
    target.setTitle('Owned Space Motion Capture')
    target.showInactive()
    const geometry = JSON.parse(probe(target.getNativeWindowHandle(), 'geometry', ''))
    const geometryPath = join(dir, 'sidebar-geometry.json'), readyPath = join(dir, 'capture-ready.json')
    writeFileSync(geometryPath, JSON.stringify(geometry))
    const recorder = spawn(process.env.RADIUS_SPACES_CAPTURE, ['--mode', 'duration', '--pid', String(process.pid),
      '--bundle-id', 'com.github.Electron', '--window-title', 'Owned Space Motion Capture',
      '--geometry-file', geometryPath, '--output-dir', join(dir, 'capture'), '--ready-file', readyPath,
      '--duration', '2', '--fps', '100'], { stdio: ['ignore', 'pipe', 'pipe'] })
    let recorderLog = ''
    recorder.stdout.on('data', data => { recorderLog += data }); recorder.stderr.on('data', data => { recorderLog += data })
    const completed = new Promise(resolve => recorder.once('exit', resolve))
    await until(() => existsSync(readyPath) || recorder.exitCode !== null, 'first captured sidebar frame')
    assert.equal(recorder.exitCode, null, recorderLog)
    const ready = JSON.parse(readFileSync(readyPath, 'utf8'))
    assert.equal(Number(ready.windowID), geometry.windowID)
    const continuous = process.env.RADIUS_SPACES_CAPTURE_CONTINUOUS === '1'
    if (continuous) {
      // Keep the owned SCWindow stream alive while the destination is fully
      // occluded. This separates animation cadence from recorder reacquisition
      // when an orderOut/orderFront pair temporarily removes its target.
      const sourceGeometry = JSON.parse(probe(active.getNativeWindowHandle(), 'geometry', ''))
      probe(target.getNativeWindowHandle(), 'order-behind', String(sourceGeometry.windowID))
    } else target.hide()
    await sleep(100)
    captureSwitch = true
    await controller.switchTo(active, 'personal')
    captureSwitch = false
    report.motionTrace = []
    const trace = () => report.motionTrace.push({ monotonicNs: process.hrtime.bigint().toString(),
      overlay: JSON.parse(probe(target.getNativeWindowHandle(), 'inspect', 'radius.space.transition')) })
    if (process.env.RADIUS_SPACES_TRACE === '1') trace()
    const traceTimer = process.env.RADIUS_SPACES_TRACE === '1' ? setInterval(trace, 10) : null
    try { assert.equal(await completed, 0, recorderLog) }
    finally { if (traceTimer) clearInterval(traceTimer) }
    writeFileSync(join(dir, 'capture-recorder.log'), recorderLog)
    const manifest = JSON.parse(readFileSync(join(dir, 'capture/manifest.json'), 'utf8'))
    report.motionCapture = { geometry, ready, manifest, continuous }
    await controller.switchTo(active, 'work')
  }
  const spaceState = states.get(active.id)
  const originalSpaces = spaceState.spaces
  for (const count of [1, 2, 3, 6]) {
    const dots = Array.from({ length: count }, (_, index) => ({ id: `stable-${index}`, name: `Stable ${index}`, color: '#6688aa', active: index === 0 }))
    let positions
    for (let selected = 0; selected < count; selected++) {
      spaceState.spaces = dots.map((dot, index) => ({ ...dot, active: index === selected }))
      spaceState.revision++
      assert(addon.updateNativeBrowserShell(spaceState.shellId, JSON.stringify(spaceState)))
      const lane = JSON.parse(probe(active.getNativeWindowHandle(), 'inspect', 'radius.native-shell.spaces'))
      assert.equal(lane.hidden, false)
      if (count >= 1) {
        const current = dots.map(dot => {
          const value = JSON.parse(probe(active.getNativeWindowHandle(), 'inspect', `radius.native-shell.space.${dot.id}`))
          assert(value && !value.hidden)
          return { x: value.x, y: value.y, width: value.width, height: value.height }
        })
        if (positions) assert.deepEqual(current, positions, 'Switching cannot move or drop any dot')
        positions = current
      }
    }
  }
  spaceState.spaces = originalSpaces; spaceState.revision++
  assert(addon.updateNativeBrowserShell(spaceState.shellId, JSON.stringify(spaceState)))
  report.cases.push({ name: 'stable-membership-and-singleton-creation-entry' })
  if (process.env.RADIUS_SPACES_SETTINGS_BRIDGE) {
    const settings = require(join(dir, 'macos_settings_bridge.node'))
    process.env.BROWSER_SHELL_INITIAL_WINDOW_BOUNDS = `${bounds.x},${bounds.y},${bounds.width},${bounds.height}`
    const snapshot = { selectedPaneId: 'profiles', selectedToolbarItemId: 'profiles',
      toolbarItems: [{ id: 'profiles', label: 'Profiles', paneId: 'profiles', icon: 'person.2' }],
      panes: { profiles: { id: 'profiles', kind: 'profiles', label: 'Profiles', profiles: { items: [] } } },
      metadata: { createProfile: true, sourceWindowId: first.id }, resolvedAppearance: 'light' }
    const actions = []
    assert(settings.showSettingsWindow(JSON.stringify(snapshot), { onAction: raw => actions.push(JSON.parse(raw)) }))
    assert.equal(JSON.parse(probe(first.getNativeWindowHandle(), 'profile-inspect', '')).open, true)
    assert.equal(JSON.parse(probe(first.getNativeWindowHandle(), 'profile-inspect', '')).focused, true)
    probe(first.getNativeWindowHandle(), 'profile-capture', join(dir, 'create-profile-sheet.png'))
    probe(first.getNativeWindowHandle(), 'profile-type', 'Unsent draft')
    assert(settings.showSettingsWindow(JSON.stringify(snapshot)))
    assert.equal(JSON.parse(probe(first.getNativeWindowHandle(), 'profile-inspect', '')).name, 'Unsent draft')
    probe(first.getNativeWindowHandle(), 'profile-cancel', '')
    assert.equal(actions.length, 0, 'Cancel creates nothing')
    assert(settings.showSettingsWindow(JSON.stringify(snapshot)))
    probe(first.getNativeWindowHandle(), 'profile-confirm', '')
    assert.equal(actions.length, 0, 'Blank name creates nothing')
    probe(first.getNativeWindowHandle(), 'profile-type', '  Named Space  ')
    probe(first.getNativeWindowHandle(), 'profile-confirm', '')
    probe(first.getNativeWindowHandle(), 'profile-confirm', '')
    assert.deepEqual(actions, [{ type: 'create-profile', name: 'Named Space', sourceWindowId: first.id }])
    assert.equal(JSON.parse(probe(first.getNativeWindowHandle(), 'profile-inspect', '')).open, false)
    settings.closeSettingsWindow()
    report.cases.push({ name: 'shared-profile-sheet-cancel-confirm-once-and-origin' })
  }
  for (const dark of [false, true]) {
    nativeTheme.themeSource = dark ? 'dark' : 'light'
    for (const width of [180, 220, 320]) {
      const state = states.get(active.id)
      state.dark = dark; state.sidebarWidth = width; state.revision++
      probe(active.getNativeWindowHandle(), 'seed-preferences', String(width))
      addon.hideNativeBrowserShell(state.shellId)
      assert(addon.showNativeBrowserShell(state.shellId, active.getNativeWindowHandle(), JSON.stringify(state), () => {}, () => {}))
      await sleep(100)
      assert(probe(active.getNativeWindowHandle(), 'capture', join(dir, `spaces-${dark ? 'dark' : 'light'}-${width}.png`)))
      const lane = JSON.parse(probe(active.getNativeWindowHandle(), 'inspect', 'radius.native-shell.spaces'))
      assert(lane && lane.width >= 24 && lane.height === 32)
      assert.equal(lane.width, width - 80)
      assert.equal(lane.x + lane.width / 2, width / 2)
      assert.equal(probe(active.getNativeWindowHandle(), 'inspect', 'radius.native-shell.profile-button'), 'null')
      const selectedDot = JSON.parse(probe(active.getNativeWindowHandle(), 'inspect', 'radius.native-shell.space.work'))
      const inactiveId = 'radius.native-shell.space.personal'
      const idleDot = JSON.parse(probe(active.getNativeWindowHandle(), 'inspect', inactiveId))
      assert.equal(selectedDot.dot.diameter, 8)
      assert.equal(idleDot.dot.diameter, 6)
      assert.equal(idleDot.dot.layers, 1)
      assert.equal(idleDot.dot.border, 0)
      assert.equal(idleDot.dot.backgroundAlpha, 0)
      probe(active.getNativeWindowHandle(), 'hover', inactiveId)
      const hoveredDot = JSON.parse(probe(active.getNativeWindowHandle(), 'inspect', inactiveId))
      assert(hoveredDot.dot.rgb.every((channel, index) => channel < idleDot.dot.rgb[index]))
      assert.equal(hoveredDot.dot.backgroundAlpha, 0)
      assert.equal(hoveredDot.dot.border, 0)
      await sleep(100)
      if (width === 320) assert(probe(active.getNativeWindowHandle(), 'capture', join(dir, `spaces-${dark ? 'dark' : 'light'}-hover.png`)))
      probe(active.getNativeWindowHandle(), 'leave', inactiveId)
      report.cases.push({ name: 'footer-layout', dark, width, lane })
    }
  }
  await assert.rejects(evalIn(active, 'window.spaceApi.switchProfile("unknown")'), /available/)
  report.cases.push({ name: 'invalid-space-rejected' })
  for (const window of windows) await window.webContents.session.flushStorageData()
  report.passed = true
  finish(0)
}).catch(error => { report.errors.push(error.stack); finish(1) })

function finish(code) {
  for (const state of states.values()) addon.hideNativeBrowserShell(state.shellId)
  server?.close()
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(code)
}
setTimeout(() => { report.errors.push('Fixture runtime timeout'); finish(1) }, 75_000).unref()
