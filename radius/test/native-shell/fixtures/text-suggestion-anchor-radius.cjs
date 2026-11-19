/* global require, module, process, setTimeout */
/* eslint-disable @typescript-eslint/no-require-imports -- Injected Electron main-process fixture. */
// Runs inside the real Radius main process through its loopback inspector.
// No mocked viewports, fake native rectangles, or global keyboard/mouse input.
const { app, BrowserWindow, screen } = require('electron')
const assert = require('node:assert/strict')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { validateAnchor } = require('./text-suggestion-anchor-assertions.cjs')
const pause = ms => new Promise(done => setTimeout(done, ms))
const captureWindow = promisify(execFile)

// Separate, window-free process. Its own profile prevents the display check
// from opening or updating any existing Electron/Radius profile.
if (process.argv.includes('--text-anchor-display-probe')) {
  app.setPath('userData', join(process.env.RADIUS_TEXT_ANCHOR_RUN_DIR, 'display-probe-profile'))
  app.dock?.hide()
  app.whenReady().then(() => {
    const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
    assert(display, 'leased display missing in Electron')
    process.stdout.write(JSON.stringify({ textAnchorDisplay: display, primary: screen.getPrimaryDisplay() }) + '\n')
    app.exit(0)
  }).catch(error => { process.stderr.write(String(error)); app.exit(1) })
}

module.exports = async function run({ output, origin, displayId }) {
  const probe = require(join(output, 'anchor-probe.node'))
  const display = screen.getAllDisplays().find(d => d.id === displayId)
  assert(display, 'leased display exists')
  const w = BrowserWindow.getAllWindows().find(win => win.getBrowserTabs?.().length)
  assert(w, 'real Radius browser window')
  const report = { passed: false, cases: [], versions: process.versions, executable: process.execPath,
    display, globalInput: false, realRadiusApp: true, messagesPopupTested: false }
  const host = expression => w.webContents.executeJavaScript(expression, true)
  async function until(check, label, timeout = 8000) {
    let lastError
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      try { const value = await check(); if (value) return value } catch (error) { lastError = error }
      await pause(40)
    }
    throw Error(`Timed out: ${label}${lastError ? `: ${lastError.message}` : ''}`)
  }
  const save = () => writeFileSync(join(output, 'result.json'), JSON.stringify(report, null, 2))
  try {
    const activeId = await host('window.webContents.getCurrentWindowSnapshot().activeTabId')
    let tab = w.getBrowserTabs().find(t => t.webContentsHandleId === activeId)
    assert(tab?.webContents, 'active Radius tab materialized')
    const sourceId = tab.webContentsHandleId
    await tab.webContents.loadURL(origin + '/form')
    await until(() => tab.webContents.executeJavaScript('document.readyState === "complete" && !!document.querySelector("#username")'), 'local fixture')
    async function measure(id) {
      const wc = tab.webContents
      return { display, zoomFactor: wc.getZoomFactor(),
        dom: await wc.executeJavaScript(`(() => {
          const e=document.getElementById(${JSON.stringify(id)}), r=e.getBoundingClientRect(), s=getComputedStyle(e);
          return {id:e.id,activeId:document.activeElement.id,focused:document.hasFocus(),
            otp:e.autocomplete==='one-time-code',field:{x:r.x,y:r.y,width:r.width,height:r.height},
            caretX:r.x+parseFloat(s.borderLeftWidth)+parseFloat(s.paddingLeft),scrollY,innerWidth,innerHeight};
        })()`), native: JSON.parse(probe.snapshot(w.getNativeWindowHandle())) }
    }
    async function check(name, id = 'username', { preserveFocus = false } = {}) {
      const entry = { name, id, passed: false }
      report.cases.push(entry)
      try {
        if (!preserveFocus) {
          assert(w.focusBrowserTabViewport(tab.webContentsHandleId), 'native page focus accepted')
          await tab.webContents.executeJavaScript(`(() => {
            const e=document.getElementById(${JSON.stringify(id)});e.value='';e.focus({preventScroll:true});e.setSelectionRange(0,0);return true;
          })()`)
        }
        // Wait for real renderer->browser selection and view geometry to settle,
        // not a fixed delay that could conceal a permanently stale anchor.
        let previous, repeats = 0
        const sample = await until(async () => {
          const current = await measure(id)
          const key = JSON.stringify(current)
          repeats = key === previous ? repeats + 1 : 0; previous = key
          entry.sample = current
          return repeats >= 3 && current.dom.focused && current.native.anchor.height > 0 && current
        }, name + ' stable native text geometry')
        entry.geometry = validateAnchor(sample)
        if (process.env.RADIUS_TEXT_ANCHOR_SCREENSHOTS === '1' &&
            ['otp-expanded', 'otp-window-moved', 'otp-sidebar-collapsed'].includes(name)) {
          // Capture this owned WindowServer window, including native sidebar
          // and Chromium child surfaces. Never capture the physical desktop.
          assert(sample.native.visible && sample.native.windowNumber > 0)
          const path = join(output, `${name}-window.png`)
          await captureWindow(join(output, 'window-capture'), [String(process.pid),
            String(sample.native.windowNumber), String(display.id), String(sample.native.scaleFactor), path], { timeout: 10000 })
          const afterCapture = await measure(id)
          validateAnchor(afterCapture)
          assert.deepEqual(afterCapture.native.anchor, sample.native.anchor, 'capture must preserve the native caret')
          entry.screenshot = { path, kind: 'unmodified-window-capture', messagesPopup: false }
        }
        entry.passed = true
      } catch (error) {
        entry.error = error.stack
        try { writeFileSync(join(output, `${name}.png`), (await tab.webContents.capturePage()).toPNG()) } catch { /* preserve primary failure */ }
      }
      save()
      return entry
    }
    // Native sidebar presentation may survive an isolated-profile launch.
    // Establish the required starting layout through the real app command;
    // never assume the preceding supervised run left the sidebar expanded.
    assert(w.focusBrowserTabViewport(tab.webContentsHandleId), 'initial native page focus accepted')
    await tab.webContents.executeJavaScript('document.getElementById("username").focus();true')
    const startingGeometry = await until(() => {
      const native = JSON.parse(probe.snapshot(w.getNativeWindowHandle()))
      return native.page.width > 0 && native
    }, 'initial page geometry')
    if (startingGeometry.page.x - startingGeometry.content.x < 200) {
      assert.equal(await host('window.browserShell.runBrowserShortcut("sidebar.toggle",{source:"menu"})'), true)
      await until(() => {
        const native = JSON.parse(probe.snapshot(w.getNativeWindowHandle()))
        return native.page.x - native.content.x >= 200
      }, 'expanded starting sidebar')
    }
    const initial = await check('username-expanded')
    if (initial.sample) assert(initial.sample.native.page.x - initial.sample.native.content.x >= 200,
      'expanded native sidebar must produce a substantial real page offset')
    await check('plain-text-expanded', 'plain')
    await check('otp-expanded', 'otp')
    const oldBounds = w.getBounds()
    w.setBounds({ ...oldBounds, x: oldBounds.x + 130, y: oldBounds.y + 80 })
    await until(() => w.getBounds().x === oldBounds.x + 130, 'window movement')
    await check('otp-window-moved-without-refocus', 'otp', { preserveFocus: true })
    await check('username-window-moved')
    await check('otp-window-moved', 'otp')
    await tab.webContents.executeJavaScript('window.scrollTo(0,120);true')
    await until(() => tab.webContents.executeJavaScript('scrollY === 120'), 'page scroll')
    await check('otp-scrolled-without-refocus', 'otp', { preserveFocus: true })
    await check('username-scrolled')
    await check('otp-scrolled', 'otp')
    await tab.webContents.executeJavaScript('document.getElementById("otp").style.marginLeft="75px";true')
    await check('otp-reflow-without-refocus', 'otp', { preserveFocus: true })
    await tab.webContents.executeJavaScript('document.getElementById("otp").style.marginLeft="";true')
    await tab.webContents.executeJavaScript('window.scrollTo(0,0);true')
    const pageBefore = JSON.parse(probe.snapshot(w.getNativeWindowHandle())).page
    assert.equal(await host('window.browserShell.runBrowserShortcut("sidebar.toggle",{source:"menu"})'), true)
    await until(async () => {
      w.focusBrowserTabViewport(tab.webContentsHandleId)
      return Math.abs(JSON.parse(probe.snapshot(w.getNativeWindowHandle())).page.x - pageBefore.x) > 100
    }, 'real sidebar collapse changes page origin')
    await check('username-sidebar-collapsed')
    await check('otp-sidebar-collapsed', 'otp')
    assert.equal(await host('window.browserShell.runBrowserShortcut("sidebar.toggle",{source:"menu"})'), true)
    await until(async () => {
      w.focusBrowserTabViewport(tab.webContentsHandleId)
      return Math.abs(JSON.parse(probe.snapshot(w.getNativeWindowHandle())).page.x - pageBefore.x) < 3
    }, 'sidebar restored')
    w.setBounds({ ...w.getBounds(), width: oldBounds.width - 100, height: oldBounds.height - 60 })
    await check('username-window-resized')
    await check('otp-window-resized', 'otp')
    tab.webContents.setZoomFactor(1.25)
    await check('otp-zoomed-without-refocus', 'otp', { preserveFocus: true })
    await check('username-zoomed')
    await check('otp-zoomed', 'otp')
    tab.webContents.setZoomFactor(1)
    await host(`window.webContents.createTab({url:${JSON.stringify(origin + '/second')},active:true}).id`)
    tab = await until(() => w.getBrowserTabs().find(t => t.url === origin + '/second' && t.webContents && !t.loading), 'new active tab')
    await check('username-second-tab')
    await check('otp-second-tab', 'otp')
    await host(`window.webContents.activateTab(${sourceId});true`)
    tab = w.getBrowserTabs().find(t => t.webContentsHandleId === sourceId)
    await check('username-returned-tab')
    await check('otp-returned-tab', 'otp')
    report.passed = report.cases.length === 21 && report.cases.every(entry => entry.passed)
  } catch (error) { report.error = error.stack }
  // Keep the fixture's native API wrappers alive during the supervised phase.
  // The unattended run ends immediately; the live run outlives this closure.
  if (process.env.RADIUS_TEXT_ANCHOR_LIVE_MESSAGES === '1')
    globalThis.__textSuggestionLiveTabs = w.getBrowserTabs()
  save()
  return report
}
