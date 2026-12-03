import { app, BrowserWindow, screen, webContents, session } from 'electron'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import process from 'node:process'
import console from 'node:console'
const dir = process.env.RADIUS_SPACES_TEST_DIR
const guard = createRequire(import.meta.url)(join(dir, 'activation-guard.node'))
app.setPath('userData', join(dir, 'profile'))
app.commandLine.appendSwitch('no-first-run')
const report = { electron: process.versions.electron, samples: [], errors: [] }
const progress = (stage, detail = {}) => {
  report.stage = stage
  writeFileSync(join(dir, 'progress.json'), JSON.stringify({ stage, samples: report.samples.length, ...detail }))
}
const bounded = (promise, label) => Promise.race([promise, delay(5000).then(() => { throw new Error(`Timed out: ${label}`) })])
app.whenReady().then(async () => {
  progress('ready')
  guard.install()
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display, 'Isolated display required')
  const make = async name => {
    progress(`create-${name}`)
    const w = new BrowserWindow({ show: false, x: display.bounds.x + 40, y: display.bounds.y + 40,
      width: 700, height: 500, webPreferences: { contentviewTag: true },
      browserTabSessionWindow: { version: 3, groups: [], activeTabId: `${name}-one`, tabs: [
        { id: `${name}-one`, url: `data:text/html,${encodeURIComponent(`<body style="background:#123;color:white"><h1>${name}</h1><input value="unsent ${name}">`)}` },
        { id: `${name}-two`, url: 'data:text/html,<h1>Background tab</h1>' },
      ] }, browserTabSessionOptions: { partition: `persist:activation-${name}`, maxTabs: 2 } })
    await w.loadURL(`data:text/html,<body style="background:teal"><h1>Shell ${name}</h1>`)
    progress(`loaded-${name}`)
    const tabs = w.getBrowserTabs()
    assert.equal(tabs.length, 2)
    assert(w.setBrowserTabViewports([{ webContentsHandleId: tabs[0].webContentsHandleId,
      bounds: { x: 140, y: 40, width: 530, height: 410 }, visible: true, cornerRadii: [8,8,8,8] }]))
    // Element-owned contentviews have a different native activation delegate
    // from browser-tab holders. Cover both, even when the shell is retained.
    await w.webContents.executeJavaScript(`(() => {
      const cv = document.createElement('contentview');
      cv.id = 'nested'; cv.style = 'display:inline-flex;width:100px;height:100px';
      cv.setAttribute('src', ${JSON.stringify(`data:text/html,${encodeURIComponent(`<h1>Nested ${name}</h1><input value="nested draft ${name}">`)}`)});
      document.body.append(cv);
    })()`)
    progress(`element-created-${name}`)
    const manager = process._linkedBinding('electron_browser_content_view_manager')
    let nested
    for (let i = 0; i < 200 && !nested; i++) {
      const id = await w.webContents.executeJavaScript('document.querySelector("#nested").getWebContentsId?.() || 0')
      if (id > 0) nested = webContents.fromId(manager.getGuestWebContentsIdForContentsId(id))
      if (!nested) await delay(10)
    }
    assert(nested, 'Nested contentview must be ready')
    progress(`nested-ready-${name}`)
    return { w, tabs, name, nested }
  }
  const host = await make('host'), a = await make('a'), b = await make('b')
  assert(a.w.setBrowserWindowPresentationHost(host.w))
  assert(b.w.setBrowserWindowPresentationHost(host.w))
  host.w.showInactive()
  const hostNumber = guard.windowNumber(host.w.getNativeWindowHandle())
  const activate = async (wc, label, selected) => {
    progress(`activate-${label}`)
    wc.debugger.attach('1.3')
    try { await wc.debugger.sendCommand('Page.bringToFront') } finally { wc.debugger.detach() }
    progress(`activated-${label}`)
    await delay(30)
    const visible = BrowserWindow.getAllWindows().filter(w => w.isVisible())
    report.samples.push({ label, visible: visible.map(w => w.id), selected: selected.w.id,
      presentation: selected.w.getBrowserViewportPresentation() })
    if (visible.length !== 1 || visible[0] !== host.w) {
      for (const w of visible) execFileSync('/usr/sbin/screencapture', ['-x', '-l',
        String(guard.windowNumber(w.getNativeWindowHandle())), join(dir, `unexpected-${w.id}.png`)])
    }
    assert.deepEqual(visible.map(w => w.id), [host.w.id], `${label}: only the presentation host may be visible`)
    assert.equal(host.w.getBrowserViewportPresentation().activeSourceWindowId, selected.w.id)
    assert.equal(guard.windowNumber(host.w.getNativeWindowHandle()), hostNumber)
    assert.notEqual(guard.foreground(), process.pid, 'The fixture must not steal app activation')
  }
  for (let i = 0; i < 24; i++) {
    const selected = [a,b,host,b,a,host][i % 6]
    assert(host.w.presentBrowserViewportSource(selected.w))
    await activate(selected.tabs[0].webContents, `active-guest-${i}`, selected)
    await activate(selected.w.webContents, `active-shell-${i}`, selected)
    await activate(selected.nested, `active-nested-${i}`, selected)
    const inactive = selected === a ? b : a
    const selectedTab = inactive.w.getBrowserTabs().find(t => t.active).id
    await activate(inactive.tabs[1].webContents, `inactive-guest-${i}`, selected)
    await activate(inactive.w.webContents, `inactive-shell-${i}`, selected)
    await activate(inactive.nested, `inactive-nested-${i}`, selected)
    assert.equal(inactive.w.getBrowserTabs().find(t => t.active).id, selectedTab)
    assert.equal(BrowserWindow.fromWebContents(inactive.w.webContents), inactive.w)
    progress(`check-guest-draft-${i}`, { url: selected.tabs[0].webContents.getURL(), loading: selected.tabs[0].webContents.isLoadingMainFrame() })
    assert.equal(await bounded(selected.tabs[0].webContents.executeJavaScript('document.querySelector("input").value'), report.stage), `unsent ${selected.name}`)
    progress(`check-nested-draft-${i}`, { url: selected.nested.getURL(), loading: selected.nested.isLoadingMainFrame() })
    assert.equal(await bounded(selected.nested.executeJavaScript('document.querySelector("input").value'), report.stage), `nested draft ${selected.name}`)
  }
  // Extension IDs remain logical while geometry and window operations use
  // the physical host. An inactive Space must not mutate a sibling's window.
  const extensionSession = session.fromPartition('persist:activation-a')
  const extension = await extensionSession.extensions.loadExtension(
    join(import.meta.dirname, 'space-window-extension'), { allowTemporarySession: true })
  const caller = new BrowserWindow({ show: false, webPreferences: { session: extensionSession } })
  await caller.loadURL(extension.url + 'probe.html')
  const extensionWindow = (method, options) => caller.webContents.executeJavaScript(
    `new Promise(resolve => chrome.windows.${method}(${a.w.id}${options ? ',' + JSON.stringify(options) : ''}, value => resolve({ value, error: chrome.runtime.lastError?.message })))`)
  assert(host.w.presentBrowserViewportSource(a.w))
  const logicalBounds = a.w.getBounds()
  const desired = { ...host.w.getBounds(), width: 730, height: 530 }
  const updated = await extensionWindow('update', { left: desired.x, top: desired.y, width: desired.width, height: desired.height })
  assert.equal(updated.error, undefined)
  await delay(100)
  assert.deepEqual(host.w.getBounds(), desired, 'Extension resize must affect the presentation host')
  assert.deepEqual(a.w.getBounds(), logicalBounds, 'Logical backing bounds are not a display target')
  const queried = await extensionWindow('get')
  assert.equal(queried.value.id, a.w.id, 'Extension window identity remains with the session owner')
  assert.equal(queried.value.width, desired.width)
  await caller.webContents.executeJavaScript(`
    globalThis.stateEvents = [];
    chrome.windows.onBoundsChanged.addListener(value => globalThis.stateEvents.push(value));
  `)
  const waitForNativeState = async state => {
    for (let attempt = 0; attempt < 120; attempt++) {
      const events = await caller.webContents.executeJavaScript('globalThis.stateEvents')
      const event = events.find(value => value.id === a.w.id && value.state === state)
      if (event) return event
      await delay(25)
    }
    assert.fail(`Missing native ${state} event for logical Space ${a.w.id}`)
  }
  // These are native host events, not the synthetic windows.update callback.
  host.w.minimize()
  const minimized = await waitForNativeState('minimized')
  assert.equal(minimized.width, host.w.getNormalBounds().width)
  host.w.restore()
  await waitForNativeState('normal')
  assert(host.w.presentBrowserViewportSource(b.w))
  const rejected = await extensionWindow('update', { width: 810, focused: true })
  assert.match(rejected.error, /inactive Space/)
  await delay(100)
  assert.deepEqual(host.w.getBounds(), desired)
  assert.equal(a.w.isVisible(), false)
  assert.equal((await extensionWindow('get')).value.focused, false)
  report.extensionRouting = { activeResize: true, inactiveRejected: true, logicalIdentity: true, nativeStateEvents: true }
  caller.destroy()
  execFileSync('/usr/sbin/screencapture', ['-x', '-l', String(hostNumber), join(dir, 'final.png')])
  // Detaching restores ordinary window activation; this is not a blanket ban.
  assert(a.w.setBrowserWindowPresentationHost(null))
  for (const wc of [a.nested, a.w.webContents]) {
    a.w.hide()
    wc.debugger.attach('1.3')
    try { await wc.debugger.sendCommand('Page.bringToFront') } finally { wc.debugger.detach() }
    await delay(30)
    assert(a.w.isVisible(), 'Detached owners must regain ordinary activation')
  }
  report.passed = true
}).catch(error => { report.errors.push(error.stack); console.error(error) }).finally(() => {
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
})
