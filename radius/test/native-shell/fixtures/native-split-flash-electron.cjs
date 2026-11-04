/* global require, process, __dirname, setTimeout, Response */
/* eslint-disable @typescript-eslint/no-require-imports -- Electron fixture. */
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { readFileSync, writeFileSync, existsSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { app, BrowserWindow, webContents, screen, nativeImage, protocol } = require('electron')
const radius = resolve(__dirname, '../../..')
const dir = process.env.RADIUS_SPLIT_FLASH_RUN_DIR
const addon = require(join(radius, 'native/macos-native-browser-shell/build/Release/native_browser_shell_bridge.node'))
const fixture = JSON.parse(readFileSync(join(radius,
  'native/macos-native-browser-shell/src/swift/Tests/RadiusNativeTabsTests/Fixtures/native-shell-protocol-state.generated.json')))
const { NativeBrowserShellViewportGeometryController } = require(join(dir, 'geometry.cjs'))
const installClock = require(join(dir, 'clock.node'))
const report = { cases: [], attempts: [], executable: process.execPath, versions: process.versions, globalInput: false }
app.setPath('userData', join(dir, 'profile'))
app.commandLine.appendSwitch('use-mock-keychain')
app.on('window-all-closed', () => {})
const pause = ms => new Promise(done => setTimeout(done, ms))
// ScreenCaptureKit timestamps use mach_absolute_time. Node's monotonic clock
// can include sleep time, which otherwise excludes every captured frame on a
// Mac that has slept since boot.
const now = () => installClock.clock().absoluteMs / 1000
async function until(check, label) {
  for (let i = 0; i < 500; i++) { if (await check()) return; await pause(10) }
  throw Error(`Timed out: ${label}`)
}
const leaves = node => node.kind === 'leaf' ? [node] : node.children.flatMap(leaves)
const page = color => 'data:text/html,' + encodeURIComponent(`<body style="margin:0;background:${color};height:100vh"><input value="unsaved text">`)

async function runCase(direction, mode, dark, attempt) {
  const display = screen.getAllDisplays().find(item => item.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display, 'exact virtual display')
  const window = new BrowserWindow({ show: false, frame: false, x: display.bounds.x + 30, y: display.bounds.y + 30,
    width: 1000, height: 720, transparent: true, vibrancy: 'under-window', backgroundColor: '#e100e1',
    webPreferences: { contentviewTag: true, nodeIntegration: true, contextIsolation: false, backgroundThrottling: false },
    browserTabSessionWindow: { version: 3, groups: [], activeTabId: 'anchor', tabs: [
      { id: 'anchor', url: page('#c93651') }, ...(mode === 'restored' ? [{ id: 'partner', url: page('#247c87') }] : []),
    ] }, browserTabSessionOptions: { maxTabs: 2 } })
  const name = `${direction}-${mode}-${dark ? 'dark' : 'light'}-${attempt}`
  const shellId = `split-flash-${process.pid}-${name}`
  const entry = { direction, mode, dark, name, batches: [], geometry: [], topology: [], errors: [] }
  report.attempts.push(entry)
  let state, geometry, receipt, recorder
  const controller = new NativeBrowserShellViewportGeometryController({ setBrowserTabViewports: viewports => {
    const accepted = window.setBrowserTabViewports([...viewports])
    entry.batches.push({ time: now(), accepted, viewports }); return accepted
  } }, value => { receipt = value })
  async function readState() {
    const native = await window.webContents.executeJavaScript(`(() => {
      const ns=window.webContents, s=ns.getCurrentWindowSnapshot();
      return {active:s.activeTabId,revision:s.revision,layoutRevision:s.layoutRevision,layout:ns.getTabLayout()};
    })()`)
    const all = native.layout.slots.flatMap(slot => leaves(slot.root))
    const activeSlot = native.layout.slots.find(slot => leaves(slot.root).some(leaf => leaf.tabId === native.active))
    const single = leaves(activeSlot.root).length === 1
    const toolbar = fixture.splitPaneToolbars[0]
    return { ...fixture, shellId, revision: (state?.revision || 0) + 1, nativeRevision: native.revision,
      nativeLayoutRevision: native.layoutRevision, activeTabId: native.active, splitLayout: native.layout,
      dark, tabGroups: [], tabSections: [], sidebarCollapsed: false,
      chatPanel: { mode: 'closed', surfaceId: null, browserViewId: null, conversationId: null },
      tabs: window.getBrowserTabs().map(tab => ({ ...fixture.tabs[0], tabId: tab.webContentsHandleId,
        title: 'Split test', url: tab.url, loading: false, pinned: false, active: tab.webContentsHandleId === native.active, favicons: [] })),
      singlePaneLayout: { ...fixture.singlePaneLayout, enabled: single, targetWebContentsId: single ? native.active : null,
        layoutRevision: (state?.revision || 0) + 1, extensionActions: [], extensionToolbarVisible: false },
      splitPaneToolbars: all.map(leaf => ({ ...toolbar, tabId: leaf.tabId, cellId: leaf.id,
        presentationRevision: (state?.revision || 0) + 1, extensionActions: [], extensionToolbarVisible: false,
        addressBarPresentation: { ...toolbar.addressBarPresentation, tabId: leaf.tabId, url: 'about:blank' },
        trailingExtensionActionCount: 0, trailingTerminalActionVisible: false,
        trailingDiffActionVisible: false, trailingChatActionOccupied: false,
        trailingCloseSplitVisible: true, closeSplitVisible: true, closeSplitEnabled: true })) }
  }
  function inspect(label, ids) {
    entry.topology.push({ label, time: now(), views: ids.map(id => ({ id,
      topology: webContents._getContentViewHandleDevToolsTopologyForTest(id) })) })
  }
  try {
    await window.loadURL('radius://split-flash-test/')
    await until(() => window.getBrowserTabs().length === (mode === 'restored' ? 2 : 1)
      && window.getBrowserTabs().every(tab => !tab.loading), 'loaded tabs')
    const ids = window.getBrowserTabs().map(tab => tab.webContentsHandleId)
    const anchorContents = window.getBrowserTabs()[0].webContents
    // Keep the isolated, non-activating fixture at foreground paint cadence.
    // This does not pre-paint the hidden incoming tab or change product policy.
    for (const tab of window.getBrowserTabs()) tab.webContents?.setBackgroundThrottling(false)
    const runtime = readFileSync(join(dir, 'split-runtime.js'), 'utf8')
    await window.webContents.executeJavaScript(`(() => {
      ${runtime}
      const ns=window.webContents, manager={list:()=>ns.getAll({adopt:true})};
      manager.list();
      const initial=ns.getCurrentWindowSnapshot(), model=new splitHelpers.TabWorkspaceModel();
      model.bindNativeCapabilities({readNativeSnapshot:()=>ns.getCurrentWindowSnapshot(),
        applyTransaction:transaction=>ns.applyTabTransaction(transaction),
        splitTabs:(anchor,target,options)=>ns.splitTabs(anchor,target,options),
        splitWithNewTab:(anchor,url,options)=>{
          const result=ns.applyTabTransaction({expectedRevision:options.expectedRevision,
            operations:[{type:'createTab',ref:'tab',options:{url,active:true,placement:{after:anchor}}},
              {type:'splitTabs',anchorTab:anchor,targetTab:{ref:'tab'},options:{direction:options.direction}}]});
          return {tabId:result.createdTabs.tab.id,snapshot:result.snapshot,
            acceptedRevision:result.acceptedRevision,acceptedLayoutRevision:result.acceptedLayoutRevision};
        }});
      model.restoreCommittedSnapshot(initial,{groups:[],splits:initial.layout});
      const split=new splitHelpers.RendererTabSplitService();
      split.bind({}, {workspaceModel:model,tabManager:manager,
        resolveBlankTabUrl:()=>${JSON.stringify(page('#247c87'))},
        onCommitted:commit=>{window.splitCommit={kind:commit.kind,tabId:commit.tabId}},
        readNativeSnapshot:()=>ns.getCurrentWindowSnapshot(), getTargetCellIdAtClientPoint:()=>null});
      window.performTestSplit=async()=>{
        ${mode === 'restored'
          ? `await split.splitTabWithTab(${ids[1]},${JSON.stringify(direction)},{anchorTabId:${ids[0]}})`
          : `await split.splitTabWithNewTab(${JSON.stringify(direction)},{anchorTabId:${ids[0]}})`};
        return window.splitCommit;
      };
    })()`)
    state = await readState()
    assert(addon.showNativeBrowserShell(shellId, window.getNativeWindowHandle(), JSON.stringify(state), () => {}, raw => {
      geometry = JSON.parse(raw); entry.geometry.push({ time: now(), geometry }); controller.receive(geometry, state)
    }))
    await until(() => receipt?.nativeLayoutRevision === state.nativeLayoutRevision, 'initial viewport')
    installClock(window.getNativeWindowHandle())
    window.showInactive()
    if (process.env.RADIUS_SPLIT_FLASH_ACTIVATE === '1') {
      app.focus({ steal: true })
      window.focus()
      await until(() => window.isFocused(), 'explicitly authorized test-window focus')
      entry.focusedCapture = true
    }
    await pause(400)
    const captureDir = join(dir, name)
    recorder = spawn(join(dir, 'capture'), [String(process.pid), String(display.id), captureDir], { stdio: ['pipe', 'pipe', 'pipe'] })
    let captureLog = ''
    recorder.stderr.on('data', chunk => { captureLog += chunk })
    const completed = new Promise(done => recorder.once('exit', done))
    await until(() => existsSync(join(captureDir, 'ready')) || recorder.exitCode !== null, 'capture readiness')
    assert.equal(recorder.exitCode, null, captureLog)
    await until(() => existsSync(join(captureDir, 'progress'))
      && Number(readFileSync(join(captureDir, 'progress'), 'utf8')) >= 30, '30 delivered pre-roll frames')
    await pause(150)
    entry.start = now(); inspect('before', ids)
    entry.commit = await window.webContents.executeJavaScript('window.performTestSplit()')
    assert(entry.commit, 'production split service must publish its committed native snapshot')
    ids.splice(0, ids.length, ...window.getBrowserTabs().map(tab => tab.webContentsHandleId))
    for (const tab of window.getBrowserTabs()) tab.webContents?.setBackgroundThrottling(false)
    inspect('native-commit', ids)
    state = await readState()
    assert.equal(leaves(state.splitLayout.slots.find(slot => slot.id === state.splitLayout.activeSlotId).root).length, 2)
    addon.updateNativeBrowserShell(shellId, JSON.stringify(state))
    entry.pending = controller.reconcile(state)
    inspect('pending-geometry', ids)
    const retained = webContents._getContentViewHandleDevToolsTopologyForTest(ids[0])
    assert.equal(retained.viewportOwner, 'browser-window', 'anchor must never detach during split')
    assert.equal(retained.viewportVisible, true)
    await until(() => receipt?.nativeLayoutRevision === state.nativeLayoutRevision, 'split viewport')
    inspect('presented', ids); entry.presented = now()
    assert.equal(window.getBrowserTabs()[0].webContents, anchorContents)
    assert.equal(await anchorContents.executeJavaScript('document.querySelector("input").value'), 'unsaved text')
    entry.finalGeometry = geometry
    for (let sample = 0; sample < 40; sample++) {
      if (process.env.RADIUS_SPLIT_FLASH_DEBUG) inspect('paint-wait', ids)
      await pause(10)
    }
    entry.end = now()
    // Calibration must expose the underlay to the same sampler after the real
    // scenario; absence of detector hits is not accepted as a passing capture.
    controller.release()
    // The native pane backing deliberately survives viewport removal. Remove
    // it too for the negative control to expose the magenta host.
    addon.hideNativeBrowserShell(shellId)
    entry.calibrationStart = now()
    await pause(250)
    recorder.stdin.end('\n')
    assert.equal(await completed, 0, captureLog)
    const frames = JSON.parse(readFileSync(join(captureDir, 'frames.json')))
    const viewports = entry.finalGeometry.splitViewports.map(viewport => viewport.viewportRect)
    entry.frames = frames.map(frame => {
      const image = nativeImage.createFromPath(join(captureDir, frame.image))
      const bitmap = image.toBitmap(), { width, height } = image.getSize()
      const scaleX = width / window.getBounds().width, scaleY = height / window.getBounds().height
      let underlay = 0, anchor = 0, partner = 0, samples = 0
      for (const rect of viewports) for (let y = Math.ceil(rect.y + 20); y < rect.y + rect.height - 20; y += 5)
        for (let x = Math.ceil(rect.x + 20); x < rect.x + rect.width - 20; x += 5) {
          const pixelX = Math.floor(x * scaleX), pixelY = Math.floor(y * scaleY)
          if (pixelX < 0 || pixelY < 0 || pixelX >= width || pixelY >= height) continue
          const i = (pixelY * width + pixelX) * 4; samples++
          if (bitmap[i+2] > 150 && bitmap[i+1] < 100 && bitmap[i] < 120) anchor++
          if (bitmap[i+2] < 70 && bitmap[i+1] > 100 && bitmap[i] > 110 && bitmap[i] < 170) partner++
          if (bitmap[i] > 150 && bitmap[i+1] < 90 && bitmap[i+2] > 150) underlay++
        }
      return { ...frame, underlay, anchor, partner, samples }
    })
    const during = entry.frames.filter(frame => frame.time >= entry.start && frame.time <= entry.end)
    // A backing that obscures the guest must not pass as a painted page.
    entry.guestsPainted = during.some(frame => frame.time > entry.end - 0.15
      && frame.anchor > 100 && frame.partner > 100)
    if (!entry.guestsPainted) entry.errors.push('both guest documents must be painted in settled split')
    entry.flashFrames = during.filter(frame => frame.underlay > 0)
    entry.calibrated = entry.frames.some(frame => frame.time > entry.calibrationStart && frame.underlay > 100)
    const times = [entry.start, ...during.map(frame => frame.time), entry.end]
    entry.maxGapMs = Math.max(...times.slice(1).map((time, i) => (time - times[i]) * 1000))
    if (!entry.calibrated) entry.errors.push('underlay detector did not calibrate')
    if (during.length < 8 || entry.maxGapMs > 45) entry.errors.push(`insufficient frame coverage: ${during.length}, max gap ${entry.maxGapMs}ms`)
    if (entry.flashFrames.length) entry.errors.push(`${entry.flashFrames.length} see-through frames`)
  } finally {
    if (recorder?.exitCode === null) recorder.kill('SIGTERM')
    addon.hideNativeBrowserShell(shellId); controller.release(); window.destroy()
  }
  writeFileSync(join(dir, 'progress-result.json'), JSON.stringify(report, null, 2))
  return entry
}
app.whenReady().then(async () => {
  app.dock?.hide()
  protocol.handle('radius', () => new Response('<body style="background:#e100e1">UNDERLAY</body>',
    { headers: { 'Content-Type': 'text/html' } }))
  for (const mode of ['restored', 'new']) for (const direction of ['right', 'down'])
    for (const dark of [false, true]) {
      if (process.env.RADIUS_SPLIT_FLASH_CASE && process.env.RADIUS_SPLIT_FLASH_CASE !== `${direction}-${mode}-${dark ? 'dark' : 'light'}`) continue
      // A missed capture interval is an invalid measurement, not evidence of a
      // visual pass. Preserve it and reacquire at most three times. Never retry
      // away a seen flash or failed calibration/attachment assertion.
      for (let attempt = 1; attempt <= 3; attempt++) {
        const entry = await runCase(direction, mode, dark, attempt)
        const captureOnlyFailure = entry.errors.length > 0
          && entry.errors.every(error => error.startsWith('insufficient frame coverage:'))
        if (!captureOnlyFailure || attempt === 3) { report.cases.push(entry); break }
      }
    }
  report.passed = report.cases.every(entry => entry.errors.length === 0)
  assert(report.cases.length > 0, 'case filter must select a test')
}).catch(error => { report.error = error.stack; report.passed = false }).finally(() => {
  report.focusRestored = installClock.restoreFocus()
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  process.stderr.write(JSON.stringify({ passed: report.passed, error: report.error,
    cases: report.cases.map(({direction, errors, flashFrames, maxGapMs}) => ({direction, errors, flashFrames: flashFrames?.length, maxGapMs})) }))
  app.exit(report.passed ? 0 : 1)
})
