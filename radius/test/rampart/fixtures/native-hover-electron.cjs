/* eslint-disable @typescript-eslint/no-require-imports -- Owned native rendering fixture. */
/* global require, process, setTimeout, performance */
const { app, BrowserWindow, screen, webContents } = require('electron')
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
const report = { passed: false, electron: process.versions.electron, cases: {} }
let window, server, gate, model
function pixels(image) {
  const bytes = image.toBitmap(); let red = 0, ink = 0
  for (let i = 0; i < bytes.length; i += 4) {
    const b = bytes[i], g = bytes[i + 1], r = bytes[i + 2]
    if (r > 130 && g < 80 && b < 80) red++
    if (r < 210 && Math.abs(r - g) < 4 && Math.abs(g - b) < 4) ink++
  }
  return { red, ink }
}
async function until(check, label, timeout = 10000) {
  const end = performance.now() + timeout
  while (performance.now() < end) { if (await check()) return; await delay(30) }
  throw Error('Timed out: ' + label)
}
const secret = '<span id="secret" style="color:#dc0010">fictional@example.net</span>'
// Multiple simultaneously visible clouds catch a reveal on the wrong row.
// A page-wide red-pixel assertion alone would count that as a successful hover.
const rows = Array.from({ length: 12 }, (_, i) => `<div style="height:60px"><span class="private-row" ${i === 3 ? 'id="secret"' : ''} style="color:#dc0010">fictional@example.net</span></div>`).join('')
const reentryTable = `<table style="border-spacing:0"><thead><tr><th>Name</th></tr></thead><tbody>${[0, 1].map(i => `<tr style="height:60px"><td><span class="private-row" ${i === 0 ? 'id="secret"' : ''} style="color:#dc0010">fictional@example.net</span></td></tr>`).join('')}</tbody></table>`
const scrollCases = [
  { name: 'root-scroll-rows', html: rows, setup: 'window.scrollTo(0,120)', rows: true },
  { name: 'root-scroll-far-rows', html: rows, setup: 'window.target=document.querySelectorAll(".private-row")[9];window.scrollTo(0,480)', rows: true },
  { name: 'root-and-nested-scroll-rows', html: `<div style="height:120px"></div><div id="scroll" style="height:450px;overflow:auto">${rows}</div>`, setup: 'document.querySelector("#scroll").scrollTop=120;window.scrollTo(0,100)', rows: true },
  { name: 'root-scroll-transformed-rows', html: rows, css: '#stage{transform:translate(25px,20px) scale(.85);transform-origin:top left}', setup: 'window.scrollTo(0,120)', rows: true },
  { name: 'root-scroll-css-zoom-rows', html: rows, css: '#stage{zoom:1.25}', setup: 'window.scrollTo(0,120)', rows: true },
  { name: 'root-scroll-fixed-cloud', html: secret, css: '#secret{position:fixed;left:100px;top:150px}', setup: 'window.scrollTo(0,120)' },
  { name: 'scrolled-iframe-rows', html: '<iframe id="frame" width="700" height="500" src="/child"></iframe>', frame: true, childScroll: true, rows: true },
  { name: 'scrolled-cross-process-frame-rows', html: '<iframe id="frame" width="700" height="500" src="http://localhost:PORT/child"></iframe>', frame: true, childScroll: true, rows: true },
].map(item => ({ ...item, css: `body{min-height:1800px}${item.css || ''}` }))
const matrix = [
  { name: 'inline', html: secret },
  { name: 'table-reentry', html: reentryTable, reentry: true },
  { name: 'scrolled-table-reentry', html: '<div style="height:120px"></div>' + reentryTable, reentry: true, css: 'body{min-height:1800px}', setup: 'window.scrollTo(0,120)' },
  { name: 'reduced-motion-table-reentry', html: reentryTable, reentry: true, reduced: true },
  { name: 'cloud-edge', html: secret, edge: true },
  { name: 'scaled-cloud-edge', html: secret, edge: true, css: '#secret{display:inline-block;transform:translate(35px,20px) scale(1.25,.8)}' },
  { name: 'zoom-cloud-edge', html: secret, edge: true, css: '#secret{zoom:1.4}' },
  { name: 'generated-cloud-edge', html: '<span id="secret"></span>', edge: true, css: '#secret::before{content:"fictional@example.net"}' },
  { name: 'drag-selection', html: secret, drag: true },
  { name: 'drag-buttons-only', html: secret, drag: true, dragButton: 'none' },
  { name: 'pointer-events-none', html: secret, css: '#secret{pointer-events:none}' },
  { name: 'transparent-overlay', html: secret + '<div class="cover"></div>' },
  { name: 'zero-opacity-overlay', html: secret + '<div class="cover" style="background:white;opacity:0"></div>' },
  { name: 'opaque-overlay', html: secret + '<div class="cover" style="background:white;pointer-events:none"></div>', blocked: true },
  { name: 'translucent-overlay', html: secret + '<div class="cover" style="background:rgba(255,255,255,.5);pointer-events:none"></div>', blocked: true },
  { name: 'border-overlay', html: secret + '<div class="cover" style="border:80px solid white;pointer-events:none"></div>', blocked: true },
  { name: 'translucent-border-overlay', html: secret + '<div class="cover" style="border:80px solid rgba(255,255,255,.5);pointer-events:none"></div>', blocked: true },
  { name: 'border-image-overlay', html: secret + '<div class="cover" style="border:80px solid transparent;border-image:linear-gradient(rgba(255,255,255,.5),rgba(255,255,255,.5)) 1;pointer-events:none"></div>', blocked: true },
  { name: 'inset-shadow-overlay', html: secret + '<div class="cover" style="box-shadow:inset 0 0 0 80px rgba(255,255,255,.5);pointer-events:none"></div>', blocked: true },
  { name: 'transparent-inset-shadow-overlay', html: secret + '<div class="cover" style="box-shadow:inset 0 0 0 80px transparent;pointer-events:none"></div>' },
  { name: 'zero-geometry-inset-shadow-overlay', html: secret + '<div class="cover" style="box-shadow:inset 0 0 0 0 white;pointer-events:none"></div>' },
  { name: 'outer-shadow-clear-interior', html: secret + '<div class="cover" style="box-shadow:0 0 20px 10px rgba(0,0,0,.5);pointer-events:none"></div>' },
  { name: 'inset-shadow-clear-interior', html: secret + '<div class="cover" style="top:-50px;height:160px;box-shadow:inset 0 10px 8px -8px rgba(0,0,0,.5);pointer-events:none"></div>' },
  { name: 'blurred-inset-shadow-occludes', html: secret + '<div class="cover" style="box-shadow:inset 0 0 20px 60px rgba(255,255,255,.5);pointer-events:none"></div>', blocked: true },
  { name: 'rounded-inset-shadow-clear-interior', html: secret + '<div class="cover" style="top:-50px;height:160px;border-radius:40px;box-shadow:inset 0 10px 8px -8px rgba(0,0,0,.5);pointer-events:none"></div>' },
  { name: 'zero-opacity-border-overlay', html: secret + '<div class="cover" style="border:80px solid white;opacity:0"></div>' },
  { name: 'unpainted-rounded-overlay', html: secret + '<div class="cover" style="border-radius:20px"></div>' },
  { name: 'closed-shadow', html: '<div id="host"></div>', setup: `const root=document.querySelector('#host').attachShadow({mode:'closed'});root.innerHTML=${JSON.stringify(secret)};window.target=root.querySelector('#secret')` },
  { name: 'generated', html: '<span id="secret"></span>', css: '#secret::before{content:"fictional@example.net"}' },
  { name: 'input', html: '<input id="secret" value="fictional@example.net">' },
  { name: 'textarea', html: '<textarea id="secret">fictional@example.net</textarea>' },
  { name: 'svg', html: '<svg width="500" height="80"><text id="secret" x="0" y="45" fill="#dc0010">fictional@example.net</text></svg>' },
  { name: 'rotated', html: secret, css: '#secret{display:inline-block;transform:rotate(18deg);transform-origin:center}' },
  { name: 'scaled', html: secret, css: '#secret{display:inline-block;transform:translate(35px,20px) scale(1.25,.8)}' },
  { name: 'css-zoom', html: secret, css: '#secret{zoom:1.4}' },
  { name: 'vertical', html: secret, css: '#secret{writing-mode:vertical-rl}' },
  { name: 'rtl', html: '<div dir="rtl" style="width:600px">' + secret + '</div>' },
  { name: 'wrapped', html: '<div style="width:160px;overflow-wrap:anywhere">' + secret + '</div>', last: true },
  { name: 'nested-scroll', html: '<div id="scroll" style="height:140px;width:600px;overflow:auto"><div style="height:160px"></div>' + secret + '<div style="height:300px"></div></div>', setup: `document.querySelector('#scroll').scrollTop=145` },
  { name: 'clipped-away', html: '<div style="width:100px;overflow:hidden">' + secret + '</div>', blocked: true, right: true },
  { name: 'clipped-visible', html: '<div style="width:100px;overflow:hidden">' + secret + '</div>', fraction: .1 },
  { name: 'clip-path-away', html: secret, css: '#secret{display:inline-block;clip-path:inset(0 70% 0 0)}', blocked: true, right: true },
  { name: 'clip-path-visible', html: secret, css: '#secret{display:inline-block;clip-path:inset(0 70% 0 0)}', fraction: .1 },
  { name: 'iframe', html: '<iframe id="frame" width="700" height="300" src="/child"></iframe>', frame: true },
  { name: 'cross-process-frame', html: '<iframe id="frame" width="700" height="300" src="http://localhost:PORT/child"></iframe>', frame: true },
  ...scrollCases,
]
// Compose layout features instead of adding a selector-specific test for each
// website. Every combination uses the same text and the same input assertion.
for (const [name, css] of Object.entries({ plain: '', transform: 'transform:translate(20px,10px) scale(.85)', zoom: 'zoom:1.25' })) {
  for (const [wrapper, html] of Object.entries({ inline: secret, shadow: '<div id="host"></div>', scroll: '<div id="scroll" style="height:100px;overflow:auto"><div style="height:130px"></div>' + secret + '<div style="height:200px"></div></div>' })) {
    matrix.push({ name: `${name}-${wrapper}-overlay`, html: '<div id="combined">' + html + '<div class="cover"></div></div>', css: '#combined{position:relative;' + css + '}',
      setup: wrapper === 'shadow' ? `const root=document.querySelector('#host').attachShadow({mode:'closed'});root.innerHTML=${JSON.stringify(secret)};window.target=root.querySelector('#secret')` : wrapper === 'scroll' ? `document.querySelector('#scroll').scrollTop=115` : '' })
  }
}
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  const display = screen.getPrimaryDisplay()
  report.display = { bounds: display.bounds, scaleFactor: display.scaleFactor }
  let current = matrix[0]
  server = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    const item = req.url === '/child' ? (current.childScroll ? scrollCases[0] : { html: secret }) : current
    res.end(`<!doctype html><style>body{margin:100px;background:white;color:#009b28;font:30px Arial}#stage{position:relative}#secret{color:#dc0010}input,textarea{font:30px Arial;width:500px;height:65px;border:0;background:white;padding:0}.cover{position:absolute;inset:-20px;z-index:10}${item.css || ''}</style><div id="stage">${item.html.replace('PORT', server.address().port)}</div><script>window.target=document.querySelector('#secret');window.pageEvents={moves:0,clicks:0};document.addEventListener('mousemove',()=>pageEvents.moves++);document.addEventListener('click',()=>pageEvents.clicks++);${item.setup || ''}</script>`)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  model = new RampartModelService({ workerPath: join(dir, 'rampart-model-worker.js'), modelDirectory: process.env.RAMPART_MODEL_DIR })
  await model.classify([])
  let contents, reducedMotion = false, windowGeneration = 0
  gate = new NativeTextPaintGateService({ classify: texts => model.classify(texts), stop() {} })
  async function openWindow(reduced) {
    if (contents) { contents.debugger.detach(); await gate.disable(contents); window.destroy() }
    // CDP media emulation changes matchMedia but not the native Blink setting
    // read by the ink painter. Start an isolated renderer with that setting.
    app.commandLine.appendSwitch('blink-settings', `prefersReducedMotion=${reduced}`)
    window = new BrowserWindow({ show: false, width: 1100, height: 850,
      webPreferences: { sandbox: true, contextIsolation: true, partition: `hover-${++windowGeneration}` },
      browserTabSessionWindow: { version: 3, tabs: [{ id: 'hover-test', url: 'about:blank' }], groups: [], activeTabId: 'hover-test' }, browserTabSessionOptions: { maxTabs: 1 } })
    await window.loadURL('data:text/html,<title>Native hover regression</title>')
    const [tab] = window.getBrowserTabs()
    window.setBrowserTabViewports([{ webContentsHandleId: tab.webContentsHandleId, bounds: { x: 0, y: 0, width: 1100, height: 800 }, visible: true }])
    contents = webContents.fromId(tab.webContentsHandleId)
    await contents.loadURL('about:blank'); window.showInactive()
    contents.debugger.attach('1.3')
    await gate.enable(contents)
    reducedMotion = reduced
  }
  await openWindow(false)
  // Route through Chromium's input router so OOPIFs receive real native input;
  // WebContents.sendInputEvent forwards directly to the main frame's widget.
  const pointer = (type, x, y, button = 'none', buttons = 0) =>
    contents.debugger.sendCommand('Input.dispatchMouseEvent', { type, x, y, button, buttons, clickCount: type === 'mouseMoved' ? 0 : 1 })
  for (const item of matrix) {
    current = item
    const result = report.cases[item.name] = {}
    try {
      if (!!item.reduced !== reducedMotion) await openWindow(!!item.reduced)
      await pointer('mouseMoved', 5, 5)
      await contents.loadURL(`http://127.0.0.1:${server.address().port}/${item.name}`)
      await until(() => gate.metrics(contents).state === 'active', 'Gate active')
      await delay(250)
      let frame = contents.mainFrame
      const frameOffset = item.frame ? await contents.executeJavaScript(`(() => {const r=document.querySelector('#frame').getBoundingClientRect();return {x:r.x+2,y:r.y+2}})()`) : { x: 0, y: 0 }
      if (item.frame) {
        await until(() => contents.mainFrame.framesInSubtree.some(f => f.url.endsWith('/child')), 'Child frame ready')
        frame = contents.mainFrame.framesInSubtree.find(f => f.url.endsWith('/child'))
        result.separateProcess = frame.processId !== contents.mainFrame.processId
        assert.equal(result.separateProcess, item.name.includes('cross-process-frame'), 'Exercise the intended frame process route')
      }
      const geometry = await frame.executeJavaScript(`(() => {
        const t=window.target;
        const rs=Array.from(t.getClientRects());const r=rs[${item.last ? 'rs.length-1' : '0'}];
        return {x:r.x,y:r.y,width:r.width,height:r.height};
      })()`)
      geometry.x += frameOffset.x; geometry.y += frameOffset.y
      const rowGeometry = item.rows || item.reentry ? await frame.executeJavaScript(`Array.from(document.querySelectorAll('.private-row'), t => {
        const r=t.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,target:t===window.target}
      }).filter(r=>r.y>=0&&r.y+r.height<=innerHeight)`) : []
      for (const row of rowGeometry) { row.x += frameOffset.x; row.y += frameOffset.y }
      if (item.rows || item.childScroll || item.name.startsWith('root-scroll')) {
        result.scroll = await frame.executeJavaScript('({x:scrollX,y:scrollY})')
        assert(result.scroll.y > 0, 'The document viewport really scrolled')
      }
      result.before = pixels(await contents.capturePage())
      assert.equal(result.before.red, 0, 'No private glyphs before trusted input')
      if (!item.blocked) assert(result.before.ink > 20, 'Visible cloud before hover')
      if (item.reduced) {
        const before = (await contents.capturePage()).toBitmap()
        await delay(120)
        result.staticCloud = (await contents.capturePage()).toBitmap().equals(before)
        assert(result.staticCloud, 'Reduced Motion is active in native ink painting, not just the CSS media query')
      }
      const x = Math.round(geometry.x + (item.edge ? -2 : item.right ? geometry.width - 15 : geometry.width * (item.fraction ?? .5)))
      const y = Math.round(geometry.y + (['input', 'textarea'].includes(item.name) ? 16 : geometry.height / 2))
      const hoverStartedAt = performance.now()
      if (item.drag) {
        await pointer('mousePressed', Math.round(geometry.x + 3), y, 'left', 1)
        await pointer('mouseMoved', Math.round(geometry.x + geometry.width - 3), y, item.dragButton || 'left', 1)
        await pointer('mouseReleased', Math.round(geometry.x + geometry.width - 3), y, 'left')
      } else {
        await pointer('mouseMoved', x - 25, y)
        await delay(25)
        await pointer('mouseMoved', x, y)
      }
      await delay(650)
      result.after = pixels(await contents.capturePage())
      if (item.rows) {
        result.rows = []
        for (const row of rowGeometry) {
          const rect = { x: Math.floor(row.x), y: Math.floor(row.y), width: Math.ceil(row.width), height: Math.ceil(row.height) }
          result.rows.push({ target: row.target, rect, ...pixels(await contents.capturePage(rect)) })
        }
        assert(result.rows.some(row => row.target && row.red > 40), 'The hovered row itself reveals')
        assert(result.rows.filter(row => !row.target).every(row => row.red === 0), 'Every other row stays concealed')
      }
      writeFileSync(join(dir, item.name + '.png'), (await contents.capturePage()).toPNG())
      if (item.drag) {
        assert.equal(result.after.red, 0, 'Dragging to select does not reveal private glyphs')
        result.selectedCharacters = await contents.executeJavaScript('getSelection().toString().length')
        if (!item.dragButton) {
          assert(result.selectedCharacters > 5, 'Native text selection still receives the drag')
        } else {
          // Chromium does not extend a selection for every button/mask pair.
          // Compare the same input without the gate rather than attributing
          // that browser behavior to this independent privacy hit test.
          await gate.disable(contents)
          await contents.executeJavaScript('getSelection().removeAllRanges()')
          await pointer('mousePressed', Math.round(geometry.x + 3), y, 'left', 1)
          await pointer('mouseMoved', Math.round(geometry.x + geometry.width - 3), y, item.dragButton, 1)
          await pointer('mouseReleased', Math.round(geometry.x + geometry.width - 3), y, 'left')
          result.controlSelectedCharacters = await contents.executeJavaScript('getSelection().toString().length')
          assert.equal(result.selectedCharacters, result.controlSelectedCharacters, 'Selection matches the ungated native input control')
          await gate.enable(contents)
        }
      } else if (item.blocked) {
        // Removing an occluder must not uncover a reveal started behind it.
        await contents.executeJavaScript("document.querySelector('.cover')?.remove()")
        await delay(60)
        result.uncovered = pixels(await contents.capturePage())
        assert.equal(result.uncovered.red, 0, 'Obscured target never starts a reveal')
        assert(result.uncovered.ink > 20, 'Removing the occluder leaves a visible concealed cloud')
        writeFileSync(join(dir, item.name + '-uncovered.png'), (await contents.capturePage()).toPNG())
      } else assert(result.after.red > 40, 'Visible native cloud responds to hover')
      result.pageMoves = await frame.executeJavaScript('pageEvents.moves')
      assert(result.pageMoves > 0, 'Normal page input still receives mouse movement')
      if (item.name === 'transparent-overlay') {
        await pointer('mousePressed', x, y, 'left', 1)
        await pointer('mouseReleased', x, y, 'left')
        await until(async () => await frame.executeJavaScript('pageEvents.clicks') === 1, 'Transparent event catcher still receives its click')
      }
      if (item.name === 'inline') {
        await delay(7800)
        result.recovered = pixels(await contents.capturePage())
        assert.equal(result.recovered.red, 0, 'Stationary pointer does not defeat timed concealment')
        await pointer('mouseMoved', x + 3, y)
        await delay(650)
        result.reentered = pixels(await contents.capturePage())
        assert(result.reentered.red > 40, 'Fresh movement after re-cover reveals without leaving the cloud')
      }
      if (item.reentry) {
        // Sample during each re-entry, not just after the reveal settles: the
        // old gate briefly hid already-visible glyphs on every row crossing.
        const rect = row => ({ x: Math.floor(row.x), y: Math.floor(row.y), width: Math.ceil(row.width), height: Math.ceil(row.height) })
        const targetRow = rowGeometry.find(row => row.target)
        const otherRow = rowGeometry.find(row => !row.target)
        assert(targetRow && otherRow, 'Two distinct visible table rows')
        const rowPixels = async row => pixels(await contents.capturePage(rect(row)))
        const otherX = Math.round(otherRow.x + otherRow.width / 2)
        const otherY = Math.round(otherRow.y + otherRow.height / 2)
        result.reentry = { samples: [], reduced: await frame.executeJavaScript('matchMedia("(prefers-reduced-motion: reduce)").matches') }
        assert.equal(result.reentry.reduced, !!item.reduced)
        const targetReference = await rowPixels(targetRow)
        assert.equal((await rowPixels(otherRow)).red, 0, 'Unvisited row stays concealed')
        await pointer('mouseMoved', otherX, otherY)
        await delay(650)
        const otherReference = await rowPixels(otherRow)
        assert(otherReference.red > 40, 'Another row reveals immediately without a global hover cooldown')
        for (let visit = 0; visit < 4; visit++) {
          await pointer('mouseMoved', 5, 5)
          await delay(20)
          for (const [row, px, py, reference] of [[targetRow, x, y, targetReference], [otherRow, otherX, otherY, otherReference]]) {
            await pointer('mouseMoved', px, py)
            for (let sample = 0; sample < 3; sample++) {
              await delay(20)
              const observed = await rowPixels(row)
              result.reentry.samples.push({ visit, target: row.target, elapsedMs: performance.now() - hoverStartedAt, ...observed, referenceRed: reference.red })
            }
          }
        }
        writeFileSync(join(dir, item.name + '-repeated.png'), (await contents.capturePage()).toPNG())
        // Re-entry during the conceal phase must not rewind the reveal or push
        // out its deadline. Reduced Motion finishes concealment at five seconds.
        const cycleMs = item.reduced ? 5000 : 8000
        if (!item.reduced) {
          await delay(Math.max(0, 6100 - (performance.now() - hoverStartedAt)))
          await pointer('mouseMoved', 5, 5)
          await pointer('mouseMoved', x, y)
          await delay(60)
          result.reentry.concealing = await rowPixels(targetRow)
          await delay(600)
          result.reentry.concealingLater = await rowPixels(targetRow)
        } else {
          await pointer('mouseMoved', x, y)
        }
        await delay(Math.max(0, cycleMs + 350 - (performance.now() - hoverStartedAt)))
        result.reentry.recovered = await rowPixels(targetRow)
        writeFileSync(join(dir, item.name + '-recovered.png'), (await contents.capturePage()).toPNG())
        await pointer('mouseMoved', x + 3, y)
        await delay(650)
        result.reentry.freshMovement = await rowPixels(targetRow)
        assert(result.reentry.samples.every(sample => sample.red >= sample.referenceRed * .95), 'Re-entering a revealed row must not hide its glyphs or restart its wave')
        if (!item.reduced) assert(result.reentry.concealingLater.red <= result.reentry.concealing.red, 'Re-entry during concealment keeps fading instead of starting another reveal')
        assert.equal(result.reentry.recovered.red, 0, 'Repeated re-entry does not extend the original conceal deadline')
        assert(result.reentry.freshMovement.red > 40, 'Fresh movement after the completed cycle reveals again')
      }
      result.passed = true
    } catch (error) { result.passed = false; result.error = String(error.message || error) }
  }
  report.metrics = gate.metrics(contents)
  assert(Object.values(report.cases).every(result => result.passed), 'Hover matrix failed: ' + Object.entries(report.cases).filter(([, result]) => !result.passed).map(([name]) => name).join(', '))
  report.passed = true
}).catch(error => { report.error = String(error.stack || error) }).finally(async () => {
  try { await gate?.stop() } catch { /* Preserve failure. */ }
  model?.stop(); window?.destroy(); server?.closeAllConnections(); server?.close()
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
})
