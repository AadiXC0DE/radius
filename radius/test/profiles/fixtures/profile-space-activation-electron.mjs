import { app, BrowserWindow, screen } from 'electron'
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
app.whenReady().then(async () => {
  guard.install()
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert(display, 'Isolated display required')
  const make = async name => {
    const w = new BrowserWindow({ show: false, x: display.bounds.x + 40, y: display.bounds.y + 40,
      width: 700, height: 500, webPreferences: { contentviewTag: true },
      browserTabSessionWindow: { version: 3, groups: [], activeTabId: `${name}-one`, tabs: [
        { id: `${name}-one`, url: `data:text/html,${encodeURIComponent(`<body style="background:#123;color:white"><h1>${name}</h1><input value="unsent ${name}">`)}` },
        { id: `${name}-two`, url: 'data:text/html,<h1>Background tab</h1>' },
      ] }, browserTabSessionOptions: { partition: `activation-${name}`, maxTabs: 2 } })
    await w.loadURL(`data:text/html,<body style="background:teal"><h1>Shell ${name}</h1>`)
    const tabs = w.getBrowserTabs()
    assert.equal(tabs.length, 2)
    assert(w.setBrowserTabViewports([{ webContentsHandleId: tabs[0].webContentsHandleId,
      bounds: { x: 140, y: 40, width: 530, height: 410 }, visible: true, cornerRadii: [8,8,8,8] }]))
    return { w, tabs, name }
  }
  const host = await make('host'), a = await make('a'), b = await make('b')
  assert(a.w.setBrowserWindowPresentationHost(host.w))
  assert(b.w.setBrowserWindowPresentationHost(host.w))
  host.w.showInactive()
  const hostNumber = guard.windowNumber(host.w.getNativeWindowHandle())
  const activate = async (wc, label, selected) => {
    wc.debugger.attach('1.3')
    try { await wc.debugger.sendCommand('Page.bringToFront') } finally { wc.debugger.detach() }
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
    const inactive = selected === a ? b : a
    const selectedTab = inactive.w.getBrowserTabs().find(t => t.active).id
    await activate(inactive.tabs[1].webContents, `inactive-guest-${i}`, selected)
    await activate(inactive.w.webContents, `inactive-shell-${i}`, selected)
    assert.equal(inactive.w.getBrowserTabs().find(t => t.active).id, selectedTab)
    assert.equal(BrowserWindow.fromWebContents(inactive.w.webContents), inactive.w)
    assert.equal(await selected.tabs[0].webContents.executeJavaScript('document.querySelector("input").value'), `unsent ${selected.name}`)
  }
  execFileSync('/usr/sbin/screencapture', ['-x', '-l', String(hostNumber), join(dir, 'final.png')])
  // Detaching restores ordinary window activation; this is not a blanket ban.
  assert(a.w.setBrowserWindowPresentationHost(null))
  a.w.webContents.debugger.attach('1.3')
  await a.w.webContents.debugger.sendCommand('Page.bringToFront')
  a.w.webContents.debugger.detach()
  await delay(30)
  assert(a.w.isVisible(), 'Detached owners must regain ordinary activation')
  report.passed = true
}).catch(error => { report.errors.push(error.stack); console.error(error) }).finally(() => {
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
})
