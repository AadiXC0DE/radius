/* eslint-disable @typescript-eslint/no-require-imports -- Owned native rendering regression fixture. */
/* global require, process, setTimeout, performance */
const { app, BrowserWindow, webContents, contentTracing } = require('electron')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createServer } = require('node:http')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
assert.match(execFileSync('/usr/sbin/sysctl', ['-n', 'hw.model'], { encoding: 'utf8' }), /^VirtualMac/)
const dir = process.env.RAMPART_TEST_DIR
const { NativeTextPaintGateService, RampartModelService } = require(join(dir, 'controller.cjs'))
app.setPath('userData', join(dir, 'profile'))
app.on('window-all-closed', () => {})
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const report = { passed: false, electron: process.versions.electron }
let window, server, gate, model, tracing = false
function pixels(image) {
  let red = 0, ink = 0
  const bytes = image.toBitmap()
  for (let i = 0; i < bytes.length; i += 4) {
    const b = bytes[i], g = bytes[i + 1], r = bytes[i + 2]
    if (r > 130 && g < 80 && b < 80) red++
    if (r < 210 && Math.abs(r - g) < 4 && Math.abs(g - b) < 4) ink++
  }
  return { red, ink }
}
async function until(check, label) {
  const deadline = performance.now() + 10000
  while (performance.now() < deadline) { if (await check()) return; await delay(30) }
  throw Error('Timed out: ' + label)
}
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  server = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end('<!doctype html><style>body{margin:40px;background:white;font:30px Arial}#secret{color:#dc0010}</style><span id="secret">fictional@example.net</span>')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  model = new RampartModelService({ workerPath: join(dir, 'rampart-model-worker.js'), modelDirectory: process.env.RAMPART_MODEL_DIR })
  await model.classify([])
  window = new BrowserWindow({ show: false, width: 900, height: 600,
    webPreferences: { sandbox: true, contextIsolation: true },
    browserTabSessionWindow: { version: 3, tabs: [{ id: 'motion', url: 'about:blank' }], groups: [], activeTabId: 'motion' }, browserTabSessionOptions: { maxTabs: 1 } })
  await window.loadURL('data:text/html,<title>Native ink motion regression</title>')
  const [tab] = window.getBrowserTabs()
  window.setBrowserTabViewports([{ webContentsHandleId: tab.webContentsHandleId, bounds: { x: 0, y: 0, width: 900, height: 550 }, visible: true }])
  const contents = webContents.fromId(tab.webContentsHandleId)
  await contents.loadURL('about:blank'); window.showInactive()
  gate = new NativeTextPaintGateService({ classify: texts => model.classify(texts), stop() {} })
  await gate.enable(contents)
  await contents.loadURL(`http://127.0.0.1:${server.address().port}/`)
  const rect = await contents.executeJavaScript(`(() => { const r = document.querySelector('#secret').getBoundingClientRect(); return {x:Math.floor(r.x)-7,y:Math.floor(r.y)-7,width:Math.ceil(r.width)+14,height:Math.ceil(r.height)+14} })()`)
  await until(async () => { const p = pixels(await contents.capturePage(rect)); return p.ink > 40 && p.red === 0 }, 'Concealed cloud')
  await delay(300)
  const rendererPid = contents.getOSProcessId()
  // Frame subscription is capped at 30fps and cannot test display cadence.
  // Observe real text display-item invalidations while the page requests
  // animation frames, without modifying its DOM or forcing any paint.
  await contentTracing.startRecording({ included_categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-blink.invalidation', 'blink', 'toplevel', 'renderer.scheduler'], recording_mode: 'record-until-full' })
  tracing = true
  const frameTimes = await contents.executeJavaScript(`new Promise(resolve => {
    const times = [];
    function frame(t) { times.push(t); if (t - times[0] >= 900) resolve(times); else requestAnimationFrame(frame); }
    requestAnimationFrame(frame);
  })`)
  const trace = join(dir, 'motion-trace.json')
  await contentTracing.stopRecording(trace); tracing = false
  const events = JSON.parse(readFileSync(trace, 'utf8')).traceEvents
  // Invalidation is a globally scoped trace instant (pid=0). Attribute it to
  // the target renderer's enclosing pre-paint, then count each frame once.
  const invalidations = events.filter(event => event.name === 'InvalidateDisplayItemClient' && event.args?.client === 'LayoutText #text' && event.args?.reason === 'subtree')
  const repaints = events.filter(event => event.pid === rendererPid && event.name === 'LocalFrameView::RunPrePaintLifecyclePhase' && event.ph === 'X' &&
    invalidations.some(invalidation => invalidation.ts >= event.ts && invalidation.ts <= event.ts + event.dur))
  const frames = frameTimes.length
  report.cadence = { rendererPid, frames, textRepaints: repaints.length, ratio: repaints.length / frames,
    frameIntervals: frameTimes.slice(1).map((time, i) => time - frameTimes[i]),
    repaintIntervals: repaints.slice(1).map((event, i) => (event.ts - repaints[i].ts) / 1000) }
  assert(frames >= 15, 'The display must produce enough frames to qualify cadence')
  assert(repaints.length > 0, 'The trace must contain the target renderer text repaints')
  assert(repaints.length >= frames * .85, 'Native ink must repaint on successive display frames, not every other frame')
  contents.sendInputEvent({ type: 'mouseMove', x: rect.x - 20, y: rect.y + 15 })
  await delay(25)
  contents.sendInputEvent({ type: 'mouseMove', x: rect.x + 15, y: rect.y + 15 })
  await until(async () => pixels(await contents.capturePage(rect)).red > 100, 'Hover reveal')
  report.revealed = pixels(await contents.capturePage(rect))
  await delay(8200)
  report.recovered = pixels(await contents.capturePage(rect))
  assert.equal(report.recovered.red, 0, 'The original automatic re-cover deadline still applies')
  assert(report.recovered.ink > 40, 'Re-cover restores the particle cloud')
  report.passed = true
}).catch(error => { report.error = String(error.stack || error) }).finally(async () => {
  if (tracing) await contentTracing.stopRecording(join(dir, 'motion-failure-trace.json')).catch(() => {})
  try { await gate?.stop() } catch { /* Preserve the original failure. */ }
  model?.stop(); window?.destroy(); server?.closeAllConnections(); server?.close()
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
})
