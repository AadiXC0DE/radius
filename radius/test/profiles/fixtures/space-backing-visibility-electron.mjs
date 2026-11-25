import { app, BrowserWindow, screen } from 'electron'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import process from 'node:process'

const dir = process.env.RADIUS_SPACES_TEST_DIR
const native = createRequire(import.meta.url)(join(dir, 'activation-guard.node'))
app.setPath('userData', join(dir, 'profile'))
const report = { electron: process.versions.electron, checks: [], errors: [], backingShowEvents: 0, lifecycleChecks: 0, draftChecks: [] }
const execute = (contents, script) => Promise.race([
  contents.executeJavaScript(script),
  delay(5_000, undefined, { ref: false }).then(() => { throw new Error(`Draft script timed out in WebContents ${contents.id}`) }),
])
app.whenReady().then(async () => {
  native.install()
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display, 'Isolated virtual display required')
  const make = async name => {
    const w = new BrowserWindow({ show: false, x: display.bounds.x + 40, y: display.bounds.y + 40, width: 700, height: 500,
      webPreferences: { contentviewTag: true },
      browserTabSessionWindow: { version: 3, groups: [], activeTabId: `${name}-one`, tabs: ['one', 'two'].map(id => ({
        id: `${name}-${id}`, url: `data:text/html,${encodeURIComponent(`<input value="unsent ${name}-${id}">`)}`,
      })) }, browserTabSessionOptions: { partition: `visibility-${name}`, maxTabs: 2 } })
    await w.loadURL(`data:text/html,<input value="shell draft ${name}">`)
    for (let i = 0; i < 200 && w.getBrowserTabs().some(t => !t.webContents || t.webContents.isLoadingMainFrame()); i++) await delay(10)
    return w
  }
  const host = await make('host'), a = await make('a'), b = await make('b')
  const identity = w => w.getBrowserTabs().map(t => ({ id: t.id, windowId: t.windowId, handle: t.webContentsHandleId }))
  const before = identity(a), hostHandle = host.getNativeWindowHandle()
  assert(a.setBrowserWindowPresentationHost(host)); assert(b.setBrowserWindowPresentationHost(host))
  // Observe without installing the app's hide-after-show guard: a flash must fail.
  a.on('show', () => { if (a.getBrowserViewportPresentation().hostWindowId === host.id) report.backingShowEvents++ })
  host.showInactive()
  assert(host.presentBrowserViewportSource(a))
  assert(a.setBrowserTabViewports(a.getBrowserTabs().map((t, i) => ({
    webContentsHandleId: t.webContentsHandleId,
    bounds: { x: 20 + i * 330, y: 30, width: 320, height: 420 }, visible: true,
  }))))
  // Edit after load: comparing the initial HTML value would let a reload that
  // loses unsaved input pass with the same WebContents handles.
  const drafts = [
    ...a.getBrowserTabs().map(tab => ({ contents: tab.webContents, value: `edited unsent ${tab.id}` })),
    { contents: a.webContents, value: 'edited shell draft a' },
  ]
  for (const { contents, value } of drafts) {
    await execute(contents, `document.querySelector('input').value = ${JSON.stringify(value)}; void 0`)
  }
  const assertDrafts = async phase => {
    for (const { contents, value } of drafts) {
      assert.equal(await execute(contents, 'document.querySelector("input").value'), value,
        `${phase}: edited draft in WebContents ${contents.id} must survive`)
    }
    report.draftChecks.push(phase)
  }
  await assertDrafts('before-ordering')
  const methods = {
    restore: () => a.restore(), moveTop: () => a.moveTop(), maximize: () => a.maximize(),
    moveAbove: () => a.moveAbove(host.getMediaSourceId()),
    front: () => native.reveal(a.getNativeWindowHandle()),
    regardless: () => native.reveal(a.getNativeWindowHandle(), 'regardless'),
    back: () => native.reveal(a.getNativeWindowHandle(), 'back'),
    nativeRestore: () => native.reveal(a.getNativeWindowHandle(), 'restore'),
  }
  for (const split of [false, true]) {
    assert(a.setBrowserTabViewports(a.getBrowserTabs().slice(0, split ? 2 : 1).map((t, i) => ({
      webContentsHandleId: t.webContentsHandleId,
      bounds: { x: 20 + i * 330, y: 30, width: split ? 320 : 650, height: 420 }, visible: true,
    }))))
    for (const selected of [a, b, a]) {
      assert(host.presentBrowserViewportSource(selected))
      for (const [method, call] of Object.entries(methods)) {
        // The queued request runs after the native presentation commits.
        await delay(20); call()
        assert.equal(a.isVisible(), false, `${method}: backing window exposed synchronously`)
        await delay(80)
        assert.equal(a.isVisible(), false, `${method}: backing window exposed asynchronously`)
        assert.equal(native.focusEligibility(a.getNativeWindowHandle()), 0, 'Backing window cannot become key or main')
        assert.equal(host.isVisible(), true)
        assert.equal(host.getBrowserViewportPresentation().activeSourceWindowId, selected.id)
        assert.deepEqual(host.getNativeWindowHandle(), hostHandle)
        assert.deepEqual(identity(a), before)
        assert.notEqual(native.foreground(), process.pid, 'Fixture stole activation')
        report.checks.push({ split, active: selected === a, method })
      }
    }
  }
  await assertDrafts('after-ordering')
  assert.equal(report.backingShowEvents, 0)
  // No reload/force-close is used to recover normal physical window behavior.
  assert(a.setBrowserWindowPresentationHost(null)); a.restore(); await delay(80); assert(a.isVisible()); a.hide(); report.lifecycleChecks++
  await assertDrafts('after-detachment')
  assert.equal(native.focusEligibility(a.getNativeWindowHandle()), 3)
  assert(b.setBrowserWindowPresentationHost(null))
  assert(a.setBrowserViewportPresentationHost(host)); a.moveTop(); await delay(80); assert(a.isVisible()); a.hide()
  assert(a.setBrowserViewportPresentationHost(null)); report.lifecycleChecks++
  await assertDrafts('after-viewport-detachment')
  assert(a.setBrowserWindowPresentationHost(host)); host.destroy(); a.moveTop(); await delay(80); assert(a.isVisible()); report.lifecycleChecks++
  assert.deepEqual(identity(a), before)
  await assertDrafts('after-host-destruction')
  // Negative control: the edited-value assertion must detect a reload even
  // though the WebContents identity survives and initial HTML is restored.
  const control = drafts[0].contents
  await new Promise(resolve => { control.once('did-finish-load', resolve); control.reload() })
  await assert.rejects(assertDrafts('reload-negative-control'), /edited draft .* must survive/)
  report.reloadNegativeControlPassed = true
  report.passed = true
}).catch(error => { report.errors.push(error.stack) }).finally(() => {
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
})
