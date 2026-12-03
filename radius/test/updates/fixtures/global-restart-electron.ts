import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { app, BrowserWindow, screen } from 'electron'
import { configureRestartModal, globalRestart, prepareGlobalRestart } from '../../../src/main/lib/updates/restart-modal'
import { configureProfileSpacePresentation, attachProfileSpacePresentation, createProfileSpaceSurface,
  installProfileSurfaceCloseHandler, isProfileSpacePresentationHost, forgetProfileSpacePresentation,
  cancelProfileSurfaceClosePasses } from '../../../src/main/features/profiles/window-manager/profile-space-presentation'
import { beginWindowCloseTransaction } from '../../../src/main/windows/window-close-transaction'
import { UpdateRestartWindowClose } from '../../../src/main/windows/update-restart-window-close'
import { observeWindowQuitCancellation } from '../../../src/main/windows/app-quit-lifecycle'
import { appQuitPresentation } from '../../../src/main/windows/app-quit-presentation'

const dir = process.env.RADIUS_RESTART_TEST_DIR!
const root = process.env.RADIUS_APP_ROOT!
app.setPath('userData', join(dir, 'profile'))
process.env.RADIUS_HOME = join(dir, 'radius-home')
app.getAppPath = () => root // load the actual rebuilt addon, not a test double
const report = { passed: false, nativePrompts: 0, saves: 0, cancelledIntact: false, lateReplySafe: false, requestIdentitySafe: false, changedDocumentSafe: false, committedIntact: false,
  separateHost: false, productionCloseOrder: false, modalCleanedUp: false, installerCalls: 0, error: '' }
const promptHistory: Array<{ window: BrowserWindow; tabId: number; requestId: string }> = []
const timeout = setTimeout(() => finish(new Error('Global restart runtime test timed out')), 60000)
const status = setInterval(() => console.log('Restart state', JSON.stringify(globalRestart.snapshot())), 5000)
function finish(error?: unknown) {
  clearTimeout(timeout)
  clearInterval(status)
  report.error = error ? String(error instanceof Error ? error.stack : error) : ''
  report.passed = !error
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(error ? 1 : 0)
}
async function until(check: () => boolean, message: string, ms = 10000) {
  const deadline = Date.now() + ms
  while (!check()) { assert(Date.now() < deadline, message); await delay(20) }
}
const click = (action: 'accept' | 'cancel') => globalRestart.action(action, globalRestart.snapshot()!.revision)

app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display, 'An exact leased virtual display is required')
  const bounds = { x: display.bounds.x + 60, y: display.bounds.y + 60, width: 1000, height: 740 }
  process.env.BROWSER_SHELL_INITIAL_WINDOW_BOUNDS = `${bounds.x},${bounds.y},${bounds.width},${bounds.height}`
  process.env.BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION = '1'
  // Import after isolating both userData and RADIUS_HOME: host creation reads
  // real settings and must never migrate the developer's Radius configuration.
  const { createPresentationWindow } = await import('../../../src/main/windows/create-presentation-window')
  const host = createPresentationWindow(bounds)
  const windows: BrowserWindow[] = []
  const allWindows = () => [host, ...windows]
  const closedOrder: number[] = []
  let updateClosing = false
  let cancelTransaction = () => {}
  const closer = new UpdateRestartWindowClose(() => BrowserWindow.getAllWindows())
  const cancelClose = () => {
    if (!updateClosing) return
    updateClosing = false
    cancelTransaction()
    cancelProfileSurfaceClosePasses()
    appQuitPresentation.cancel()
    closer.cancelled()
  }
  const wireClose = (w: BrowserWindow) => {
    installProfileSurfaceCloseHandler(w, () => true, () => updateClosing, finish)
    observeWindowQuitCancellation(w, cancelClose)
    w.once('closed', () => { closedOrder.push(w.id); forgetProfileSpacePresentation(w.id) })
  }
  const closeForUpdate = () => {
    // Same participant filter as beginAppWindowCloseTransaction(): the neutral
    // host is closed by the surface coordinator, never enrolled as a vote.
    cancelTransaction = beginWindowCloseTransaction(BrowserWindow.getAllWindows()
      .filter(w => !w.isDestroyed() && !isProfileSpacePresentationHost(w)))
    updateClosing = true
    appQuitPresentation.begin(BrowserWindow.getAllWindows())
    return closer.closeAll()
  }
  configureProfileSpacePresentation({ present: () => true, focus: () => {} }, {
    cancelSwitches: () => {}, ready: async () => {}, hide: w => w.hide(), show: w => w.showInactive(),
    selected: () => {}, rehost: () => {}, reportError: finish,
  })
  wireClose(host)
  app.on('window-all-closed', () => {
    assert.equal(report.installerCalls, 0, 'The installer cannot run before window-all-closed')
    assert(closer.allClosed(), 'The updater close flow must own window-all-closed')
  })
  app.on('before-quit', () => assert.fail('Closing update windows must not call app.quit()'))
  const createdListenersBeforeModal = app.listenerCount('browser-window-created')
  async function makeWindow(name: string, drafts: boolean) {
    console.log('Creating Space', name)
    const url = `data:text/html;charset=utf-8,${encodeURIComponent(`<title>${name} draft</title><input id=draft value="keep this draft"><h1>${name}</h1>`)}`
    const w = new BrowserWindow({ show: false, title: name, width: 1000, height: 740,
      x: display!.bounds.x + 60, y: display!.bounds.y + 60,
      webPreferences: { nodeIntegration: true, contextIsolation: false, contentviewTag: true, partition: `${name}-shell` },
      browserTabSessionOptions: { partition: `${name}-guest`, maxTabs: 2 },
      browserTabSessionWindow: { version: 3, groups: [], activeTabId: name,
        tabs: [{ id: name, url }, { id: `${name}-2`, url }] },
    } as unknown as Electron.BrowserWindowConstructorOptions)
    windows.push(w)
    if (windows.length === 1) createProfileSpaceSurface(host, w)
    else attachProfileSpacePresentation(windows[0], w)
    wireClose(w)
    await w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<body style="background:#edf0f4;font:22px system-ui;padding:40px"><title>${name}</title><h1>Radius · ${name}</h1><p>All Spaces remain open while restart is prepared.</p></body>`)}`)
    await until(() => w.getBrowserTabs().length === 2 && w.getBrowserTabs().every(tab => tab.webContents && !tab.webContents.isLoading()), 'Restored tabs must load')
    for (const tab of w.getBrowserTabs()) {
      assert(tab.webContents, 'Fixture tabs must be materialized')
      console.log('Loading draft', name, tab.id, tab.webContents.getURL())
      w.setBrowserTabFrozen(tab.id, false)
      await tab.webContents.loadURL(url)
      await tab.webContents.executeJavaScript(`window.onbeforeunload = ${drafts ? '() => false' : 'null'}; void 0`)
    }
    const activeTab = w.getBrowserTabs()[0]
    if (process.env.RADIUS_RESTART_PREVIEW_SHELL_ONLY !== '1') {
      assert(w.setBrowserTabViewports([{ webContentsHandleId: activeTab.id,
        bounds: { x: 40, y: 210, width: 920, height: 440 }, visible: true, cornerRadii: [8, 8, 8, 8] }]))
    }
    console.log('Space ready', name)
    w.on('browser-window-close-preflight-prompt' as 'close', ((_event: unknown, id: number, requestId: string) => {
      assert.equal(typeof requestId, 'string')
      assert(requestId.length > 0)
      promptHistory.push({ window: w, tabId: id, requestId })
      report.nativePrompts++; console.log('Native prompt', name, id)
    }) as never)
    return w
  }
  await makeWindow('Personal', false)
  const work = await makeWindow('Work', true)
  await makeWindow('Research', true)
  assert(isProfileSpacePresentationHost(host))
  assert.equal(host.getBrowserTabs().length, 0, 'The presentation host must not own a Space session')
  assert.equal(BrowserWindow.getAllWindows().length, 4)
  report.separateHost = true
  configureRestartModal({ labelForWindow: w => w.getTitle() })
  host.showInactive()
  const persist = async (signal: AbortSignal) => { signal.throwIfAborted(); report.saves++ }

  const cancelled = prepareGlobalRestart(persist, 'test.2')
  assert.equal(globalRestart.snapshot()?.phase, 'confirm')
  assert.deepEqual(allWindows().filter(w => w.isVisible()), [host], 'The modal must not surface hidden backing windows')
  if (process.env.RADIUS_RESTART_INTERACTIVE === '1') {
    clearTimeout(timeout)
    console.log('RESTART_PREVIEW_READY', process.pid)
    await cancelled
    console.log('RESTART_PREVIEW_RESULT', JSON.stringify(globalRestart.snapshot()))
    await until(() => !globalRestart.active, 'Dismiss result', 180000)
    finish()
    return
  }
  click('accept')
  await until(() => globalRestart.snapshot()?.phase === 'attention', 'Hidden Space must report unsaved work to the global modal')
  assert(host.isVisible(), 'Do not hide the physical window during preflight')
  assert.deepEqual(allWindows().filter(w => w.isVisible()), [host])
  assert(windows.every(w => !w.isDestroyed() && w.getBrowserTabs().length === 2))
  const retiredPrompt = promptHistory[0]
  click('cancel')
  assert.equal(await cancelled, false)
  assert.equal(report.saves, 0)
  await delay(100)
  for (const w of windows) for (const tab of w.getBrowserTabs()) {
    assert(tab.webContents)
    assert.equal(await tab.webContents.executeJavaScript('document.querySelector("#draft").value'), 'keep this draft')
  }
  report.cancelledIntact = true
  click('accept') // Done
  assert.equal(globalRestart.active, false)
  assert.equal(app.listenerCount('browser-window-created'), createdListenersBeforeModal)

  // Cancellation while a renderer is busy: the late native reply must not
  // remove a tab or resurrect the cancelled restart.
  const delayedTab = work.getBrowserTabs()[0].webContents
  assert(delayedTab)
  await delayedTab.executeJavaScript('window.onbeforeunload = () => { const end = Date.now() + 500; while(Date.now() < end) {} return false }; void 0')
  const delayed = prepareGlobalRestart(persist, 'test.2')
  click('accept')
  await delay(40)
  click('cancel')
  assert.equal(await delayed, false)
  await delay(700)
  assert(windows.every(w => !w.isDestroyed() && w.getBrowserTabs().length === 2))
  report.lateReplySafe = true
  click('accept')
  await delayedTab.executeJavaScript('window.onbeforeunload = () => false; void 0')

  // Invalidation after all votes must also veto the FIRST physical close.
  const currentPromptsStart = promptHistory.length
  const invalidated = prepareGlobalRestart(persist, 'test.2')
  click('accept')
  await until(() => globalRestart.snapshot()?.phase === 'attention', 'Ask before invalidation test')
  await until(() => globalRestart.snapshot()?.blockers.length === 2, 'Both draft Spaces must have outstanding prompts')
  assert(promptHistory.slice(currentPromptsStart).some(p => p.window === retiredPrompt.window
    && p.tabId === retiredPrompt.tabId && p.requestId !== retiredPrompt.requestId), 'The same tab must receive a fresh prompt identity')
  // Replay a delayed main-process answer while that same tab has a new prompt.
  // Neither an old approval nor an old rejection may consume the new callback.
  const promptCount = report.nativePrompts
  const target = retiredPrompt.window as BrowserWindow & {
    replyBrowserWindowClosePrompt(tabId: number, requestId: string, accepted: boolean): void
  }
  target.replyBrowserWindowClosePrompt(retiredPrompt.tabId, retiredPrompt.requestId, true)
  target.replyBrowserWindowClosePrompt(retiredPrompt.tabId, retiredPrompt.requestId, false)
  await delay(100)
  assert.equal(report.nativePrompts, promptCount)
  assert.equal(globalRestart.snapshot()?.phase, 'attention')
  assert.equal(report.saves, 0)
  report.requestIdentitySafe = true
  click('accept')
  assert.equal(await invalidated, true)
  await delayedTab.executeJavaScript('window.onbeforeunload = null; void 0')
  await delayedTab.loadURL('data:text/html,<title>Work draft changed</title><input id=draft value="keep this draft">')
  assert.equal(await closeForUpdate(), false, 'The production close transaction must reject a changed cohort')
  await until(() => globalRestart.snapshot()?.phase === 'failed', 'A changed cohort must veto commit')
  await until(() => host.isVisible(), 'Cancellation must restore the physical host')
  assert.equal(closedOrder.length, 0)
  assert(windows.every(w => !w.isDestroyed() && w.getBrowserTabs().length === 2))
  report.changedDocumentSafe = true
  click('accept')

  const accepted = prepareGlobalRestart(persist, 'test.2')
  click('accept')
  await until(() => globalRestart.snapshot()?.phase === 'attention', 'Second restart must ask again')
  click('accept') // explicit global discard, including subsequent tab prompts
  assert.equal(await accepted, true)
  assert.equal(report.saves, 2)
  assert(windows.every(w => !w.isDestroyed() && w.getBrowserTabs().length === 2), 'Preflight must never perform teardown')
  const promptsBeforeCommit = report.nativePrompts
  // Exercise the updater's real handoff, not app.quit(): enroll every backing
  // window, issue all votes, let the neutral host close last, then install.
  const hostId = host.id
  assert.equal(await closeForUpdate(), true)
  assert(allWindows().every(w => w.isDestroyed()), 'The installer must see no surviving windows')
  assert.equal(closedOrder.length, 4)
  assert.equal(closedOrder.at(-1), hostId, 'The presentation host must close after every Space runtime')
  report.productionCloseOrder = true
  await until(() => !globalRestart.active, 'Closing the modal host must retire its native dialog callback')
  assert.equal(app.listenerCount('browser-window-created'), createdListenersBeforeModal)
  assert.equal(host.listenerCount('browser-window-close-preflight-prompt'), 0)
  assert(windows.every(w => w.listenerCount('browser-window-close-preflight-prompt') === 1), 'Only the fixture prompt recorder may remain; modal listeners must be released')
  report.modalCleanedUp = true
  report.installerCalls++ // Stand-in for the updater: no real install in a test.
  cancelTransaction()
  assert.equal(report.nativePrompts, promptsBeforeCommit)
  report.committedIntact = true
  finish()
}).catch(finish)
