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
  const r = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } })()`)
  const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 1 }, captureBeyondViewport: true })
  writeFileSync(join(outDir, `${name}.png`), Buffer.from(data, 'base64'))
}
async function waitFor(selector) {
  for (let i = 0; i < 60; i++) {
    if (await evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)) return
    await sleep(500)
  }
  throw new Error('timed out waiting for ' + selector)
}
async function escape() {
  const k = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }
  await send('Input.dispatchKeyEvent', { type: 'keyDown', ...k })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k })
  await sleep(500)
}

await send('Emulation.setDeviceMetricsOverride', { width: 560, height: 1800, deviceScaleFactor: 2, mobile: false })
await send('Page.navigate', { url: process.env.HARNESS_URL ?? 'http://localhost:5199/' })
await sleep(Number(process.env.LOAD_WAIT ?? 6000))
await waitFor('#composer .ProseMirror p')
await evaluate('document.fonts.ready.then(() => true)')

const log = []

// #602: what the normalizer returns, and what the transcript renders.
log.push('== #602 normalizeCodeFences output')
const fences = await evaluate('window.__fences')
for (const [id, text] of Object.entries(fences)) log.push(`  ${id}: ${JSON.stringify(text)}`)
log.push('== #602 rendered')
for (const id of Object.keys(fences)) {
  log.push(...(await evaluate(`(() => {
    const section = document.getElementById(${JSON.stringify(id)})
    const blocks = [...section.querySelectorAll('pre')].map((pre) => {
      const lang = pre.closest('[data-language]')?.getAttribute('data-language') ?? pre.querySelector('code')?.className.replace(/^language-/, '') ?? ''
      return '[' + (lang || 'no language') + '] ' + JSON.stringify(pre.innerText.trim())
    })
    return ['  ' + ${JSON.stringify(id)} + ': ' + blocks.length + ' code block(s)', ...blocks.map((b) => '    ' + b)]
  })()`)))
  await shot(`fence-${id}`, `#${id}`)
}
log.push('== #602 timing for a line of x```a spans (same input as the issue)', ...(await evaluate('window.__timing')).map((t) => '  ' + t))

// #603: click the link in the composer, then press Escape twice.
const state = () => evaluate(`(() => {
  const menu = document.querySelector('[data-chat-composer-link-menu]')
  const editor = document.activeElement?.closest('.ProseMirror')
  return 'link menu ' + (menu ? 'open' : 'closed')
    + ', focus in editor: ' + Boolean(editor)
    + ', approval card: ' + (document.querySelector('#composer [data-permission-approval-card]') ? 'shown' : 'gone')
    + ', replies: ' + JSON.stringify(window.__replies.map((r) => r.decision))
})()`)
// You'd be typing in the composer before clicking the link, so click into
// the editor's text first (the page needs focus for that in a headless run).
await send('Emulation.setFocusEmulationEnabled', { enabled: true })
const text = await evaluate(`(() => { const r = document.querySelector('#composer .ProseMirror p').getBoundingClientRect(); return { x: r.x + 8, y: r.y + r.height / 2 } })()`)
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: text.x, y: text.y, button: 'left', clickCount: 1 })
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: text.x, y: text.y, button: 'left', clickCount: 1 })
await sleep(300)
log.push('== #603 composer', `  before: ${await state()}`)
const link = await evaluate(`(() => { const r = document.querySelector('#composer [data-chat-composer-link]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: link.x, y: link.y })
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: link.x, y: link.y, button: 'left', clickCount: 1 })
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: link.x, y: link.y, button: 'left', clickCount: 1 })
await sleep(500)
log.push(`  clicked the link: ${await state()}`)
await shot('composer-menu-open', '#composer')
await escape()
log.push(`  first Escape: ${await state()}`)
await shot('composer-after-escape', '#composer')
await escape()
log.push(`  second Escape: ${await state()}`)
await shot('composer-after-second-escape', '#composer')

// A plain Escape in the composer, no menu open, on a fresh page.
await send('Page.reload')
await sleep(2000)
await waitFor('#composer .ProseMirror p')
const text2 = await evaluate(`(() => { const r = document.querySelector('#composer .ProseMirror p').getBoundingClientRect(); return { x: r.x + 8, y: r.y + r.height / 2 } })()`)
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: text2.x, y: text2.y, button: 'left', clickCount: 1 })
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: text2.x, y: text2.y, button: 'left', clickCount: 1 })
await sleep(300)
log.push('== #603 plain Escape in the composer, no menu', `  before: ${await state()}`)
await escape()
log.push(`  Escape: ${await state()}`)

writeFileSync(join(outDir, 'log.txt'), log.join('\n') + '\n')
console.log(log.join('\n'))
ws.close()
