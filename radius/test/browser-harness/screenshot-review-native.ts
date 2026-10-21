// Run via esbuild (bundle, platform=node, external:electron) in the pinned
// Electron executable. Uses an isolated offscreen window, never the user's UI.
import { app, BrowserWindow } from 'electron'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { captureBrowserScreenshot } from '../../src/main/features/browser-harness/operations/browser-harness-observe-ops.ts'
import { getBrowserPageSession, releaseBrowserPageSession } from '../../src/main/features/browser-harness/page-session/index.ts'

app.setPath('userData', mkdtempSync(join(tmpdir(), 'radius-screenshot-review-')))
app.commandLine.appendSwitch('use-mock-keychain')
app.commandLine.appendSwitch('disable-background-timer-throttling')
const watchdog = setTimeout(() => app.exit(2), 30_000)
app.whenReady().then(async () => {
  app.dock?.hide()
  const win = new BrowserWindow({ show: false, width: 800, height: 600, useContentSize: true, webPreferences: { offscreen: true, backgroundThrottling: false } })
  const wc = win.webContents
  try {
    await win.loadURL('data:text/html,' + encodeURIComponent('<style>html,body{margin:0;width:100%;height:100%;background:linear-gradient(to right,red 50%,blue 50%)}</style><p>Screenshot review fixture</p>'))
    for (const zoom of [1, 2]) {
      wc.setZoomFactor(zoom)
      await new Promise(resolve => setTimeout(resolve, 350))
      const result = await captureBrowserScreenshot(wc, undefined, {}, 'zoom regression')
      assert.equal(result.width, 800)
      assert.equal(result.height, 600)
      console.log(JSON.stringify({ case: 'zoom', electron: process.versions.electron, zoom, width: result.width, height: result.height }))
    }
    const capture = wc.capturePage.bind(wc)
    wc.capturePage = () => new Promise(() => {})
    await assert.rejects(captureBrowserScreenshot(wc, undefined, { timeoutMs: 100 }, 'passive hang'), /timed out|budget ended/)
    wc.capturePage = capture
    await new Promise(resolve => setTimeout(resolve, 20))
    const recovered = await captureBrowserScreenshot(wc, undefined, {}, 'recovery')
    assert.equal(recovered.width, 800)
    console.log(JSON.stringify({ case: 'passive-hang-recovery', pass: true }))
    // A stalled CDP mutation must stay owned, and new tool calls must fail fast.
    const session = getBrowserPageSession(wc)
    const captureCdp = session.captureScreenshot.bind(session)
    wc.capturePage = async () => (await import('electron')).nativeImage.createEmpty()
    let finish!: (value: { data: string }) => void
    session.captureScreenshot = () => new Promise(resolve => { finish = resolve })
    await assert.rejects(captureBrowserScreenshot(wc, undefined, { timeoutMs: 100 }, 'mutating hang'), /timed out/)
    const started = Date.now()
    await assert.rejects(captureBrowserScreenshot(wc, undefined, {}, 'busy capture'), /still in progress/)
    assert.ok(Date.now() - started < 100)
    finish({ data: '' })
    await new Promise(resolve => setTimeout(resolve, 20))
    session.captureScreenshot = captureCdp
    wc.capturePage = capture
    assert.equal((await captureBrowserScreenshot(wc, undefined, {}, 'restored')).width, 800)
    console.log(JSON.stringify({ case: 'mutating-hang-admission-and-recovery', pass: true }))
  } finally { releaseBrowserPageSession(wc); await new Promise(resolve => setTimeout(resolve, 50)); win.destroy(); clearTimeout(watchdog) }
  app.quit()
}).catch(error => { console.error(error); app.exit(1) })
