/* eslint-disable @typescript-eslint/no-require-imports -- Owned native paint and real-model fixture. */
/* global require, process, setTimeout, performance */
const { app, BrowserWindow, dialog, screen, webContents } = require('electron')
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { URL } = require('node:url')
const { execFileSync } = require('node:child_process')
assert.match(execFileSync('/usr/sbin/sysctl', ['-n', 'hw.model'], { encoding: 'utf8' }).trim(), /^VirtualMac/, 'Run native tests inside Tart')
const dir = process.env.RAMPART_TEST_DIR
const { NativeTextPaintGateService, RampartModelService, toggleRampartPreview } = require(join(dir, 'controller.cjs'))
app.setPath('userData', join(dir, 'profile'))
app.on('window-all-closed', () => {})
dialog.showMessageBox = async options => { throw Error('Shortcut failed: ' + options.message) }
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const result = { passed: false, electron: process.versions.electron, arch: process.arch, runs: [] }
let window, server, gate, model
const style = '<style>body{background:white;font:22px Arial;padding:15px;margin:0}.private{color:#dc0010}.public{color:#009b28}input,textarea{font:22px Arial;color:#dc0010}::selection{color:#dc0010;background:white}</style>'
function pixels(image) {
  const bytes = image.toBitmap(); let red = 0, green = 0
  for (let i = 0; i < bytes.length; i += 4) {
    const b = bytes[i], g = bytes[i + 1], r = bytes[i + 2]
    if (r > 130 && g < 70 && b < 90) red++
    if (g > 100 && r < 80 && b < 100) green++
  }
  return { red, green }
}
async function until(test, description, timeout = 15000) {
  const end = performance.now() + timeout
  while (performance.now() < end) { if (await test()) return; await delay(25) }
  throw Error('Timed out: ' + description)
}
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  const display = screen.getPrimaryDisplay()
  result.display = { bounds: display.bounds, scaleFactor: display.scaleFactor, frequency: display.displayFrequency }
  server = createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' })
    if (request.url === '/child') {
      response.end('<!doctype html>' + style + '<p class="private">child@example.net</p><p class="public">Public frame</p>')
      return
    }
    const port = server.address().port
    response.write('<!doctype html>' + style + '<body><p class="public">Public toolbar stays usable</p><img width="40" height="40" src="data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'40\' height=\'40\'%3E%3Cpath fill=\'%23009b28\' d=\'M0 0h40v40H0z\'/%3E%3C/svg%3E">')
    setTimeout(() => {
      response.write('<p>Email: <span id="secret" class="private">fictional@example.net</span></p><input id="field" value="input@example.net"><div id="shadow" class="private"></div><div id="generated" class="private"></div><style id="generated-style">#generated::after{content:"generated@example.net"}</style><svg width="500" height="45"><text x="0" y="30" fill="#dc0010" font-size="22">svg@example.net</text></svg><ul style="padding-left:280px"><li class="private" style="list-style-type:\'marker@example.net\'"> </li></ul>')
      response.write(`<iframe width="650" height="100" src="http://localhost:${port}/child"></iframe>`)
      response.write('<script>document.querySelector("#shadow").attachShadow({mode:"closed"}).innerHTML="<span>shadow@example.net</span>"</script>')
      setTimeout(() => response.end('<script>setTimeout(()=>{requestAnimationFrame(()=>{document.querySelector("#secret").textContent="replacement@example.net";document.querySelector("#field").value="changed@example.net";document.querySelector("#generated-style").sheet.cssRules[0].style.content=JSON.stringify("changed-generated@example.net")})},200)</script></body>'), 700)
    }, 250)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}/`
  model = new RampartModelService({ workerPath: join(dir, 'rampart-model-worker.js'), modelDirectory: process.env.RAMPART_MODEL_DIR })
  const warmStart = performance.now(); await model.classify(['Public toolbar stays usable'])
  result.modelWarmupMs = performance.now() - warmStart
  async function createNativeTab() {
    window = new BrowserWindow({ show: false, x: display.bounds.x + 20, y: display.bounds.y + 20, width: 900, height: Math.min(900, display.workArea.height - 40),
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
      browserTabSessionWindow: { version: 3, tabs: [{ id: 'native-gate', url: 'about:blank' }], groups: [], activeTabId: 'native-gate' },
      browserTabSessionOptions: { maxTabs: 1 } })
    const bounds = window.getBounds()
    assert(bounds.x >= display.bounds.x && bounds.y >= display.bounds.y && bounds.x + bounds.width <= display.bounds.x + display.bounds.width && bounds.y + bounds.height <= display.bounds.y + display.bounds.height)
    window.showInactive()
    await window.loadURL('data:text/html,<title>Owned native text gate host</title>')
    const [tab] = window.getBrowserTabs()
    assert(window.setBrowserTabViewports([{ webContentsHandleId: tab.webContentsHandleId,
      bounds: { x: 0, y: 0, width: 900, height: 850 }, visible: true }]))
    const contents = webContents.fromId(tab.webContentsHandleId)
    assert.equal(contents.id, tab.webContents.id, 'gate controls the actual native page')
    // Session-created blank tabs may be lazy and have no RenderWidgetHostView
    // yet. Commit an empty document before attaching the frame subscriber.
    await contents.loadURL('about:blank')
    return contents
  }
  for (const enabled of [false, true]) {
    const contents = await createNativeTab()
    const report = { enabled, nativeTab: true, frames: 0, redFrames: 0, maxRedPixels: 0,
      publicFrames: 0, publicTextFrames: 0, publicTextBeforeLoadFrames: 0,
      publicBeforeLoadFrames: 0, publicDuringInferenceFrames: 0 }
    result.runs.push(report)
    let loading = true, busy = 0
    const seen = new Set()
    const cases = { inline: 'fictional@', control: 'input@', shadow: 'shadow@', generated: 'generated@',
      svg: 'svg@', child: 'child@', marker: 'marker@', replacement: 'replacement@',
      controlReplacement: 'changed@', cssomReplacement: 'changed-generated@' }
    if (enabled) {
      gate = new NativeTextPaintGateService({ classify: async texts => {
        for (const [name, value] of Object.entries(cases)) if (texts.some(text => text.includes(value))) seen.add(name)
        busy++
        try { await delay(150); return await model.classify(texts) } finally { busy-- }
      }, stop() {} })
      await gate.enable(contents)
    }
    const navigationStart = performance.now()
    contents.beginFrameSubscription(false, image => {
      const p = pixels(image); report.frames++; report.maxRedPixels = Math.max(report.maxRedPixels, p.red)
      report.firstFrameMs ??= performance.now() - navigationStart
      if (p.red > 25) report.redFrames++
      if (p.green > 100) { report.firstPublicFrameMs ??= performance.now() - navigationStart; report.publicFrames++; if (loading) report.publicBeforeLoadFrames++; if (busy) report.publicDuringInferenceFrames++ }
      // The green image is 40x40 CSS pixels. More green than its full device-
      // pixel area demonstrates approved text as well as an unblocked image.
      if (p.green > 40 * 40 * display.scaleFactor ** 2 + 100) {
        report.firstPublicTextMs ??= performance.now() - navigationStart
        report.publicTextFrames++; if (loading) report.publicTextBeforeLoadFrames++
      }
    })
    await contents.loadURL(url); loading = false
    report.loadMs = performance.now() - navigationStart
    await delay(600)
    if (enabled) await until(() => seen.size === Object.keys(cases).length &&
      (gate.metrics(contents)?.sensitiveSpans ?? 0) >= 7 && busy === 0, 'all native rendering paths and model results')
    await delay(200)
    contents.endFrameSubscription()
    report.pixelsAfter = pixels(await contents.capturePage())
    report.frameProcesses = contents.mainFrame.framesInSubtree.map(frame => frame.processId)
    writeFileSync(join(dir, `native-${enabled}.png`), (await contents.capturePage()).toPNG())
    assert(report.frames > 2 && report.publicFrames > 0, 'capture must observe meaningful frames')
    if (enabled) {
      report.metrics = gate.metrics(contents)
      report.classifiedCases = [...seen]
      assert.equal(seen.size, Object.keys(cases).length, 'each synthetic rendering path must reach the real model')
      assert.equal(report.metrics.failures, 0)
      assert(report.metrics.requests > 0 && report.metrics.sensitiveSpans >= 7)
      assert(new Set(report.frameProcesses).size > 1, 'cross-origin frame must actually run out of process')
      assert.equal(report.redFrames, 0, 'no sensitive red glyph frame, including dynamic control/shadow/SVG/OOPIF text')
      assert.equal(report.pixelsAfter.red, 0)
      assert(report.publicBeforeLoadFrames > 0, 'public content must paint before the response finishes')
      assert(report.publicTextBeforeLoadFrames > 0, 'approved public glyphs must paint before the response finishes')
      assert(report.publicDuringInferenceFrames > 0, 'images/public content must continue painting while inference waits')
      await gate.disable(contents); gate = undefined
      await until(async () => pixels(await contents.capturePage()).red > 100, 'disable restores original glyphs')
      // Exercise the real exported shortcut route and its default worker/asset
      // resolution, in addition to the explicitly injected delayed model above.
      await toggleRampartPreview(contents)
      await until(async () => {
        const p = pixels(await contents.capturePage())
        return p.red === 0 && p.green >= report.pixelsAfter.green * 0.95
      }, 'developer shortcut classifies private and public text')
      await contents.loadURL(url)
      await until(async () => {
        const p = pixels(await contents.capturePage())
        return p.red === 0 && p.green >= report.pixelsAfter.green * 0.95
      }, 'native shortcut policy survives navigation')
      await toggleRampartPreview(contents)
      await until(async () => pixels(await contents.capturePage()).red > 100, 'shortcut disables withholding')
      result.shortcutOptIn = { passed: true, persistedAcrossNavigation: true }
    } else assert(report.redFrames > 0, 'positive control proves private pixels are observable')
    window.destroy(); window = undefined
  }
  if (process.env.RAMPART_NATIVE_LIVE_SITES === '1') {
    result.liveSites = []
    for (const [index, liveUrl] of ['https://github.com/electron/electron',
      'https://en.wikipedia.org/wiki/Computer', 'https://github.com/electron/electron/issues'].entries()) {
      const contents = await createNativeTab()
      let busy = 0, lastResult = performance.now(), queryChecked = false, queryWithheld = false
      gate = new NativeTextPaintGateService({ classify: async texts => {
        busy++
        try {
          const decisions = await model.classify(texts)
          // Inspect the public query only, without retaining page text in evidence.
          texts.forEach((text, i) => {
            const start = text.indexOf('is:issue')
            if (start >= 0) {
              queryChecked = true
              queryWithheld ||= decisions[i].spans.some(span => span.start < start + 8 && span.end > start)
            }
          })
          return decisions
        } finally { busy--; lastResult = performance.now() }
      }, stop() {} })
      await gate.enable(contents)
      const started = performance.now()
      let frames = 0
      contents.beginFrameSubscription(false, () => { frames++ })
      const load = contents.loadURL(liveUrl)
      await load
      const loadedMs = performance.now() - started
      lastResult = performance.now()
      assert.equal(new URL(contents.getURL()).hostname, new URL(liveUrl).hostname)
      await until(() => (gate.metrics(contents)?.characters ?? 0) > 250 && busy === 0 &&
        performance.now() - lastResult > 600, 'live page visible text settles', 30000)
      const report = { url: liveUrl, loadMs: loadedMs, settledMs: performance.now() - started,
        frames, metrics: gate.metrics(contents) }
      result.liveSites.push(report)
      assert.equal(report.metrics.state, 'active')
      assert.equal(report.metrics.failures, 0)
      assert(report.metrics.characters > 250, 'real visible page text reached the model')
      const layout = await contents.executeJavaScript('({width:innerWidth,height:innerHeight,scrollY,bodyHeight:document.body.scrollHeight})')
      writeFileSync(join(dir, `native-live-${index}.png`), (await contents.capturePage()).resize(layout).toPNG())
      if (liveUrl.endsWith('/issues')) {
        report.query = { checked: queryChecked, withheld: queryWithheld }
        assert(queryChecked, 'painted GitHub issue query must reach the model')
        assert.equal(queryWithheld, false, 'public query must remain painted')
      }
      const beforeScroll = report.metrics.requests
      await contents.executeJavaScript('scrollTo(0,Math.min(900,document.body.scrollHeight-innerHeight));undefined')
      await until(() => busy === 0 && performance.now() - lastResult > 600,
        'newly visible live page text settles', 30000)
      report.afterScroll = gate.metrics(contents)
      assert.equal(report.afterScroll.failures, 0)
      assert(report.afterScroll.requests >= beforeScroll)
      writeFileSync(join(dir, `native-live-${index}-scrolled.png`), (await contents.capturePage()).resize(layout).toPNG())
      contents.endFrameSubscription()
      await gate.disable(contents); gate = undefined
      window.destroy(); window = undefined
    }
  }
  result.passed = true
}).catch(error => { result.error = error.stack }).finally(async () => {
  await gate?.stop().catch(() => {})
  model?.stop(); window?.destroy(); server?.close()
  writeFileSync(join(dir, 'result.json'), JSON.stringify(result, null, 2))
  app.exit(result.passed ? 0 : 1)
})
