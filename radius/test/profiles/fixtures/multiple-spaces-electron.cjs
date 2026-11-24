/* eslint-disable @typescript-eslint/no-require-imports -- Owned Electron integration fixture. */
/* global require, process, setTimeout, clearTimeout */
const { app, BrowserWindow, screen, session } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const vm = require('node:vm')
const dir = process.env.RADIUS_SPACES_TEST_DIR, root = process.env.RADIUS_SPACES_ROOT, phase = process.env.RADIUS_SPACES_PHASE
app.setPath('userData', join(dir, 'owned-user-data'))
app.on('window-all-closed', () => {})
const profile = { id: 'work', name: 'Default', avatar: '', partition: 'persist:shared-work', createdAtMs: 1 }
globalThis.__spacesTestProfileRegistry = { getProfile: id => id === profile.id ? profile : null, getDefaultProfileId: () => profile.id }
const { SpaceRegistry } = require(join(dir, 'registry.cjs'))
const { createProfileSpaces, readLastActiveSpace } = require(join(dir, 'spaces.cjs'))
const { NativeSpaceCommandRouter } = require(join(dir, 'commands.cjs'))
const store = require(join(dir, 'sessions.cjs'))
const { probe } = require(join(dir, 'controls.node'))
const addon = require(join(root, 'native/macos-native-browser-shell/build/Release/native_browser_shell_bridge.node'))
const base = JSON.parse(fs.readFileSync(join(root, 'native/macos-native-browser-shell/src/swift/Tests/RadiusNativeTabsTests/Fixtures/native-shell-protocol-state.generated.json')))
const catalog = join(dir, 'spaces.json')
const registry = new SpaceRegistry({ profiles: () => [profile],
  load: () => fs.existsSync(catalog) ? JSON.parse(fs.readFileSync(catalog)) : null,
  save: value => fs.writeFileSync(catalog, JSON.stringify(value)),
})
const windows = [], loads = new Map(), states = new Map(), commands = []
const report = { phase, passed: false, cases: [], errors: [], versions: process.versions, realProfileCount: 1 }
let bounds, active
const inspect = (window, id) => JSON.parse(probe(window.getNativeWindowHandle(), 'inspect', id))
const click = (window, id) => probe(window.getNativeWindowHandle(), 'click', id)
function refresh() {
  for (const window of windows) {
    const state = states.get(window.id)
    if (!state || window.isDestroyed()) continue
    state.spaces = registry.project(window.space); state.revision++
    assert(addon.updateNativeBrowserShell(state.shellId, JSON.stringify(state)))
  }
}
function makeWindow(spaceId) {
  const saved = store.readTabSessionWindows(profile.id).find(value => registry.spaceForSession(profile.id, value.id)?.id === spaceId
    && !windows.some(window => store.getTabSessionWindowId(window.id) === value.id))
  const sessionId = saved?.id ?? registry.newWindowSessionId(spaceId)
  assert.equal(store.readTabSessionSnapshot(profile.id, sessionId) === null, !saved, 'New Spaces must start empty')
  const window = new BrowserWindow({ ...bounds, show: false, frame: false, profilePersistentTabs: true,
    browserTabSessionOptions: { partition: profile.partition, maxTabs: saved?.tabs.length ?? 1 },
    ...(saved ? { browserTabSessionWindow: { version: 3, ...saved } } : {}),
    webPreferences: { partition: 'persist:fixture-host', contentviewTag: true, nodeIntegration: true, contextIsolation: false, sandbox: false } })
  window.space = spaceId; windows.push(window)
  store.assignTabSessionWindowId(window.id, sessionId)
  const loading = (async () => {
    await window.loadURL('data:text/html,<textarea>Unsaved space draft</textarea>')
    probe(window.getNativeWindowHandle(), 'seed-preferences', '320')
    const state = { ...base, shellId: `multiple-${window.id}`, revision: 1, sidebarWidth: 320, sidebarCollapsed: false,
      tabs: [], tabGroups: [], tabSections: [], activeTabId: null,
      spaces: registry.project(spaceId), spaceCreation: { profileId: profile.id, requestId: 0, profiles: [{ id: profile.id, name: profile.name }] },
      updatePresentation: { visible: false, busy: false, label: 'Update', tooltip: '' },
      downloadsPresentation: { ...base.downloadsPresentation, visible: false },
      splitLayout: { slots: [], activeSlotId: null, focusedCellId: null }, splitPaneToolbars: [],
      singlePaneLayout: { ...base.singlePaneLayout, enabled: false },
    }
    states.set(window.id, state)
    const router = new NativeSpaceCommandRouter({ current: () => window.isDestroyed() ? null : state,
      select: async id => { await controller.switchTo(window, id) },
      create: (input, draftId) => context.createBrowserSpace(window, input, draftId),
      acknowledge: result => {
        if (result.status !== 'accepted') report.errors.push(result)
        assert(addon.acknowledgeNativeBrowserShellCommand(state.shellId, JSON.stringify(result)))
      },
    })
    assert(addon.showNativeBrowserShell(state.shellId, window.getNativeWindowHandle(), JSON.stringify(state), raw => {
      const intent = JSON.parse(raw)
      if (intent.action === 'create-space' || intent.action === 'select-space') commands.push(router.dispatch(intent))
      else report.errors.push({ unexpectedAction: intent.action })
    }, () => {}))
  })()
  loads.set(window.id, loading)
  return window
}
const controller = createProfileSpaces({ spaceId: window => window.space, hasSpace: id => Boolean(registry.get(id)),
  create: makeWindow, ready: window => loads.get(window.id), selected: id => {
    active = windows.find(window => window.space === id); refresh()
  },
})
const context = vm.createContext({ spaceRegistry: registry, createdSpaceDrafts: new Map(),
  spaceForWindow: window => registry.get(window.space), getWindowContext: () => ({ mode: 'browser' }),
  refreshNativeProfileSpaces: refresh, selectBrowserSpace: (source, id) => controller.switchTo(source, id),
  // The rest of what production createBrowserSpace reads from main/index.ts.
  profileSpaces: controller, beginSpaceOperation: () => ({ finish() {} }),
  ProfileSpaceSwitchCancelledError: class ProfileSpaceSwitchCancelledError extends Error {},
})
vm.runInContext(fs.readFileSync(join(dir, 'create-space.js'), 'utf8'), context)
store.registerTabSessionHandlers(() => profile.id)
const evaluate = (window, code) => window.webContents.executeJavaScript(code)
async function saveTabs(window) {
  const result = await evaluate(window, `(async () => {
    const ns = window.webContents;
    if (!ns.getCurrentWindowSnapshot().ids.length) {
      const a = ns.createTab({url:${JSON.stringify(`data:text/html,<title>${window.space} One</title>`)},partition:${JSON.stringify(profile.partition)},active:true});
      const b = ns.createTab({url:${JSON.stringify(`data:text/html,<title>${window.space} Two</title>`)},partition:${JSON.stringify(profile.partition)},active:false});
      ns.groupTabs([a,b], {title:'Owned group',color:'blue'});
    }
    const snapshot = ns.getCurrentWindowSnapshot();
    const tabs = snapshot.states.map((tab,index) => ({id:'tab-'+index,browserTabId:tab.id,
      url:${JSON.stringify(`data:text/html,<title>${window.space}</title>`)},title:${JSON.stringify(window.space)},
      restoreDisposition:index === 0 ? 'immediate' : 'on-demand', groupId:'owned'}));
    const saved = {version:3,tabs,groups:[{id:'owned',name:'Owned group',color:'blue',collapsed:false,createdAt:1,tabIds:tabs.map(t=>t.id)}],activeTabId:tabs[0].id};
    const ok = await require('electron').ipcRenderer.invoke('browser-shell:tabs:session:save',saved);
    return {ok,ids:snapshot.ids,saved};
  })()`)
  if (!result.ok) report.sessionWriteFailure = { input: result.saved, readback: store.readTabSessionWindows('work') }
  assert(result.ok, 'The production session writer must round-trip with the native store')
  return result.ids
}
async function main() {
  app.dock?.hide()
  const display = screen.getAllDisplays().find(value => value.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display)
  bounds = { x: display.bounds.x + 40, y: display.bounds.y + 40, width: 900, height: 800 }
  assert(bounds.x + bounds.width <= display.bounds.x + display.bounds.width && bounds.y + bounds.height <= display.bounds.y + display.bounds.height)
  const cookies = session.fromPartition(profile.partition).cookies
  registry.list()
  if (phase === 'fresh') {
    await cookies.set({ url: 'https://spaces.example.test', name: 'login', value: 'shared', expirationDate: Date.now() / 1000 + 3600 })
    const first = makeWindow('work'); active = first; await loads.get(first.id); first.showInactive()
    const firstIds = await saveTabs(first)
    const before = fs.readFileSync(catalog, 'utf8')
    click(first, 'radius.native-shell.add-space')
    assert.equal(inspect(first, 'radius.native-shell.space-creation').hidden, false)
    probe(first.getNativeWindowHandle(), 'space-name', 'Discard me')
    click(first, 'radius.native-shell.cancel-space')
    assert.equal(inspect(first, 'radius.native-shell.space-creation').hidden, true)
    assert.equal(fs.readFileSync(catalog, 'utf8'), before)
    assert.equal(windows.length, 1)
    report.cases.push('cancel-creates-nothing')
    click(first, 'radius.native-shell.add-space')
    probe(first.getNativeWindowHandle(), 'space-name', 'Research')
    click(first, 'radius.native-shell.create-space'); click(first, 'radius.native-shell.create-space')
    const started = Date.now()
    while (!commands.length && Date.now() - started < 5000) await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(commands.length, 1, 'Native creation dispatches exactly once')
    await Promise.all(commands)
    assert.equal(report.errors.length, 0, JSON.stringify(report.errors))
    assert.equal(registry.list().length, 2)
    assert.equal(active.space, registry.list().find(value => value.id !== 'work').id)
    assert.equal(inspect(first, 'radius.native-shell.space-creation').hidden, true)
    assert.equal(registry.get(active.space).profileId, 'work')
    assert.equal((await cookies.get({ name: 'login' }))[0].value, 'shared')
    const second = active, secondIds = await saveTabs(second)
    assert(secondIds.every(id => !firstIds.includes(id)))
    await controller.switchTo(second, 'work')
    assert.equal(active, first)
    assert.deepEqual(await evaluate(first, 'window.webContents.getCurrentWindowSnapshot().ids'), firstIds)
    assert.equal(await evaluate(first, 'document.querySelector("textarea").value'), 'Unsaved space draft')
    await controller.switchTo(first, second.space)
    assert.equal(active, second)
    assert.deepEqual(await evaluate(second, 'window.webContents.getCurrentWindowSnapshot().ids'), secondIds)
    const saved = store.readTabSessionWindows('work')
    assert.equal(saved.length, 2)
    report.sessions = saved.map(value => ({ id: value.id, spaceId: registry.spaceForSession('work', value.id).id, urls: value.tabs.map(tab => tab.url) }))
    fs.writeFileSync(join(dir, 'expected.json'), JSON.stringify({ spaceId: second.space, sessions: report.sessions }))
    report.cases.push('native-create-acknowledged-once', 'shared-cookie-partition', 'distinct-native-tabs-retained-on-switch', 'two-independent-native-session-writes')
  } else {
    const expected = JSON.parse(fs.readFileSync(join(dir, 'expected.json')))
    assert.equal(readLastActiveSpace(), expected.spaceId)
    assert.equal((await cookies.get({ name: 'login' }))[0].value, 'shared')
    const saved = store.readTabSessionWindows('work')
    assert.equal(saved.length, 2)
    for (const previous of expected.sessions) {
      const restored = saved.find(value => value.id === previous.id)
      assert(restored)
      assert.deepEqual(restored.tabs.map(tab => tab.url), previous.urls)
      const window = makeWindow(previous.spaceId); await loads.get(window.id)
      const snapshot = await evaluate(window, '(() => { const s = window.webContents.getCurrentWindowSnapshot(); return {ids:s.ids,states:s.states.map(t=>({url:t.url,groupId:t.groupId}))} })()')
      assert.equal(snapshot.ids.length, 2)
      assert(snapshot.states.every(tab => previous.urls.includes(tab.url)))
      assert(snapshot.states.every(tab => tab.groupId != null))
    }
    report.cases.push('last-space-persisted', 'cookie-survives-restart', 'each-space-restores-only-own-tabs-and-groups')
  }
  report.passed = true
}
const timeout = setTimeout(() => finish(new Error('Multiple Spaces integration timed out')), 35000)
async function finish(error) {
  clearTimeout(timeout)
  if (error) { report.errors.push(String(error.stack || error)); report.passed = false }
  for (const window of windows) if (!window.isDestroyed()) {
    const state = states.get(window.id)
    if (state) addon.hideNativeBrowserShell(state.shellId)
    window.destroy()
  }
  fs.writeFileSync(join(dir, `${phase}.json`), JSON.stringify(report, null, 2))
  if (report.passed) {
    await session.fromPartition(profile.partition).cookies.flushStore()
    app.quit()
  } else app.exit(1)
}
app.whenReady().then(main).then(() => finish(), finish)
