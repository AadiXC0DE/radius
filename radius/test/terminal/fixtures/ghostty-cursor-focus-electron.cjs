/* global require, process, console, setTimeout, clearTimeout */
/* eslint-disable @typescript-eslint/no-require-imports -- Electron test entrypoint. */
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { pathToFileURL } = require('node:url')
const dir = process.env.RADIUS_CURSOR_FOCUS_RUN_DIR
app.setPath('userData', join(dir, 'profile'))
app.on('window-all-closed', () => {})
const report = { cases: [], hiddenWindowsOnly: true, globalInput: false, versions: process.versions }
const pause = ms => new Promise(done => setTimeout(done, ms))
const state = tab => tab.webContents.executeJavaScript('cursorProbe.state()')
async function waitFor(check, label) {
  for (let i = 0; i < 200; i++) { if (await check()) return; await pause(10) }
  throw Error(`Timed out: ${label}`)
}
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  const url = pathToFileURL(join(dir, 'page.html')).href
  for (const direction of ['right', 'down']) {
    const window = new BrowserWindow({ show: false, width: 900, height: 700,
      webPreferences: { contentviewTag: true, nodeIntegration: true, contextIsolation: false, backgroundThrottling: false },
      browserTabSessionWindow: { version: 3, groups: [], activeTabId: 'one',
        tabs: ['one', 'two'].map(id => ({ id, url })) }, browserTabSessionOptions: { maxTabs: 2 } })
    try {
      await window.loadURL('data:text/html,<input id="address">')
      await waitFor(() => window.getBrowserTabs().length === 2, 'native tabs')
      const tabs = window.getBrowserTabs()
      const viewports = tabs.map((tab, i) => ({ webContentsHandleId: tab.webContentsHandleId, visible: true,
        bounds: { x: direction === 'right' ? i * 450 : 0, y: direction === 'down' ? i * 350 : 0,
          width: direction === 'right' ? 450 : 900, height: direction === 'down' ? 350 : 700 } }))
      window.setBrowserTabViewports(viewports)
      for (const tab of tabs) await waitFor(() => tab.webContents.executeJavaScript('window.cursorProbe?.ready === true'), 'Ghostty ready')
      await window.webContents.executeJavaScript(`window.webContents.splitTabs(${tabs[0].webContentsHandleId},${tabs[1].webContentsHandleId},{direction:${JSON.stringify(direction)}});true`)
      window.setBrowserTabViewports(viewports)
      const observations = []
      for (let i = 0; i < 8; i++) {
        const focused = tabs[i % 2], other = tabs[1 - i % 2]
        assert.equal(window.focusBrowserTabViewport(focused.webContentsHandleId), true)
        await focused.webContents.executeJavaScript('cursorProbe.focus();true')
        await waitFor(async () => (await state(focused)).blinking, 'focused timer')
        await waitFor(async () => !(await state(other)).blinking, 'unfocused timer stopped')
        await waitFor(async () => (await state(other)).outlined, 'inactive cursor rasterizes as an outline')
        await waitFor(async () => !(await state(focused)).outlined, 'focused cursor restores configured shape')
        const selected = await state(focused), background = await state(other)
        assert.equal(selected.documentFocused, true)
        assert.equal(background.documentFocused, false)
        assert.equal(background.cursorVisible, true)
        observations.push({ selected, background })
      }
      const focused = tabs[1], other = tabs[0]
      // Observe actual timer ticks, not just the timer handle. The unselected
      // guest still retains its textarea as activeElement after native blur.
      assert.equal((await state(other)).inputFocused, true)
      await waitFor(async () => !(await state(focused)).cursorVisible, 'focused off phase')
      await waitFor(async () => (await state(focused)).cursorVisible, 'focused on phase')
      await pause(30)
      const before = await state(other)
      await pause(1_150)
      const after = await state(other)
      assert.equal(after.paints, before.paints, 'Background cursor must not continuously repaint')
      assert.equal(after.cursorVisible, true)
      assert.equal(after.outlined, true)
      await other.webContents.executeJavaScript('cursorProbe.write();true')
      await waitFor(async () => (await state(other)).paints > after.paints, 'background output paint')
      const output = await state(other)
      assert.match(output.text, /BACKGROUND/)
      assert.equal(output.blinking, false)
      assert.equal(output.outlined, true, 'Background output keeps the cursor hollow')
      await focused.webContents.executeJavaScript('cursorProbe.composer();true')
      assert.equal((await state(focused)).blinking, false, 'Same-document chat/search focus stops blinking')
      await waitFor(async () => (await state(focused)).outlined, 'composer focus outlines the terminal cursor')
      await focused.webContents.executeJavaScript('cursorProbe.focus();true')
      assert.equal((await state(focused)).blinking, true)
      await waitFor(async () => !(await state(focused)).outlined, 'terminal refocus restores cursor shape')
      assert.equal(window.isVisible(), false)
      report.cases.push({ direction, observations, idlePaints: after.paints - before.paints, output })
      for (const tab of tabs) await tab.webContents.executeJavaScript('cursorProbe.dispose();true')
    } finally { window.destroy() }
  }
  report.passed = true
  finish(0)
}).catch(error => { report.error = error.stack; console.error(error); finish(1) })
const timer = setTimeout(() => { report.error = 'timeout'; finish(1) }, 22_000)
function finish(code) { clearTimeout(timer); writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2)); app.exit(code) }
