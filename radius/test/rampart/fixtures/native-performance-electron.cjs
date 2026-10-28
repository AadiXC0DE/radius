/* eslint-disable @typescript-eslint/no-require-imports -- Owned Tart profiling fixture. */
/* global require, process, setTimeout, performance, Buffer */
const { app, BrowserWindow, screen, webContents } = require('electron')
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { execFileSync } = require('node:child_process')
assert.match(execFileSync('/usr/sbin/sysctl', ['-n', 'hw.model'], { encoding: 'utf8' }).trim(), /^VirtualMac/, 'Run profiling inside Tart')
const dir = process.env.RAMPART_TEST_DIR
const { NativeTextPaintGateService, RampartModelService } = require(join(dir, 'controller.cjs'))
app.setPath('userData', join(dir, 'profile'))
app.on('window-all-closed', () => {})
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const report = { passed: false, electron: process.versions.electron, runs: [], microbench: [] }
let window, server, gate, model, contents, tracing = false
const round = x => Math.round(x * 1000) / 1000
const stats = values => {
  const sorted = [...values].sort((a, b) => a - b)
  return { n: values.length, total: round(values.reduce((a, b) => a + b, 0)),
    p50: round(sorted[Math.floor(sorted.length * .5)] || 0), p95: round(sorted[Math.floor(sorted.length * .95)] || 0), max: round(sorted.at(-1) || 0) }
}
function pixels(image) {
  const bytes = image.toBitmap(); let red = 0, green = 0
  for (let i = 0; i < bytes.length; i += 4) {
    if (bytes[i + 2] > 130 && bytes[i + 1] < 80 && bytes[i] < 80) red++
    if (bytes[i + 1] > 90 && bytes[i + 2] < 80 && bytes[i] < 80) green++
  }
  return { red, green }
}
async function until(check, label, timeout = 30000) {
  const end = performance.now() + timeout
  while (performance.now() < end) { if (await check()) return; await delay(20) }
  throw Error('Timed out: ' + label)
}
const command = (method, args = {}) => contents.debugger.sendCommand(method, args)
const cpu = () => new Map(app.getAppMetrics().map(p => [p.pid, { type: p.type, name: p.name, time: p.cpu.cumulativeCPUUsage }]))
function cpuDelta(before) {
  const byType = {}
  for (const [pid, p] of cpu()) {
    const first = before.get(pid)
    if (!first || typeof first.time !== 'number' || typeof p.time !== 'number') continue
    const name = p.type === 'Utility' && p.name?.includes('Rampart') ? 'Rampart' : p.type
    byType[name] = round((byType[name] || 0) + (p.time - first.time) * 1000)
  }
  return byType
}
async function metrics() {
  return Object.fromEntries((await command('Performance.getMetrics')).metrics.map(m => [m.name, m.value]))
}
async function traceSummary() {
  const complete = new Promise(resolve => {
    const onMessage = (_event, method, params) => {
      if (method === 'Tracing.tracingComplete') { contents.debugger.removeListener('message', onMessage); resolve(params) }
    }
    contents.debugger.on('message', onMessage)
  })
  await command('Tracing.end')
  const { stream } = await complete
  const parts = []; let bytes = 0
  for (;;) {
    const data = await command('IO.read', { handle: stream, size: 1024 * 1024 })
    const part = data.base64Encoded ? Buffer.from(data.data, 'base64').toString('utf8') : data.data
    bytes += part.length; assert(bytes < 100 * 1024 * 1024, 'Bounded trace capture')
    parts.push(part)
    if (data.eof) break
  }
  await command('IO.close', { handle: stream }); tracing = false
  const events = JSON.parse(parts.join('')).traceEvents
  const rendererPid = contents.getOSProcessId()
  const thread = events.find(e => e.ph === 'M' && e.pid === rendererPid && e.name === 'thread_name' && e.args?.name === 'CrRendererMain')?.tid
  const durations = new Map()
  for (const e of events) {
    if (e.ph !== 'X' || !e.dur || e.pid !== rendererPid || e.tid !== thread) continue
    const values = durations.get(e.name) || []; values.push(e.dur / 1000); durations.set(e.name, values)
  }
  return { events: events.length, rendererThreadFound: thread !== undefined,
    // Event timings are inclusive and may nest; never sum this table as CPU.
    inclusive: Object.fromEntries([...durations].map(([name, values]) => [name, stats(values)]).sort((a, b) => b[1].total - a[1].total).slice(0, 35)) }
}
async function phase(action) {
  await command('Tracing.start', { categories: 'toplevel,blink,cc,devtools.timeline', transferMode: 'ReturnAsStream' }); tracing = true
  const before = await metrics(), beforeCPU = cpu(), start = performance.now()
  const extra = await action()
  const wallMs = performance.now() - start, after = await metrics(), cpuMs = cpuDelta(beforeCPU)
  const trace = await traceSummary()
  const delta = {}
  for (const k of ['TaskDuration', 'ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration', 'LayoutCount', 'RecalcStyleCount']) delta[k] = round((after[k] || 0) - (before[k] || 0))
  return { wallMs: round(wallMs), cpuMs, metrics: delta, trace, ...extra }
}
async function modelMicrobench() {
  const { Gate, createGateModel } = await import('@nationaldesignstudio/rampart-edge')
  const ort = require('onnxruntime-node')
  let calls = [], session
  const wrapped = { Tensor: ort.Tensor, InferenceSession: { create: async (bytes, options) => {
    session = await ort.InferenceSession.create(bytes, { ...options, intraOpNumThreads: 2, interOpNumThreads: 1, executionMode: 'sequential' })
    return { inputNames: session.inputNames, outputNames: session.outputNames, run: async feeds => {
      const start = performance.now(); const output = await session.run(feeds)
      calls.push({ tokens: feeds.input_ids.dims[1], ms: performance.now() - start }); return output
    } }
  } } }
  const started = performance.now()
  const classifier = new Gate(await createGateModel(wrapped, readFileSync(join(process.env.RAMPART_MODEL_DIR, 'onnx/model_q4.onnx')), readFileSync(join(process.env.RAMPART_MODEL_DIR, 'vocab.txt'), 'utf8'), { executionProviders: ['cpu'] }), undefined, { builtIn: false })
  report.microbenchInitMs = performance.now() - started
  for (const size of [40, 400, 4096]) {
    const text = 'Public information about the project and its current progress. '.repeat(80).slice(0, size)
    await classifier.check(text)
    for (let trial = 0; trial < 3; trial++) {
      calls = []; const start = performance.now(); await classifier.check(text)
      const totalMs = performance.now() - start
      report.microbench.push({ characters: text.length, trial, totalMs: round(totalMs),
        sessionRunMs: round(calls.reduce((n, c) => n + c.ms, 0)), windows: calls.length, windowTokens: calls.map(c => c.tokens) })
    }
  }
  await session.release()
}
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  report.display = screen.getPrimaryDisplay()
  report.machine = { cpus: require('node:os').cpus().length, memoryGiB: require('node:os').totalmem() / 1024 ** 3 }
  let pageKind = 'pii'
  server = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' })
    const rows = Array.from({ length: 300 }, (_, i) => `<tr><td class="public">Public row ${i}: this item is ready for review.</td><td class="${pageKind === 'pii' ? 'private' : 'public'}">${pageKind === 'pii' ? `fictional${i}@example.net` : `Public progress for row ${i} is available.`}</td></tr>`).join('')
    res.end(`<!doctype html><style>body{background:white;margin:20px;font:18px Arial}.public{color:#009b28}.private{color:#dc0010}table{border-collapse:collapse;width:1000px}td{height:34px;padding:0 10px;width:50%;border-bottom:1px solid #eee}</style><table>${rows}</table>`)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  await modelMicrobench()
  model = new RampartModelService({ workerPath: join(dir, 'rampart-model-worker.js'), modelDirectory: process.env.RAMPART_MODEL_DIR })
  let started = performance.now(); await model.classify([]); report.utilityStartupMs = round(performance.now() - started)
  await model.classify(['Public information for a project.'])
  const configs = [
    { mode: 'off', kind: 'pii' }, { mode: 'rampart', kind: 'pii' }, { mode: 'reduced', kind: 'pii' },
    { mode: 'oracle', kind: 'pii' }, { mode: 'off', kind: 'public' }, { mode: 'rampart', kind: 'public' },
  ]
  let generation = 0
  for (let trial = 0; trial < 3; trial++) {
    for (const config of trial % 2 ? [...configs].reverse() : configs) {
      pageKind = config.kind
      app.commandLine.appendSwitch('blink-settings', `prefersReducedMotion=${config.mode === 'reduced'}`)
      window = new BrowserWindow({ show: false, width: 1100, height: 850,
        webPreferences: { sandbox: true, contextIsolation: true, partition: `perf-${++generation}` },
        browserTabSessionWindow: { version: 3, tabs: [{ id: 'perf', url: 'about:blank' }], groups: [], activeTabId: 'perf' }, browserTabSessionOptions: { maxTabs: 1 } })
      await window.loadURL('data:text/html,<title>Owned rendering profile</title>')
      const [tab] = window.getBrowserTabs()
      window.setBrowserTabViewports([{ webContentsHandleId: tab.webContentsHandleId, bounds: { x: 0, y: 0, width: 1100, height: 800 }, visible: true }])
      contents = webContents.fromId(tab.webContentsHandleId); await contents.loadURL('about:blank'); window.showInactive()
      contents.debugger.attach('1.3'); await command('Performance.enable')
      const row = { ...config, trial, calls: [] }; report.runs.push(row)
      let busy = 0, lastResult = performance.now(), requested = 0
      if (config.mode !== 'off') {
        gate = new NativeTextPaintGateService({ classify: async texts => {
          busy++; const start = performance.now(); requested += texts.length
          try {
            // Controlled oracle only for this synthetic test, to isolate the
            // native paint/IPC path from model time. Never used in the product.
            const results = config.mode === 'oracle' ? texts.map(text => ({ spans: [...text.matchAll(/fictional\d+@example\.net/g)].map(m => ({ start: m.index, end: m.index + m[0].length })) })) : await model.classify(texts)
            row.calls.push({ sinceNavigationMs: round(start - started), ms: round(performance.now() - start), strings: texts.length,
              characters: texts.reduce((n, t) => n + t.length, 0), spans: results.reduce((n, r) => n + r.spans.length, 0) })
            return results
          } finally { busy--; lastResult = performance.now() }
        }, stop() {} })
        await gate.enable(contents)
      }
      started = performance.now()
      let frames = 0
      contents.beginFrameSubscription(false, image => {
        frames++; if (pixels(image).green > 50) row.firstPublicGlyphMs ??= round(performance.now() - started)
      })
      await contents.loadURL(`http://127.0.0.1:${server.address().port}/${generation}`)
      row.loadMs = round(performance.now() - started)
      await until(() => row.firstPublicGlyphMs !== undefined && busy === 0 && (config.mode === 'off' || requested > 0) && performance.now() - lastResult > 250, 'initial classification settles')
      row.settledMs = round(performance.now() - started); row.loadFrames = frames
      contents.endFrameSubscription()
      row.initialMetrics = gate?.metrics(contents)
      row.pixels = pixels(await contents.capturePage())
      assert(row.pixels.green > 50, 'Public text is visible')
      if (config.kind === 'pii') assert(config.mode === 'off' ? row.pixels.red > 50 : row.pixels.red === 0, 'Expected sensitive-glyph state')
      const before = (await contents.capturePage()).toBitmap(); await delay(150)
      row.staticFrame = before.equals((await contents.capturePage()).toBitmap())
      if (config.mode === 'reduced') assert(row.staticFrame, 'Native Reduced Motion produces a static cloud')
      const callsBeforeIdle = row.calls.length
      row.idle = await phase(async () => { await delay(1200); return {} })
      row.idle.modelCalls = row.calls.length - callsBeforeIdle
      row.scroll = await phase(async () => {
        const intervals = await contents.executeJavaScript(`new Promise(resolve => {let last=0,start=0;const intervals=[];function tick(t){if(!start)start=t;if(last)intervals.push(t-last);last=t;scrollTo(0,(t-start)*2);if(t-start<1400)requestAnimationFrame(tick);else resolve(intervals)}requestAnimationFrame(tick)})`)
        return { frameIntervalsMs: stats(intervals) }
      })
      await until(() => busy === 0 && performance.now() - lastResult > 250, 'scroll classification settles')
      row.finalMetrics = gate?.metrics(contents)
      if (gate) { assert.equal(row.finalMetrics.failures, 0); await gate.stop(); gate = undefined }
      contents.debugger.detach(); window.destroy(); window = undefined
      writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
    }
  }
  report.passed = true
}).catch(error => { report.error = String(error.stack || error) }).finally(async () => {
  if (tracing) { try { await command('Tracing.end') } catch { /* Preserve failure. */ } }
  try { await gate?.stop() } catch { /* Preserve failure. */ }
  model?.stop(); window?.destroy(); server?.closeAllConnections(); server?.close()
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
})
