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
async function shot(name, selector) {
  const r = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: Math.min(r.height, 1200) } })()`)
  const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 1 }, captureBeyondViewport: true })
  writeFileSync(join(outDir, `${name}.png`), Buffer.from(data, 'base64'))
}
async function enter() {
  const k = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }
  await send('Input.dispatchKeyEvent', { type: 'keyDown', ...k, text: '\r' })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k })
  await sleep(400)
}
// Open the section's first disclosure from the keyboard.
async function open(id) {
  const found = await evaluate(`(() => { const b = document.querySelector('#${id} button[aria-expanded="false"]'); if (!b) return false; b.focus(); return true })()`)
  if (found) await enter()
  await evaluate('document.activeElement && document.activeElement.blur()')
  await sleep(200)
  return found
}

await send('Emulation.setDeviceMetricsOverride', { width: 500, height: 2400, deviceScaleFactor: 2, mobile: false })
await send('Page.navigate', { url: 'http://localhost:5199/' })
await sleep(Number(process.env.LOAD_WAIT ?? 6000))
await evaluate('document.fonts.ready.then(() => true)')
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 495, y: 2395 })

const log = []
const statuses = await evaluate(`[...document.querySelectorAll('section')].map((s) => s.id + '=' + s.dataset.status).join(' ')`)
log.push(`item status from IncrementalAgentProcessor / fixtures: ${statuses}`)

// 1. Plan steps: how far the step icons sit right of the row's own icon.
await open('plan')
log.push('== plan', ...(await evaluate(`(() => {
  const rowIcon = document.querySelector('#plan button svg').getBoundingClientRect()
  return [...document.querySelectorAll('#plan li')].map((li) => {
    const icon = li.querySelector('svg').getBoundingClientRect()
    return '  ' + li.textContent + ': step icon x - row icon x = ' + Math.round(icon.left - rowIcon.left) + 'px'
  })
})()`)))
await shot('plan', '#plan')

// 2. Stopped commands: what their shell panel says.
for (const id of ['stopped', 'abandoned']) {
  await open(id)
  log.push(`== ${id}`, `  row: ${await evaluate(`document.querySelector('#${id} button')?.textContent ?? 'no row'`)}`,
    `  panel status: ${await evaluate(`document.querySelector('#${id} [data-streaming-style-part="interleaved-command-status"]')?.textContent ?? 'no panel'`)}`)
  await shot(id, `#${id}`)
}

// 3. A 20,000-line log: how much of it is mounted and how tall the panel gets.
await open('log')
log.push('== log', ...(await evaluate(`(() => {
  const panel = document.querySelector('#log [data-streaming-style-part="interleaved-command-shell"]')
  const pre = panel.querySelector('pre')
  const more = [...panel.querySelectorAll('button')].find((b) => b.textContent.startsWith('Show full output'))
  return [
    '  panel height: ' + Math.round(panel.getBoundingClientRect().height) + 'px',
    '  output lines mounted: ' + pre.textContent.split(String.fromCharCode(10)).length + ' of 20002',
    '  scrolls inside: ' + (pre.scrollHeight > pre.clientHeight),
    '  show full output button: ' + (more ? more.textContent : 'none'),
  ]
})()`)))
await shot('log', '#log')

// 4. Expanded task: is the long tool line cut off?
await open('task')
log.push('== task', ...(await evaluate(`(() => {
  const line = [...document.querySelectorAll('#task div')].filter((d) => d.textContent.startsWith('Ran pnpm exec')).pop()
  const style = getComputedStyle(line)
  const lineHeight = parseFloat(style.lineHeight)
  return [
    '  text-overflow: ' + style.textOverflow + ', white-space: ' + style.whiteSpace,
    '  lines shown: ' + Math.round(line.getBoundingClientRect().height / lineHeight),
    '  clipped: ' + (line.scrollWidth > line.clientWidth),
  ]
})()`)))
await shot('task', '#task')

writeFileSync(join(outDir, 'log.txt'), log.join('\n') + '\n')
console.log(log.join('\n'))
ws.close()
