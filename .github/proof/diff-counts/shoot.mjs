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
  const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 1 } })
  writeFileSync(join(outDir, `${name}.png`), Buffer.from(data, 'base64'))
}
async function key(name) {
  const keys = {
    Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
    Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
  }
  const k = keys[name]
  await send('Input.dispatchKeyEvent', { type: 'keyDown', ...k, nativeVirtualKeyCode: k.windowsVirtualKeyCode })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k.key, code: k.code, windowsVirtualKeyCode: k.windowsVirtualKeyCode, nativeVirtualKeyCode: k.windowsVirtualKeyCode })
  await sleep(250)
}

await send('Emulation.setDeviceMetricsOverride', { width: 500, height: 2200, deviceScaleFactor: 2, mobile: false })
await send('Accessibility.enable')
await send('Page.navigate', { url: 'http://localhost:5199/' })
await sleep(Number(process.env.LOAD_WAIT ?? 6000))
await evaluate('document.fonts.ready.then(() => true)')
// innerText on one line, rows joined with " / ".
// The rolling +N/-M counters keep every digit in the DOM; read their labels.
await evaluate(`window.flat = (el) => {
  const copy = el.cloneNode(true)
  copy.querySelectorAll('.chat-diff-stat-rolling-number').forEach((n) => n.replaceWith(n.getAttribute('aria-label')))
  document.body.appendChild(copy)
  const text = copy.innerText.split(String.fromCharCode(10)).filter(Boolean).join(' / ')
  copy.remove()
  return text
}`)
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 495, y: 2195 })

// Chromium's own accessibility node for the n-th toggle in a section.
async function axToggle(section, index) {
  const { root } = await send('DOM.getDocument', { depth: 0 })
  const { nodeIds } = await send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: `#${section} button[aria-expanded]` })
  const { node: dom } = await send('DOM.describeNode', { nodeId: nodeIds[index] })
  const { nodes } = await send('Accessibility.getFullAXTree')
  const node = nodes.find((candidate) => candidate.backendDOMNodeId === dom.backendNodeId)
  const expanded = node.properties?.find((p) => p.name === 'expanded')?.value.value
  const focused = node.properties?.find((p) => p.name === 'focused')?.value.value
  return `role=${node.role?.value} name="${node.name?.value}" expanded=${expanded} focused=${Boolean(focused)}`
}

const log = []
log.push(`counted by collectChatFileChanges: ${JSON.stringify(await evaluate('window.__files'))}`)
for (const id of ['transcript', 'summary']) {
  log.push(`== ${id}`, 'rows:', ...(await evaluate(`[...document.querySelector('#${id}').children].map((row) => '  | ' + flat(row))`)))
  await shot(`rest-${id}`, `#${id}`)
  // Open every disclosure from the keyboard, outermost first.
  for (let i = 0; i < 6; i++) {
    const opened = await evaluate(`(() => { const b = [...document.querySelectorAll('#${id} button[aria-expanded="false"]')][0]; if (!b) return false; b.focus(); return true })()`)
    if (!opened) break
    await key('Enter')
  }
  await evaluate('document.activeElement && document.activeElement.blur()')
  await sleep(300)
  log.push('opened:', ...(await evaluate(`[...document.querySelector('#${id}').children].map((row) => '  | ' + flat(row))`)))
  await shot(`open-${id}`, `#${id}`)
}

writeFileSync(join(outDir, 'log.txt'), log.join('\n') + '\n')
console.log(log.join('\n'))
ws.close()
