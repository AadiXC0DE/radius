// Usage: node shoot.mjs <label>   (Chrome must be running with --remote-debugging-port=9333)
import { writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const label = process.argv[2]
const outDir = join(process.env.PROOF_OUT ?? dirname(fileURLToPath(import.meta.url)), label)
mkdirSync(outDir, { recursive: true })

const targets = await (await fetch('http://127.0.0.1:9333/json/list')).json()
const page = targets.find((t) => t.type === 'page')
const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
let nextId = 1
const pending = new Map()
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data)
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg)
    pending.delete(msg.id)
  }
})
function send(method, params = {}) {
  const id = nextId++
  ws.send(JSON.stringify({ id, method, params }))
  return new Promise((resolve, reject) =>
    pending.set(id, (msg) => (msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result))),
  )
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function evaluate(expression) {
  const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.text + ' ' + expression)
  return res.result.value
}

await send('Emulation.setDeviceMetricsOverride', { width: 400, height: 900, deviceScaleFactor: 2, mobile: false })
if (process.env.FREEZE) { await send('Animation.enable'); await send('Animation.setPlaybackRate', { playbackRate: 0 }) }
await send('Page.navigate', { url: 'http://localhost:5199/' })
await sleep(4000)
await evaluate('document.fonts.ready.then(() => true)')


async function rect(selector) {
  return evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } })()`)
}
async function shot(name, selector) {
  const r = await rect(selector)
  const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 1 } })
  writeFileSync(join(outDir, `${name}.png`), Buffer.from(data, 'base64'))
}
async function mouseTo(x, y) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await sleep(150)
}
async function hover(selector, dx = 0.85, dy = 0.5) {
  const r = await rect(selector)
  await mouseTo(r.x + r.width * dx, r.y + r.height * dy)
}
async function click(selector) {
  const r = await rect(selector)
  const x = r.x + r.width / 2
  const y = r.y + r.height / 2
  await mouseTo(x, y)
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  await sleep(150)
}
async function key(keyName, code, keyCode, text) {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: keyName, code, windowsVirtualKeyCode: keyCode, ...(text ? { text } : {}) })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: keyName, code, windowsVirtualKeyCode: keyCode })
  await sleep(150)
}
const cards = ['#task-done', '#task-cancelled', '#task-active', '#terminal', '#todos']
const activeInfo = () => evaluate(`(() => { const a = document.activeElement; return a && a !== document.body ? (a.closest('[id]')?.id + ' | ' + a.tagName + ' | ' + (a.getAttribute('aria-label') ?? a.textContent.trim()) + ' | expanded=' + a.getAttribute('aria-expanded')) : 'body' })()`)


const out = []
const visible = () => evaluate("document.querySelector('#terminal').textContent.includes('line 5')")
await evaluate("document.querySelector('#terminal button').focus(); true")
await key("Enter", "Enter", 13, String.fromCharCode(13)); out.push("header Enter -> " + await activeInfo())
await key("Tab", "Tab", 9); out.push("Tab -> " + await activeInfo())
await key("Enter", "Enter", 13, String.fromCharCode(13)); out.push("Enter on +N -> line 5 visible: " + await visible())
out.push("focus now: " + await activeInfo())
await key("Tab", "Tab", 9); out.push("Tab -> " + await activeInfo())
await key(" ", "Space", 32, " "); out.push("Space -> " + await activeInfo() + " | line 5 visible: " + await visible())
await key(" ", "Space", 32, " "); out.push("Space -> " + await activeInfo() + " | line 5 visible: " + await visible())
console.log(out.join(String.fromCharCode(10))); ws.close()
