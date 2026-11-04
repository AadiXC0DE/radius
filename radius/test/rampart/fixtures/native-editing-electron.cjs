/* eslint-disable @typescript-eslint/no-require-imports -- Native editing regression in Tart. */
/* global require, process, setTimeout, performance */
const { app, BrowserWindow, screen } = require('electron')
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { execFileSync } = require('node:child_process')
assert.match(execFileSync('/usr/sbin/sysctl', ['-n', 'hw.model'], { encoding: 'utf8' }).trim(), /^VirtualMac/, 'Run native tests inside Tart')
const dir = process.env.RAMPART_TEST_DIR
const { NativeTextPaintGateService, RampartModelService } = require(join(dir, 'controller.cjs'))
app.setPath('userData', join(dir, 'profile'))
app.on('window-all-closed', () => {})
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const report = { passed: false, electron: process.versions.electron, cases: {}, inference: [] }
let window, server, gate, model, contents, blocked = false
const held = []
function pixels(image) {
  const bytes = image.toBitmap(); let red = 0, green = 0, ink = 0
  for (let i = 0; i < bytes.length; i += 4) {
    const b = bytes[i], g = bytes[i + 1], r = bytes[i + 2]
    if (r > 130 && g < 80 && b < 80) red++
    if (g > 100 && r < 80 && b < 100) green++
    if (r < 210 && Math.abs(r - g) < 4 && Math.abs(g - b) < 4) ink++
  }
  return { red, green, ink }
}
async function until(check, label, timeout = 15000) {
  const end = performance.now() + timeout
  while (performance.now() < end) { if (await check()) return; await delay(20) }
  throw Error('Timed out: ' + label)
}
function release() { blocked = false; while (held.length) held.shift()() }
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  const display = screen.getPrimaryDisplay()
  report.display = { bounds: display.bounds, scaleFactor: display.scaleFactor, frequency: display.displayFrequency }
  const draft = '<span id="pub">Public before </span><span id="secret" style="color:#dc0010">fictional@example.net</span><span id="tail"> public after.</span>'
  const markup = `<!doctype html><style>body{margin:24px;background:white;color:#009b28;font:24px Arial}p{margin:24px 0}</style>
    <p id="toolbar">Public toolbar and navigation</p><p id="draft" contenteditable>${draft}</p>`
  server = createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(markup) })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}/`
  model = new RampartModelService({ workerPath: join(dir, 'rampart-model-worker.js'), modelDirectory: process.env.RAMPART_MODEL_DIR })
  await model.classify([])
  const windowOptions = { show: false, x: display.bounds.x + 20, y: display.bounds.y + 20,
    width: 1100, height: 600, webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } }
  window = new BrowserWindow(windowOptions)
  contents = window.webContents
  await contents.loadURL('about:blank'); window.showInactive()
  gate = new NativeTextPaintGateService({ classify: async texts => {
    const started = performance.now()
    const results = await model.classify(texts)
    report.inference.push({ ms: performance.now() - started, lengths: texts.map(text => text.length),
      spans: results.map(result => result.spans.map(({ start, end }) => ({ start, end }))) })
    // Hold delivery, not inference: this makes the intermediate paint contract
    // deterministic without relying on the host/guest's model or IPC speed.
    if (blocked) await new Promise(resolve => held.push(resolve))
    return results
  }, stop() {} })
  await gate.enable(contents)
  await contents.loadURL(url)
  const rect = selector => contents.executeJavaScript(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return {x:Math.floor(r.x)-2,y:Math.floor(r.y)-2,width:Math.ceil(r.right)-Math.floor(r.x)+4,height:Math.ceil(r.bottom)-Math.floor(r.y)+4} })()`)
  const capture = async selector => contents.capturePage(await rect(selector))
  const shot = async (name, selector = '#draft') => {
    const image = await capture(selector); writeFileSync(join(dir, name + '.png'), image.toPNG()); return pixels(image)
  }
  const settled = async () => until(async () => {
    const pub = pixels(await capture('#pub')), secret = pixels(await capture('#secret'))
    return pub.green > 100 && secret.ink > 40 && secret.red === 0
  }, 'Draft has public text and concealed email')
  const finishHeld = async () => {
    const accepted = gate.metrics(contents).requests
    release()
    await until(() => gate.metrics(contents).requests > accepted, 'New verdict accepted by native gate')
    await delay(150)
  }
  const append = suffix => contents.executeJavaScript(`document.querySelector('#tail').firstChild.appendData(${JSON.stringify(suffix)});undefined`)
  const caretAtEnd = () => contents.executeJavaScript(`(() => {const e=document.querySelector('#draft');e.focus();
    const r=document.createRange();r.selectNodeContents(e);r.collapse(false);const s=getSelection();s.removeAllRanges();s.addRange(r)})()`)
  await settled(); await delay(200)
  report.cases.baseline = await shot('editing-before')

  // Full-motion frames: both old public glyphs and ink must survive a pending
  // native keystroke, including a wait longer than the region expiry timeout.
  await caretAtEnd()
  const publicRect = await rect('#pub'), secretRect = await rect('#secret')
  const viewport = await contents.executeJavaScript('({width:innerWidth,height:innerHeight})')
  const frames = []
  contents.beginFrameSubscription(false, image => {
    const cssImage = image.resize(viewport)
    frames.push({ public: pixels(cssImage.crop(publicRect)), secret: pixels(cssImage.crop(secretRect)) })
  })
  blocked = true
  contents.sendInputEvent({ type: 'char', keyCode: '!' })
  await until(() => held.length === 1, 'Edited revision held')
  await delay(500)
  report.cases.pending = await shot('editing-pending')
  assert(report.cases.pending.green > 300, 'Pending edit preserves previous public glyphs')
  assert(report.cases.pending.ink > 40, 'Pending edit preserves previous particles')
  assert.equal(report.cases.pending.red, 0, 'Pending edit does not reveal private glyphs')
  await finishHeld(); await settled(); await delay(180)
  contents.endFrameSubscription()
  report.cases.motionFrames = { count: frames.length,
    publicMissing: frames.filter(frame => frame.public.green < 100).length,
    inkMissing: frames.filter(frame => frame.secret.ink < 40).length,
    privateVisible: frames.filter(frame => frame.secret.red > 0).length }
  assert(frames.length >= 4, 'Inspect frames across the edit, not just eventual recovery')
  assert.equal(report.cases.motionFrames.publicMissing, 0)
  assert.equal(report.cases.motionFrames.inkMissing, 0)
  assert.equal(report.cases.motionFrames.privateVisible, 0)

  // Reduced Motion removes drift for an exact particle-pattern comparison.
  // The same sensitive span must keep its seed through an uncached revision
  // and an exact-cache-hit backspace, independently of request IDs.
  // CDP emulated media only overrides CSS queries, not Settings consumed by
  // native InkFor. Set the actual Blink preference in a fresh renderer.
  await gate.disable(contents); window.destroy()
  app.commandLine.appendSwitch('blink-settings', 'prefersReducedMotion=true')
  window = new BrowserWindow({ ...windowOptions,
    webPreferences: { ...windowOptions.webPreferences, partition: 'editing-reduced-motion' } })
  contents = window.webContents
  await contents.loadURL('about:blank'); window.showInactive()
  await gate.enable(contents); await contents.loadURL(url)
  assert.equal(await contents.executeJavaScript("matchMedia('(prefers-reduced-motion: reduce)').matches"), true)
  await settled(); await caretAtEnd()
  await delay(150)
  const beforeImage = await capture('#secret'), before = beforeImage.toBitmap()
  writeFileSync(join(dir, 'editing-cloud-before.png'), beforeImage.toPNG())
  const sameCloud = async label => {
    const image = await capture('#secret')
    writeFileSync(join(dir, `editing-cloud-${label}.png`), image.toPNG())
    assert(image.toBitmap().equals(before), `${label}: unchanged span keeps the same particle pattern`)
  }
  blocked = true
  contents.sendInputEvent({ type: 'char', keyCode: '?' })
  await until(() => held.length === 1, 'Second revision held')
  await sameCloud('pending')
  await finishHeld()
  await sameCloud('resolved')
  contents.sendInputEvent({ type: 'keyDown', keyCode: 'Backspace' })
  contents.sendInputEvent({ type: 'keyUp', keyCode: 'Backspace' })
  await delay(150)
  await sameCloud('cached')
  report.cases.stableCloud = await shot('editing-stable-cloud')

  // A stale reply may populate the cache but cannot paint that revision while
  // a newer revision is pending. The replacement includes new private text.
  await contents.executeJavaScript('document.activeElement.blur();getSelection().removeAllRanges()')
  const stableDraftRect = await rect('#draft')
  const stableDraftImage = await contents.capturePage(stableDraftRect), stableDraft = stableDraftImage.toBitmap()
  writeFileSync(join(dir, 'editing-rapid-before.png'), stableDraftImage.toPNG())
  blocked = true
  await append(' more public text')
  await until(() => held.length === 1, 'First rapid edit held')
  await append(' newly-private@example.org')
  await delay(60)
  held.shift()()
  await until(() => held.length === 1, 'Newer rapid edit held after old reply')
  const rapidPendingImage = await capture('#draft')
  writeFileSync(join(dir, 'editing-rapid-pending.png'), rapidPendingImage.toPNG())
  // Appending text can wrap into an extra (still withheld) line. Layout remains
  // live, so compare the same pixels rather than buffers of different heights.
  const retainedArea = await contents.capturePage(stableDraftRect)
  report.cases.rapidPending = { beforeSize: stableDraftImage.getSize(), pendingSize: rapidPendingImage.getSize(),
    changedBytes: retainedArea.toBitmap().reduce((count, byte, index) => count + (byte !== stableDraft[index] ? 1 : 0), 0), ...pixels(rapidPendingImage) }
  assert(retainedArea.toBitmap().equals(stableDraft), 'Stale reply cannot replace the previous safe drawing')
  assert.deepEqual(pixels(rapidPendingImage), pixels(stableDraftImage), 'Newly laid-out space contains no unapproved text')
  await finishHeld(); await settled(); await delay(150)
  report.cases.rapidEdits = await shot('editing-rapid-edits')
  assert.equal(report.cases.rapidEdits.red, 0)
  const newPrivateRects = await contents.executeJavaScript(`(() => {
    const node=document.querySelector('#tail').firstChild, value='newly-private@example.org';
    const range=document.createRange();range.setStart(node,node.data.indexOf(value));range.setEnd(node,node.data.indexOf(value)+value.length);
    return Array.from(range.getClientRects(),r=>({x:Math.ceil(r.x),y:Math.ceil(r.y),width:Math.floor(r.width),height:Math.floor(r.height)}));
  })()`)
  assert(newPrivateRects.length > 0)
  // A wrapped range's bounding box also contains approved public neighbors on
  // the preceding line. Inspect each glyph fragment instead of that union.
  const newPrivateSamples = await Promise.all(newPrivateRects.map(async area => pixels(await contents.capturePage(area))))
  report.cases.newPrivateText = newPrivateSamples.reduce((total, sample) => ({
    red: total.red + sample.red, green: total.green + sample.green, ink: total.ink + sample.ink,
  }), { red: 0, green: 0, ink: 0 })
  assert.equal(report.cases.newPrivateText.green, 0, 'New private text cannot inherit the old public approval')
  assert(report.cases.newPrivateText.ink > 40)

  // A prior hovered frame must never become the fallback. Start a clean
  // document to establish the exact baseline and remove the extra email.
  await contents.loadURL(url); await settled(); await delay(150)
  const secret = await rect('#secret')
  contents.sendInputEvent({ type: 'mouseMove', x: secret.x - 15, y: secret.y + 10 })
  await delay(25)
  contents.sendInputEvent({ type: 'mouseMove', x: secret.x + 8, y: secret.y + 10 })
  await until(async () => pixels(await capture('#secret')).red > 100, 'Trusted hover reveals the email')
  blocked = true
  await append('!')
  await until(() => held.length === 1, 'Edit during hover held')
  report.cases.hoverPending = await shot('editing-hover-pending')
  assert.equal(report.cases.hoverPending.red, 0, 'Retained frame never includes hovered private text')
  assert(report.cases.hoverPending.green > 300 && report.cases.hoverPending.ink > 40)
  contents.sendInputEvent({ type: 'mouseMove', x: secret.x + 10, y: secret.y + 10 })
  await delay(100)
  assert.equal(pixels(await capture('#secret')).red, 0, 'Movement cannot reveal the pending revision')
  await finishHeld(); await settled()
  assert.equal(pixels(await capture('#secret')).red, 0, 'Settling does not reveal without fresh input')
  contents.sendInputEvent({ type: 'mouseMove', x: secret.x + 12, y: secret.y + 10 })
  await until(async () => pixels(await capture('#secret')).red > 100, 'Fresh movement reveals the settled revision without leaving')
  report.cases.hoverNewRevision = await shot('editing-hover-new-revision')
  contents.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 })

  // Replacing DOM nodes must not inherit their detached predecessors' records.
  blocked = true
  await contents.executeJavaScript(`document.querySelector('#draft').innerHTML='<span id="replacement" style="color:#dc0010">replacement@example.org</span>';undefined`)
  await until(() => held.length === 1, 'Replacement node held')
  report.cases.replacedNode = await shot('editing-replaced-node')
  assert.equal(report.cases.replacedNode.green, 0)
  assert.equal(report.cases.replacedNode.red, 0)
  assert.equal(report.cases.replacedNode.ink, 0)
  assert(pixels(await capture('#toolbar')).green > 100, 'Unrelated public text keeps painting')
  await finishHeld()
  assert.equal(pixels(await capture('#replacement')).red, 0)
  report.metrics = gate.metrics(contents)
  report.passed = true
}).catch(async error => {
  report.error = String(error.stack || error)
  if (contents && !contents.isDestroyed()) {
    try { writeFileSync(join(dir, 'editing-failure.png'), (await contents.capturePage()).toPNG()) } catch { /* Preserve original failure. */ }
  }
}).finally(async () => {
  release()
  try { contents?.endFrameSubscription(); await gate?.stop() } catch { /* Preserve original failure. */ }
  model?.stop(); window?.destroy(); server?.closeAllConnections(); server?.close()
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
})
