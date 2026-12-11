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

await send('Emulation.setDeviceMetricsOverride', { width: 560, height: 1400, deviceScaleFactor: 2, mobile: false })
await send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {})
if (process.env.FREEZE) { await send('Animation.enable'); await send('Animation.setPlaybackRate', { playbackRate: 0 }) }
await send('Page.navigate', { url: 'http://localhost:5199/' })
await sleep(Number(process.env.LOAD_WAIT ?? 4000))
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
  await sleep(Number(process.env.HOVER_WAIT ?? 0))
  if (process.env.HOVER_DEBUG) {
    const info = await evaluate(`(() => {
      const card = document.querySelector(${JSON.stringify(selector)})
      const hovered = [...card.querySelectorAll('*')].filter((el) => el.matches(':hover')).length
      const slot = card.querySelector('.grid')
      const parts = slot ? [...slot.children].map((el) => el.tagName + ' opacity=' + getComputedStyle(el).opacity).join(', ') : 'no grid slot'
      return 'hover(hover)=' + matchMedia('(hover: hover)').matches + ' any-hover=' + matchMedia('(any-hover: hover)').matches + ' pointer:fine=' + matchMedia('(pointer: fine)').matches + ' | :hover elements in card=' + hovered + ' | slot: ' + parts
    })()`)
    hoverLog.push(`${selector}: ${info}`)
  }
}
const hoverLog = []
// Hover and focus visuals are checked live in hover-diag.mjs. Freezing the
// animation clock leaves :hover / :focus-visible styles stale in Electron on
// macOS, so skip those screenshots in the frozen pass.
const liveShot = (...args) => (process.env.FREEZE ? Promise.resolve() : shot(...args))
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

const log = []
await mouseTo(555, 1395)
for (const c of cards) await shot(`rest-${c.slice(1)}`, c)
await shot('rest-edit-toolbar', '#edit-toolbar')

// Accessibility tree as Chromium exposes it (what VoiceOver reads).
await send('Accessibility.enable')
const { nodes } = await send('Accessibility.getFullAXTree')
const ax = []
for (const n of nodes) {
  if (n.ignored || n.role?.value !== 'button') continue
  const expanded = n.properties?.find((p) => p.name === 'expanded')?.value?.value
  const focusable = n.properties?.find((p) => p.name === 'focusable')?.value?.value
  const disabled = n.properties?.find((p) => p.name === 'disabled')?.value?.value
  ax.push(`button "${n.name?.value ?? ''}"${expanded === undefined ? '' : ' expanded=' + expanded}${focusable ? ' focusable' : ''}${disabled ? ' disabled' : ''}`)
}
writeFileSync(join(outDir, 'ax-buttons.txt'), ax.join('\n') + '\n')
log.push('--- accessibility tree buttons ---', ...ax, '---')
for (const c of cards) {
  await hover(c)
  await liveShot(`hover-${c.slice(1)}`, c)
}
await mouseTo(555, 1395)

// Keyboard: walk the tab order from the top of the page and screenshot each stop.
await evaluate(`(() => { const start = document.createElement('div'); start.tabIndex = -1; document.body.prepend(start); start.focus(); return true })()`)
for (let i = 1; i <= 12; i += 1) {
  await key('Tab', 'Tab', 9)
  const info = await activeInfo()
  log.push(`tab ${i}: ${info}`)
  if (info === 'body') break
  const id = info.split(' | ')[0]
  await liveShot(`tab${i}-${id}`, `#${id}`)
}

// Keyboard expand: focus each card's first toggle and press Enter, then Space.
await evaluate('document.activeElement?.blur(); true')
for (const c of cards) {
  const focused = await evaluate(`(() => { const b = document.querySelector('${c} button'); if (!b) return false; b.focus(); return true })()`)
  if (!focused) { log.push(`${c}: no button`); continue }
  await key('Enter', 'Enter', 13, '\r')
  log.push(`${c} after Enter: ${await activeInfo()}`)
  await liveShot(`kbd-enter-${c.slice(1)}`, c)
  await key(' ', 'Space', 32, ' ')
  log.push(`${c} after Space: ${await activeInfo()}`)
}
await evaluate('document.activeElement?.blur(); true')

// Mouse-expanded states, at rest and hovered.
await click('#task-done header > div > *:first-child')
await click('#terminal button')
await click('#todos .cursor-pointer')
await mouseTo(555, 1395)
for (const c of ['#task-done', '#terminal', '#todos']) await shot(`open-rest-${c.slice(1)}`, c)
for (const c of ['#task-done', '#terminal', '#todos']) {
  await hover(c)
  await liveShot(`open-hover-${c.slice(1)}`, c)
}

if (hoverLog.length) log.push('--- hover diagnostics ---', ...hoverLog)
writeFileSync(join(outDir, 'log.txt'), log.join('\n') + '\n')
console.log(log.join('\n'))
ws.close()
