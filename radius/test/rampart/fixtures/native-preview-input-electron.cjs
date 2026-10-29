/* eslint-disable @typescript-eslint/no-require-imports -- Visual preview regression using native keystrokes in Tart. */
/* global require, process, setTimeout, performance */
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createServer } = require('node:http')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
assert.match(execFileSync('/usr/sbin/sysctl', ['-n', 'hw.model'], { encoding: 'utf8' }), /^VirtualMac/)
const dir = process.env.RAMPART_TEST_DIR
const { RampartPreviewService } = require(join(dir, 'controller.cjs'))
app.setPath('userData', join(dir, 'profile'))
app.on('window-all-closed', () => {})
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const report = { passed: false, electron: process.versions.electron, cases: {} }
let window, server, service, blocked = false, requests = 0
const held = []
function release() { blocked = false; while (held.length) held.shift()() }
function redPixels(image) {
  const bytes = image.toBitmap(); let count = 0
  for (let i = 0; i < bytes.length; i += 4) if (bytes[i + 2] > 130 && bytes[i + 1] < 80 && bytes[i] < 80) count++
  return count
}
async function until(check, label) {
  const deadline = performance.now() + 10000
  while (performance.now() < deadline) { if (await check()) return; await delay(25) }
  throw Error('Timed out: ' + label)
}
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  server = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(`<!doctype html><style>body{margin:30px;background:white}input,textarea,[contenteditable]{display:block;width:440px;min-height:45px;margin:20px 0;border:1px solid #999;background:white;font:24px Arial;color:#dc0010;caret-color:black}</style>
      <input id="empty"><textarea id="approved">Public note</textarea>
      <input id="secret" value="fictional@example.net"><div id="editable" contenteditable>Public note</div>
      <input id="site-inert" inert="site-owned" value="fictional@example.net">`)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  window = new BrowserWindow({ show: false, width: 800, height: 650,
    webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } })
  const contents = window.webContents
  await contents.loadURL(`http://127.0.0.1:${server.address().port}/`)
  window.show(); contents.focus()
  // Hold classification delivery to inspect actual intermediate keypresses.
  // Fixed verdicts isolate editor behavior from model latency and accuracy.
  service = new RampartPreviewService({ classify: async texts => {
    requests++
    if (blocked) await new Promise(resolve => held.push(resolve))
    return texts.map(text => { const start = text.indexOf('fictional@example.net'); return {
      spans: start < 0 ? [] : [{ start, end: start + 'fictional@example.net'.length }],
    } })
  }, stop() {} })
  await service.toggle(contents)
  const state = id => contents.executeJavaScript(`(() => {
    const e = document.getElementById(${JSON.stringify(id)});
    return {focused:document.activeElement===e,inert:e.inert,value:e.value??e.textContent,fill:getComputedStyle(e).webkitTextFillColor};
  })()`)
  const rect = id => contents.executeJavaScript(`(() => {
    const r=document.getElementById(${JSON.stringify(id)}).getBoundingClientRect();
    return {x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)};
  })()`)
  for (const id of ['empty', 'approved', 'secret', 'editable']) {
    const bounds = await rect(id)
    if (id === 'secret') {
      contents.sendInputEvent({ type: 'mouseMove', x: bounds.x - 10, y: bounds.y + 15 })
      contents.sendInputEvent({ type: 'mouseMove', x: bounds.x + 30, y: bounds.y + 15 })
      await until(async () => { const s = await state(id); return !s.inert && s.fill !== 'rgba(0, 0, 0, 0)' }, 'Sensitive editor revealed')
    }
    contents.sendInputEvent({ type: 'mouseDown', x: bounds.x + 30, y: bounds.y + 15, button: 'left', clickCount: 1 })
    contents.sendInputEvent({ type: 'mouseUp', x: bounds.x + 30, y: bounds.y + 15, button: 'left', clickCount: 1 })
    await until(async () => (await state(id)).focused, 'Editor focused: ' + id)
    await contents.executeJavaScript(`(() => {
      const e=document.getElementById(${JSON.stringify(id)});
      if(e.setSelectionRange)e.setSelectionRange(e.value.length,e.value.length);
      else {const r=document.createRange();r.selectNodeContents(e);r.collapse(false);const s=getSelection();s.removeAllRanges();s.addRange(r);}
    })()`)
    const original = (await state(id)).value
    blocked = true
    const samples = []
    report.cases[id] = { samples }
    let typed = ''
    for (const character of ['a', 'b', 'c']) {
      contents.sendInputEvent({ type: 'keyDown', keyCode: character })
      contents.sendInputEvent({ type: 'char', keyCode: character })
      contents.sendInputEvent({ type: 'keyUp', keyCode: character })
      typed += character
      await until(() => held.length > 0, 'Edited verdict held')
      await delay(50)
      const image = await contents.capturePage(bounds)
      const current = await state(id)
      samples.push({ focused: current.focused, inert: current.inert, length: current.value.length, redPixels: redPixels(image) })
      writeFileSync(join(dir, `${id}-pending-${typed.length}.png`), image.toPNG())
      assert.equal(current.focused, true, id + ': pending mask retains keyboard focus')
      assert.equal(current.inert, false, id + ': active editor remains interactive')
      assert.equal(current.value, original + typed, id + ': every native keystroke arrives')
      assert.equal(redPixels(image), 0, id + ': pending glyphs stay concealed')
    }
    const before = requests
    release()
    await until(() => requests > before, 'Latest revision classified')
    await until(async () => id === 'secret' ? (await state(id)).fill === 'rgba(0, 0, 0, 0)' : (await state(id)).fill !== 'rgba(0, 0, 0, 0)', 'Latest verdict painted')
    assert.equal((await state(id)).focused, true, id + ': classification retains focus')
    report.cases[id].passed = true
  }
  await service.toggle(contents)
  assert.equal(await contents.executeJavaScript('document.getElementById("site-inert").getAttribute("inert")'), 'site-owned')
  assert.equal((await state('secret')).inert, false)
  report.passed = true
}).catch(error => { report.error = String(error.stack || error) }).finally(() => {
  release(); service?.stop(); window?.destroy(); server?.closeAllConnections(); server?.close()
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
})
