import assert from 'node:assert/strict'
import { once } from 'node:events'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { app, BrowserWindow } from 'electron'
import { BrowserPageSession } from '../../../src/main/features/browser-harness/page-session/browser-page-session.ts'

const output = process.env.RADIUS_TEARDOWN_OUTPUT!
const mode = process.env.RADIUS_TEARDOWN_MODE!
const report = (result: Record<string, unknown>) => {
  writeFileSync(join(output, `${mode}.json`), JSON.stringify({ electron: process.versions.electron, ...result }))
}
const fail = (error: unknown) => {
  report({ passed: false, error: String(error) })
  app.exit(1)
}
app.setPath('userData', join(output, `profile-${mode}`))
app.disableHardwareAcceleration()
app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  app.dock?.hide()
  const window = new BrowserWindow({ show: false })
  await window.loadURL('data:text/html,<h1>Page session teardown</h1>')
  const wc = window.webContents
  wc.setZoomFactor(1.5)
  let closing = false
  let zoomReadsDuringClose = 0
  const getZoomFactor = wc.getZoomFactor.bind(wc)
  wc.getZoomFactor = () => {
    if (closing) zoomReadsDuringClose++
    // Call the real API: the unpatched session crashes here on target close.
    return getZoomFactor()
  }
  const session = new BrowserPageSession(wc)
  await session.applyViewportEmulation({ width: 800, height: 600, scale: 1, deviceScaleFactor: 0, mobile: false })
  assert.equal(session.recordingGeometry.zoomFactor, 1.5)
  let gapNotifications = 0
  session.recordingGeometryHistory.subscribe(() => {
    // Recorders may synchronously read geometry while handling its publication.
    if (session.recordingGeometry.updating) gapNotifications++
  })
  if (mode === 'explicit-detach' || mode === 'reattach') await session.detach()
  if (mode === 'reattach') {
    wc.setZoomFactor(1.75)
    await session.clearViewportEmulation()
    assert.ok(Math.abs(session.recordingGeometry.zoomFactor - 1.75) < 1e-12)
    assert.equal(session.recordingGeometry.updating, false)
  }
  app.once('will-quit', () => {
    try {
      assert.equal(wc.isDestroyed(), true)
      assert.equal(zoomReadsDuringClose, 0)
      assert.ok(gapNotifications > 0)
      assert.equal(session.recordingGeometry.updating, true)
      report({ passed: true, destroyed: wc.isDestroyed(), zoomReadsDuringClose, gapNotifications })
    } catch (error) { fail(error) }
  })
  closing = true
  if (mode === 'quit') {
    app.quit()
  } else {
    const destroyed = once(wc, 'destroyed')
    window.destroy()
    await destroyed
    app.quit()
  }
}).catch(fail)
