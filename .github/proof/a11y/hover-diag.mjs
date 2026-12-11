// Usage: node hover-diag.mjs <label>
// Hovers each block with animations running normally and logs the computed
// opacity of every element whose class mentions opacity, plus a screenshot.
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
const send = (method, params = {}) => {
  const id = nextId++
  ws.send(JSON.stringify({ id, method, params }))
  return new Promise((resolve, reject) =>
    pending.set(id, (msg) => (msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result))),
  )
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const evaluate = async (expression) => {
  const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.text + ' ' + expression)
  return res.result.value
}

await send('Emulation.setDeviceMetricsOverride', { width: 560, height: 1600, deviceScaleFactor: 2, mobile: false })
await send('Animation.enable')
await send('Animation.setPlaybackRate', { playbackRate: 1 })
await send('Page.navigate', { url: 'http://localhost:5199/' })
await sleep(Number(process.env.LOAD_WAIT ?? 4000))

const rect = (selector) =>
  evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } })()`)
const opacities = (selector) =>
  evaluate(`(() => [...document.querySelectorAll(${JSON.stringify(selector)} + ' [class*="opacity"]')]
    .map((el) => (el.getAttribute('class') || '').split(' ').filter((c) => c.includes('opacity') || c.startsWith('group')).join(' ') + ' => ' + getComputedStyle(el).opacity)
    .join(' || '))()`)

const out = []
const blocks = [
  ['#task-done', 0.85],
  ['#todos', 0.85],
  ['#ctl-plan', 0.2],
  ['#ctl-group', 0.3],
]
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 555, y: 1595 })
await sleep(400)
for (const [selector, dx] of blocks) {
  out.push(`${selector} rest:  ${await opacities(selector)}`)
  const r = await rect(selector)
  const target = selector === '#ctl-plan' ? await rect('#ctl-plan button') : r
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: target.x + target.width * dx, y: target.y + target.height / 2 })
  await sleep(600)
  out.push(`${selector} hover: ${await opacities(selector)}`)
  const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 1 } })
  writeFileSync(join(outDir, `live-hover-${selector.slice(1)}.png`), Buffer.from(data, 'base64'))
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 555, y: 1595 })
  await sleep(400)
}
// Keyboard focus, also with animations running: Tab from the top of the page
// and log the same opacities for each stop inside the cards.
await evaluate(`(() => { const start = document.createElement('div'); start.tabIndex = -1; document.body.prepend(start); start.focus(); return true })()`)
for (let i = 1; i <= 6; i += 1) {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
  await sleep(400)
  const id = await evaluate(`document.activeElement?.closest('[id]')?.id ?? 'body'`)
  if (!['task-done', 'task-cancelled', 'task-active', 'todos'].includes(id)) continue
  out.push(`#${id} focus: ${await opacities('#' + id)} | focus-visible=${await evaluate('document.activeElement.matches(":focus-visible")')}`)
  const r = await rect('#' + id)
  const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 1 } })
  writeFileSync(join(outDir, `live-focus-${id}.png`), Buffer.from(data, 'base64'))
}
writeFileSync(join(outDir, 'hover-diag.txt'), out.join('\n') + '\n')
console.log(out.join('\n'))
ws.close()
