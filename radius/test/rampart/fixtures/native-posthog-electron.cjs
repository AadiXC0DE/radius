/* eslint-disable @typescript-eslint/no-require-imports -- Owned native rendering fixture. */
/* global require, process, setTimeout, performance */
const { app, BrowserWindow, screen } = require('electron')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
assert.match(execFileSync('/usr/sbin/sysctl', ['-n', 'hw.model'], { encoding: 'utf8' }).trim(), /^VirtualMac/, 'Run native tests inside Tart')
const dir = process.env.RAMPART_TEST_DIR
const { NativeTextPaintGateService, RampartModelService } = require(join(dir, 'controller.cjs'))
app.setPath('userData', join(dir, 'profile'))
app.on('window-all-closed', () => {})
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const report = { passed: false, electron: process.versions.electron, cases: {} }
let model, gate, window
const secret = '<span id="secret">fictional@example.net</span>'
const row = `<table><tbody><tr><td><span><span class="person"><a href="#person"><span class="flex"><span class="avatar"></span>${secret}</span></a></span></span></td></tr></tbody></table>`
const base = `body{margin:40px;background:white;color:#009b28;font:30px Arial}#secret{color:#dc0010}table{border-collapse:collapse}tr{position:relative}td{overflow:hidden;text-overflow:ellipsis;padding:8px}a{color:inherit;text-decoration:none}.flex{display:flex;align-items:center}.avatar{width:24px;height:24px;flex-shrink:0;margin-right:8px;background:#eee;border-radius:50%}.person #secret{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}`
function pixels(image) {
  const data = image.toBitmap(); let red = 0, green = 0
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 2] > 130 && data[i + 1] < 80 && data[i] < 80) red++
    if (data[i + 1] > 100 && data[i + 2] < 85 && data[i] < 100) green++
  }
  return { red, green }
}
async function until(check, label) {
  const deadline = performance.now() + 5000
  while (performance.now() < deadline) { if (await check()) return; await delay(30) }
  throw Error('Timed out: ' + label)
}
async function run(name, enabled, html, css, exercise) {
  const result = report.cases[name] = { passed: false, enabled, crashes: [] }
  try {
    const display = screen.getPrimaryDisplay()
    window = new BrowserWindow({ show: false, x: display.bounds.x + 20, y: display.bounds.y + 20,
      width: 1000, height: 760, webPreferences: { sandbox: true, backgroundThrottling: false } })
    const contents = window.webContents
    contents.on('render-process-gone', (_event, details) => result.crashes.push({ reason: details.reason, exitCode: details.exitCode }))
    contents.debugger.attach('1.3')
    if (enabled) await gate.enable(contents)
    await contents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><style>${base}${css}</style><p>Public page remains visible</p>${html}`))
    window.showInactive()
    await until(async () => pixels(await contents.capturePage()).green > 50, 'public text classified')
    const pointer = (type, x, y, button = 'none', buttons = 0) => contents.debugger.sendCommand('Input.dispatchMouseEvent', { type, x: Math.round(x), y: Math.round(y), button, buttons, clickCount: type === 'mouseMoved' ? 0 : 1 })
    await Promise.race([
      exercise({ contents, result, pointer }),
      new Promise((_, reject) => contents.once('render-process-gone', () => reject(Error('Renderer crashed during interaction')))),
      delay(12000).then(() => { throw Error('Interaction timed out') }),
    ])
    assert.equal(result.crashes.length, 0, 'CSS interaction must not crash the renderer')
    result.passed = true
  } catch (error) { result.error = String(error.stack || error) }
  finally {
    try { if (window && !window.isDestroyed()) { await gate.disable(window.webContents); window.destroy() } } catch { /* Preserve evidence. */ }
    window = null
    writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  }
}
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  model = new RampartModelService({ workerPath: join(dir, 'rampart-model-worker.js'), modelDirectory: process.env.RAMPART_MODEL_DIR })
  await model.classify([])
  gate = new NativeTextPaintGateService({ classify: texts => model.classify(texts), stop() {} })
  for (const [name, css] of [
    ['flex-row', ''],
    ['ellipsis-row', '.flex{width:240px}'],
    ['positioned-flex-row', '.person{position:relative}'],
    ['stacking-row', 'tr{z-index:0}'],
    ['compact-stacking-row', 'body{font:13px/20.42px Arial}tr{z-index:0}'],
    ['hover-background-row', 'body{font:13px/20.42px Arial}tr{z-index:0}tr:hover{background:#eee}'],
    ['contained-row', 'table{contain:paint}tr{z-index:0}'],
    ['posthog-transparent-shadows', '.scrollshadows{position:relative}.scrollshadows::before,.scrollshadows::after{content:"";position:absolute;inset:0;pointer-events:none;z-index:8;box-shadow:0 0 0 0 #0000 inset,0 0 0 0 #0000 inset}'],
    ['posthog-edge-shadows', '.scrollshadows{position:relative;padding:30px}.scrollshadows::after{content:"";position:absolute;inset:0;pointer-events:none;z-index:8;box-shadow:inset 0 8px 8px -8px #0006,inset 0 -8px 8px -8px #0006}'],
  ]) {
    await run(name, true, '<div class="scrollshadows">' + row + '</div>', css, async ({ contents, result, pointer }) => {
      await delay(200)
      const rect = await contents.executeJavaScript('(()=>{const r=document.querySelector("#secret").getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()')
      // The generated ellipsis is public punctuation. Inspect a leading region
      // of the actual name that cannot include the ellipsis glyph.
      const nameRect = { x: Math.ceil(rect.x), y: Math.ceil(rect.y), width: Math.min(150, Math.floor(rect.width)), height: Math.floor(rect.height) }
      result.before = pixels(await contents.capturePage(nameRect))
      writeFileSync(join(dir, name + '-before.png'), (await contents.capturePage()).toPNG())
      await pointer('mouseMoved', 5, 5)
      await pointer('mouseMoved', rect.x + Math.min(50, rect.width / 2), rect.y + rect.height / 2)
      await delay(650)
      result.after = pixels(await contents.capturePage(nameRect))
      writeFileSync(join(dir, name + '.png'), (await contents.capturePage()).toPNG())
      assert.equal(result.before.red, 0, 'Name concealed before hover')
      assert(result.after.red > 40, 'Clipped name in flex row reveals on hover')
    })
  }
  for (const enabled of [false, true]) {
    await run('scrollbar-popup-' + enabled, enabled,
      '<button id="open" style="font:inherit;color:#dc0010">fictional@example.net</button><div id="popup" hidden><div>' + secret + '<p>Public popup details</p><div style="height:650px"></div></div></div><script>document.querySelector("#open").onclick=()=>document.querySelector("#popup").hidden=false</script>',
      '#popup{position:fixed;left:180px;top:200px;width:500px;height:240px;overflow:auto;background:white;scrollbar-color:transparent transparent;transition:scrollbar-color 80ms}#popup:hover{scrollbar-color:oklch(65% .02 260) transparent}',
      async ({ contents, result, pointer }) => {
        result.cycles = []
        for (let cycle = 0; cycle < 2; cycle++) {
          if (cycle) {
            await pointer('mouseMoved', 5, 5)
            await new Promise(resolve => { contents.once('did-finish-load', resolve); contents.reload() })
            await until(async () => pixels(await contents.capturePage()).green > 50, 'Public text after reload')
          }
          const button = await contents.executeJavaScript('(()=>{const r=document.querySelector("#open").getBoundingClientRect();return {x:r.x+5,y:r.y+5}})()')
          await pointer('mouseMoved', button.x, button.y)
          await pointer('mousePressed', button.x, button.y, 'left', 1)
          await pointer('mouseReleased', button.x, button.y, 'left', 0)
          await delay(180)
          const popupRect = { x: 180, y: 200, width: 400, height: 38 }
          const before = pixels(await contents.capturePage(popupRect))
          if (enabled) assert.equal(before.red, 0, 'Popup details initially concealed')
          await pointer('mouseMoved', 250, 215)
          await delay(650)
          assert.equal(result.crashes.length, 0, 'Mixed-space scrollbar hover transition stays alive')
          const after = pixels(await contents.capturePage(popupRect))
          assert(after.red > 40, 'Popup details reveal on hover')
          assert(pixels(await contents.capturePage()).green > 50, 'Popup hover does not blank the page')
          result.cycles.push({ before, after })
          await pointer('mouseMoved', 5, 5)
          await delay(130)
          assert.equal(result.crashes.length, 0, 'Reverse scrollbar transition stays alive')
          writeFileSync(join(dir, 'popup-' + enabled + '-' + cycle + '.png'), (await contents.capturePage()).toPNG())
        }
      })
  }
  await run('scrollbar-color-midpoints', false, '<div id="animated"></div><div id="expected"></div>', '', async ({ contents, result }) => {
    result.colors = await contents.executeJavaScript(`(() => {
      const animated = document.querySelector('#animated'), expected = document.querySelector('#expected');
      const cases = [
        ['transparent transparent', 'oklab(.6 .1 .1) oklab(.8 -.1 .1)', 'oklab(.6 .1 .1 / .5) oklab(.8 -.1 .1 / .5)'],
        ['oklab(.6 .1 .1) oklab(.8 -.1 .1)', 'transparent transparent', 'oklab(.6 .1 .1 / .5) oklab(.8 -.1 .1 / .5)'],
        ['transparent oklab(.8 -.1 .1)', 'oklab(.6 .1 .1) transparent', 'oklab(.6 .1 .1 / .5) oklab(.8 -.1 .1 / .5)'],
        ['red blue', 'blue red', 'rgb(128, 0, 128) rgb(128, 0, 128)']
      ];
      return cases.map(([from, to, midpoint]) => {
        const animation = animated.animate({ scrollbarColor: [from, to] }, { duration: 80, fill: 'both' });
        animation.pause(); animation.currentTime = 40;
        expected.style.scrollbarColor = midpoint;
        const pair = { actual: getComputedStyle(animated).scrollbarColor, expected: getComputedStyle(expected).scrollbarColor };
        animation.cancel();
        return pair;
      });
    })()`)
    for (const pair of result.colors) assert.equal(pair.actual, pair.expected, 'Both scrollbar colors interpolate in the correct common space')
  })
  assert(Object.values(report.cases).every(result => result.passed), 'PostHog layout/scrollbar regressions failed')
  report.passed = true
}).catch(error => { report.error = String(error.stack || error) }).finally(async () => {
  try { await gate?.stop() } catch { /* Preserve evidence. */ }
  model?.stop(); window?.destroy()
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
})
