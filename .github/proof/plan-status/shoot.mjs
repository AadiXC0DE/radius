// Usage: node shoot.mjs <label>   (Electron or Chrome must expose CDP on 9333)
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
  await sleep(200)
}
async function click(selector) {
  const r = await rect(selector)
  const x = r.x + r.width / 2
  const y = r.y + r.height / 2
  await mouseTo(x, y)
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  await sleep(200)
}

await send('Emulation.setDeviceMetricsOverride', { width: 560, height: 1800, deviceScaleFactor: 2, mobile: false })
await send('Page.navigate', { url: 'http://localhost:5199/' })
await sleep(Number(process.env.LOAD_WAIT ?? 6000))
await evaluate('document.fonts.ready.then(() => true)')

const cases = ['todos-codex', 'todos-snake', 'todos-enum', 'update-codex', 'update-enum', 'tool-todowrite', 'shared-todowrite']
// The icon in front of each todo row: lucide class name, or "spinner" for GradientSpinner.
const rowIcons = (id) => evaluate(`(() => [...document.querySelectorAll('#${id} .pb-1 > div')].map((row) => {
  const icon = row.firstElementChild
  const svg = icon.querySelector('svg.lucide')
  const name = svg ? [...svg.classList].find((c) => c.startsWith('lucide-')) : 'spinner'
  return name + (svg && svg.classList.contains('opacity-40') ? ' (faded)' : '') + ' ' + row.lastElementChild.textContent.trim()
}))()`)

const log = []
await mouseTo(555, 1795)
for (const id of cases) {
  await shot(`rest-${id}`, `#${id}`)
  log.push(`${id}: ${await evaluate(`document.querySelector('#${id}').textContent.trim()`)}`)
}
for (const id of ['todos-codex', 'todos-snake', 'todos-enum']) {
  await click(`#${id} button`)
  await mouseTo(555, 1795)
  await shot(`open-${id}`, `#${id}`)
  log.push(`${id} expanded rows:`, ...(await rowIcons(id)).map((row) => `  ${row}`))
}

log.push(`pill model: ${JSON.stringify(await evaluate('window.__pill'))}`)
log.push(`pill label: ${await evaluate(`document.querySelector('#pill [aria-label]').getAttribute('aria-label')`)}`)
await shot('rest-pill', '#pill')
const chip = await rect('#pill [aria-label]')
await mouseTo(chip.x + chip.width / 2, chip.y + chip.height / 2)
await sleep(300)
await shot('hover-pill', '#pill')
log.push('pill steps on hover:', ...(await evaluate(`[...document.querySelectorAll('#pill li')].map((li) => {
  const svg = li.querySelector('svg')
  return '  ' + [...svg.classList].find((c) => c.startsWith('lucide-')) + ' ' + li.textContent.trim() + ' | tooltip visible=' + (getComputedStyle(li.closest('[role=tooltip]')).visibility === 'visible')
})`)))

writeFileSync(join(outDir, 'log.txt'), log.join('\n') + '\n')
console.log(log.join('\n'))
ws.close()
