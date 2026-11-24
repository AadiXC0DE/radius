/* global require, process, __dirname, setTimeout, clearTimeout */
/* eslint-disable @typescript-eslint/no-require-imports -- Electron main-process fixture is CommonJS. */
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { app, BrowserWindow, webContents } = require('electron')

const radius = resolve(__dirname, '../../..')
const runDir = process.env.RADIUS_SPLIT_CLOSE_RUN_DIR
const addon = require(join(radius, 'native/macos-native-browser-shell/build/Release/native_browser_shell_bridge.node'))
const fixture = JSON.parse(readFileSync(join(radius,
  'native/macos-native-browser-shell/src/swift/Tests/RadiusNativeTabsTests/Fixtures/native-shell-protocol-state.generated.json'), 'utf8'))
const { NativeBrowserShellViewportGeometryController } = require(join(runDir, 'geometry-controller.cjs'))
const result = { cases: [], hiddenWindowsOnly: true, versions: process.versions }
app.setPath('userData', join(runDir, 'profile'))
app.commandLine.appendSwitch('use-mock-keychain')
app.on('window-all-closed', () => {})
const pause = ms => new Promise(resolvePause => setTimeout(resolvePause, ms))
async function waitFor(check, label) {
  for (let attempt = 0; attempt < 400; attempt++) {
    if (check()) return
    await pause(10)
  }
  throw Error(`Timed out: ${label}`)
}
const leaves = node => node.kind === 'leaf' ? [node] : node.children.flatMap(leaves)

async function runCase(direction) {
  const shellId = `split-close-${process.pid}-${direction}`
  const window = new BrowserWindow({ show: false, width: 1400, height: 950, frame: false,
    webPreferences: { contentviewTag: true, nodeIntegration: true, contextIsolation: false },
    browserTabSessionWindow: { version: 3, groups: [], activeTabId: 'pane-0',
      tabs: Array.from({ length: 8 }, (_, i) => ({ id: `pane-${i}`,
        url: `data:text/html,<body style="background:hsl(${i * 40} 60%25 65%25)">Pane ${i}<input value="${i}"></body>` })) },
    browserTabSessionOptions: { maxTabs: 8 } })
  const entry = { direction, closes: [], batches: [], geometryReceipts: [], intents: [] }
  result.cases.push(entry)
  let state
  let acceptedRevision = null
  let callbackError
  let checking = true
  const controller = new NativeBrowserShellViewportGeometryController({
    setBrowserTabViewports: viewports => {
      if (checking) entry.batches.push(viewports.map(v => ({ id: v.webContentsHandleId, visible: v.visible, bounds: v.bounds })))
      return window.setBrowserTabViewports([...viewports])
    },
  }, receipt => { acceptedRevision = receipt.nativeLayoutRevision })

  async function readState() {
    const native = await window.webContents.executeJavaScript(`(() => {
      const ns = window.webContents;
      const s = ns.getCurrentWindowSnapshot();
      return { snapshot: {activeTabId: s.activeTabId, revision: s.revision, layoutRevision: s.layoutRevision},
        layout: ns.getTabLayout() };
    })()`)
    const allLeaves = native.layout.slots.flatMap(slot => leaves(slot.root))
    const activeSlot = native.layout.slots.find(slot => leaves(slot.root).some(leaf => leaf.tabId === native.snapshot.activeTabId))
    const single = activeSlot && leaves(activeSlot.root).length === 1
    const template = fixture.splitPaneToolbars[0]
    return { ...fixture, shellId, revision: (state?.revision ?? 0) + 1,
      nativeRevision: native.snapshot.revision, nativeLayoutRevision: native.snapshot.layoutRevision,
      dark: false, tabGroups: [], tabSections: [], sidebarCollapsed: false,
      chatPanel: { mode: 'closed', surfaceId: null, browserViewId: null, conversationId: null },
      activeTabId: native.snapshot.activeTabId, splitLayout: native.layout,
      tabs: window.getBrowserTabs().map(tab => ({ ...fixture.tabs[0], tabId: tab.webContentsHandleId,
        title: `Pane ${tab.webContentsHandleId}`, url: tab.url, loading: false, pinned: false,
        active: tab.webContentsHandleId === native.snapshot.activeTabId, favicons: [] })),
      singlePaneLayout: { ...fixture.singlePaneLayout, layoutRevision: (state?.revision ?? 0) + 1,
        enabled: !!single, targetWebContentsId: single ? native.snapshot.activeTabId : null,
        extensionActions: [], extensionToolbarVisible: false },
      splitPaneToolbars: allLeaves.map(leaf => ({ ...template, tabId: leaf.tabId, cellId: leaf.id,
        presentationRevision: (state?.revision ?? 0) + 1,
        extensionActions: [], extensionToolbarVisible: false,
        addressBarPresentation: { ...template.addressBarPresentation, tabId: leaf.tabId, url: 'about:blank' },
        trailingExtensionActionCount: 0, trailingTerminalActionVisible: false,
        trailingDiffActionVisible: false, trailingChatActionOccupied: false,
        trailingCloseSplitVisible: true, closeSplitVisible: true, closeSplitEnabled: true })) }
  }
  function inspect(ids, phase) {
    const observations = ids.map(id => {
      const topology = webContents._getContentViewHandleDevToolsTopologyForTest(id)
      return { id, owner: topology.viewportOwner, visible: topology.viewportVisible,
        bounds: topology.guestNativeBoundsInWindow }
    })
    assert.ok(observations.every(view => view.owner === 'browser-window' && view.visible
      && view.bounds?.width > 0 && view.bounds?.height > 0), `${phase}: ${JSON.stringify(observations)}`)
    return observations
  }
  try {
    await window.loadURL('data:text/html,<body>Isolated Radius split close handoff</body>')
    await waitFor(() => window.getBrowserTabs().length === 8
      && window.getBrowserTabs().every(tab => tab.webContents && !tab.loading), 'eight native pages')
    const original = window.getBrowserTabs()
    const ids = original.map(tab => tab.webContentsHandleId)
    await window.webContents.executeJavaScript(`(() => {
      const ns = window.webContents; ns.getAll({adopt: true});
      const ids = ${JSON.stringify(ids)};
      const directions = ${JSON.stringify(direction === 'right' ? ['right', 'down'] : ['down', 'right'])};
      for (const [a,b,d] of [[0,4,0],[0,2,1],[4,6,1],[0,1,0],[2,3,0],[4,5,0],[6,7,0]])
        ns.splitTabs(ids[a], ids[b], {direction: directions[d]});
    })()`)
    state = await readState()
    assert.equal(state.splitLayout.slots.length, 1)
    assert.equal(leaves(state.splitLayout.slots[0].root).length, 8)
    assert.equal(addon.showNativeBrowserShell(shellId, window.getNativeWindowHandle(), JSON.stringify(state),
      raw => { entry.intents.push(JSON.parse(raw)) }, raw => {
        try {
          const geometry = JSON.parse(raw)
          entry.geometryReceipts.push({ revision: geometry.nativeLayoutRevision, sequence: geometry.sequence })
          controller.receive(geometry, state)
        } catch (error) { callbackError = error }
      }), true)
    await waitFor(() => callbackError || acceptedRevision === state.nativeLayoutRevision, 'initial AppKit viewports')
    if (callbackError) throw callbackError
    inspect(ids, 'initial')
    let step = 0
    while (window.getBrowserTabs().length > 1) {
      const tabs = window.getBrowserTabs()
      const active = tabs.find(tab => tab.webContentsHandleId === state.activeTabId)
      const target = step % 3 === 0 ? tabs[0] : step % 3 === 1 ? tabs[Math.floor(tabs.length / 2)] : active
      const survivor = tabs.find(tab => tab.webContentsHandleId !== target.webContentsHandleId
        && tab.webContentsHandleId === state.activeTabId) ?? tabs.find(tab => tab !== target)
      const closed = window.closeBrowserTabFastIfNoBeforeUnload(target.webContentsHandleId, {
        activateTabId: survivor.webContentsHandleId,
        causeJson: JSON.stringify({ source: 'radius', label: 'test.split-close-handoff' }) })
      assert.equal(closed.closed, true)
      state = await readState()
      const remaining = window.getBrowserTabs().map(tab => tab.webContentsHandleId)
      const receiptCount = entry.geometryReceipts.length
      assert.equal(addon.updateNativeBrowserShell(shellId, JSON.stringify(state)), true)
      // Since 6e85cdf144 the bridge hands geometry produced by an update back
      // before it returns (so Electron joins AppKit's CA transaction); other
      // geometry still arrives through the asynchronous callback. Either way it
      // goes through the real callback, at most once per update.
      const synchronousGeometry = entry.geometryReceipts.length > receiptCount
      assert.ok(entry.geometryReceipts.length <= receiptCount + 1, 'one geometry receipt per update')
      // Negative control recreates the old release-all policy, without editing
      // the user's source. It must fail at the native attachment assertion.
      if (process.env.RADIUS_SPLIT_CLOSE_NEGATIVE_CONTROL === '1') controller.release()
      const pendingResult = controller.reconcile(state)
      const close = { closedId: target.webContentsHandleId, revision: state.nativeLayoutRevision,
        synchronousGeometry, pendingResult, pending: inspect(remaining, 'awaiting AppKit geometry'), presented: [] }
      entry.closes.push(close)
      // Geometry already received in the update is reapplied, never released.
      assert.ok(synchronousGeometry ? ['applied', 'pending'].includes(pendingResult) : pendingResult === 'pending',
        JSON.stringify(close))
      await waitFor(() => callbackError || acceptedRevision === state.nativeLayoutRevision, 'replacement AppKit geometry')
      if (callbackError) throw callbackError
      close.presented = inspect(remaining, 'new AppKit geometry')
      for (const tab of window.getBrowserTabs()) {
        assert.equal(tab.webContents, original.find(item => item.webContentsHandleId === tab.webContentsHandleId).webContents)
      }
      step++
    }
    assert.equal(window.isVisible(), false)
    assert.ok(entry.batches.every(batch => batch.length > 0 && batch.every(view => view.visible)))
  } finally {
    checking = false
    addon.hideNativeBrowserShell(shellId)
    controller.release()
    window.destroy()
  }
}
const timeout = setTimeout(() => { result.error = 'test timeout'; finish(1) }, 45_000)
function finish(code) {
  clearTimeout(timeout)
  writeFileSync(join(runDir, 'result.json'), JSON.stringify(result, null, 2))
  app.exit(code)
}
app.whenReady().then(async () => {
  app.dock?.hide()
  for (const direction of ['right', 'down']) await runCase(direction)
  result.passed = true
  finish(0)
}).catch(error => { result.error = error.stack; process.stderr.write(String(error.stack)); finish(1) })
