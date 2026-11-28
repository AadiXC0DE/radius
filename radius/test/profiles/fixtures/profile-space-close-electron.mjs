import { app, BrowserWindow, screen } from 'electron'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import process from 'node:process'
import console from 'node:console'

const dir = process.env.RADIUS_SPACES_TEST_DIR
const require = createRequire(import.meta.url)
const guard = require(join(dir, 'activation-guard.node'))
const presentation = require(join(dir, 'presentation.cjs'))
const report = { electron: process.versions.electron, protectedCloses: 0, errors: [] }
app.setPath('userData', join(dir, 'profile'))
app.whenReady().then(async () => {
  guard.install()
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display, 'Isolated display required')
  const bounds = { x: display.bounds.x + 40, y: display.bounds.y + 40, width: 700, height: 500 }
  const host = new BrowserWindow({ ...bounds, show: false, webPreferences: { presentationHostOnly: true } })
  const make = async name => {
    const window = new BrowserWindow({ ...bounds, show: false, webPreferences: { contentviewTag: true },
      browserTabSessionOptions: { partition: `close-${name}`, maxTabs: 2 },
      browserTabSessionWindow: { version: 3, groups: [], activeTabId: `${name}-1`, tabs: [1, 2].map(i => ({
        id: `${name}-${i}`, url: `data:text/html,${encodeURIComponent(`<h1>${name}-${i}</h1><input value="unsent ${name}">`)}`,
      })) } })
    await window.loadURL('data:text/html,<h1>Retained shell</h1>')
    presentation.installProfileSurfaceCloseHandler(window, () => true, () => false, error => { throw error })
    window.on('closed', () => presentation.forgetProfileSpacePresentation(window.id))
    return window
  }
  presentation.configureProfileSpacePresentation({ present: () => true, focus: () => {} }, {
    cancelSwitches: () => {}, ready: async () => {}, selected: () => {}, rehost: () => {},
    hide: window => window.hide(), show: window => window.showInactive(), reportError: error => { throw error },
  })
  const a = await make('a'), b = await make('b')
  presentation.createProfileSpaceSurface(host, a)
  presentation.attachProfileSpacePresentation(a, b)
  host.showInactive()
  const identities = [a, b].map(w => w.getBrowserTabs().map(t => t.webContentsHandleId))
  for (const selected of [a, b]) {
    if (selected === b) presentation.presentProfileSpace(a, b)
    // Electron (fork 2.0.49+) refuses native ordering of a leased window, so
    // verify normal ordering is refused, then force-expose to keep the JS close
    // protection covered too.
    assert.equal(guard.reveal(b.getNativeWindowHandle()), false, 'Native ordering of the backing window must be refused')
    assert(guard.reveal(b.getNativeWindowHandle(), 'force'), 'Fault injection must expose the backing window')
    assert(b.isVisible())
    b.close()
    await delay(50)
    assert(!b.isVisible(), 'The blank backing window must never appear')
    assert(!b.isDestroyed())
    assert.deepEqual(BrowserWindow.getAllWindows().filter(w => w.isVisible()).map(w => w.id), [host.id])
    assert.equal(presentation.activeProfileSpaceWindow(host), selected)
    assert.deepEqual([a, b].map(w => w.getBrowserTabs().map(t => t.webContentsHandleId)), identities)
    assert.equal(await b.getBrowserTabs()[0].webContents.executeJavaScript('document.querySelector("input").value'), 'unsent b')
    assert.notEqual(guard.foreground(), process.pid)
    report.protectedCloses++
  }
  assert(await presentation.closeProfileSpaceMember(b), 'Explicit Delete Space still uses native close')
  assert(b.isDestroyed())
  assert(!a.isDestroyed() && !host.isDestroyed())
  report.explicitDeletion = true
  report.passed = true
}).catch(error => { report.errors.push(error.stack); console.error(error) }).finally(() => {
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
})
