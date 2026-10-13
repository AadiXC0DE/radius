/* global require, process, performance, window, crypto, WebAssembly, Response, document, MutationObserver, requestAnimationFrame, CanvasRenderingContext2D */
/* eslint-disable @typescript-eslint/no-require-imports -- Electron CommonJS preload. */
const { ipcRenderer } = require('electron')
const events = []
let wasmMemory
const now = () => performance.timeOrigin + performance.now()
const mark = (name, start = now(), detail) => { events.push({ name, start, end: now(), detail }) }
window.startupProbe = { events, mark, now, send: report => ipcRenderer.send('startup:result', report) }
mark('preload')
for (const [target, key, name] of [[window, 'fetch', 'asset.fetch'], [crypto.subtle, 'digest', 'wasm.hash'],
  [Response.prototype, 'arrayBuffer', 'asset.body'],
  [WebAssembly, 'compile', 'wasm.compile'], [WebAssembly, 'instantiate', 'wasm.instantiate']]) {
  const original = target[key]
  target[key] = async function (...args) {
    const start = now(); const result = await original.apply(this, args); mark(name, start)
    if (name === 'wasm.instantiate') wasmMemory = result.exports.memory
    return result
  }
}
const cursors = new Map()
const invoke = async (method, request) => {
  const start = now()
  const result = await ipcRenderer.invoke('startup:terminal', method, request)
  mark('ipc.' + method, start)
  if (method === 'start' && result.success) cursors.set(result.snapshot.id, result.replayCursor)
  return result
}
const subscribe = (id, type, callback) => {
  const channel = 'browser-shell:terminal:' + type + ':' + id
  const handler = (_event, payload) => { mark('event.' + type); callback(payload) }
  ipcRenderer.on(channel, handler)
  ipcRenderer.send('startup:subscribe', channel, type === 'data' ? cursors.get(id) : undefined)
  if (type === 'data') cursors.delete(id)
  return () => { ipcRenderer.removeListener(channel, handler); ipcRenderer.send('startup:unsubscribe', channel) }
}
window.browserShell = { terminal: {
  ...Object.fromEntries(['start', 'write', 'resize', 'stop', 'stopSession', 'list', 'setOutputPaused'].map(method => [method, request => invoke(method, request)])),
  onData: (id, callback) => subscribe(id, 'data', callback), onState: (id, callback) => subscribe(id, 'state', callback),
} }
if (process.env.GHOSTTY_BENCH_PRODUCTION_PAGE === '1') {
  const started = now()
  let sent = false, mounted = false
  new MutationObserver(() => {
    if (!mounted && document.querySelector('.ghostty-terminal-canvas')) {
      mounted = true; mark('canvas.attached')
      requestAnimationFrame(() => mark('canvas.attached-frame'))
    }
  }).observe(document, { childList: true, subtree: true })
  const fillText = CanvasRenderingContext2D.prototype.fillText
  CanvasRenderingContext2D.prototype.fillText = function (...args) {
    fillText.apply(this, args)
    if (sent || !this.canvas.classList.contains('ghostty-terminal-canvas') || !String(args[0]).trim()) return
    sent = true; mark('canvas.output')
    requestAnimationFrame(() => window.startupProbe.send({ started, events, cycle: 0,
      wasmBytes: wasmMemory?.buffer.byteLength,
      canvasBytes: this.canvas.width * this.canvas.height * 4,
      jsHeapBytes: performance.memory?.usedJSHeapSize,
      evidence: { ...document.querySelector('[data-terminal-engine]')?.dataset },
    }))
  }
}
