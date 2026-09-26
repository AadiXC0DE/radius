/* global require, process, __dirname, setTimeout, clearTimeout */
/* eslint-disable @typescript-eslint/no-require-imports -- Electron main-process test fixture. */
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { app, BrowserWindow, screen } = require('electron')

const runDir = process.env.RADIUS_PAGE_DRAG_RUN_DIR
const radius = resolve(__dirname, '../../..')
const result = { cases: [], isolatedDisplay: false, versions: process.versions }
app.setPath('userData', join(runDir, 'profile'))
app.commandLine.appendSwitch('use-mock-keychain')
app.on('window-all-closed', () => {})
const pause = ms => new Promise(done => setTimeout(done, ms))
async function waitFor(check, label) {
  for (let i = 0; i < 200; i++) { if (await check()) return; await pause(10) }
  throw Error(`Timed out: ${label}`)
}
const html = `<!doctype html><style>
  html,body { margin:0; width:100%; height:100%; } body { font:16px sans-serif; }
  #top { height:32px; display:flex; align-items:center; gap:8px; }
  #text { user-select:text; } input { width:80px; } canvas { width:20px; height:20px; }
  #blank { position:absolute; top:0; right:0; width:200px; height:32px; }
  #lower { position:absolute; top:50px; width:100%; height:100px; }
  #custom { position:absolute; top:0; left:700px; width:30px; height:30px; }
</style><div id=top><a href=#clicked>Link</a><button>Button</button><input value=Edit>
<span id=text>Selectable text</span><canvas></canvas><svg width=20 height=20><rect width=20 height=20 /></svg>
<div role=button>Role</div><div tabindex=0>Focus</div><div contenteditable=true>Edit</div>
<div style="cursor:grab">Grab</div><div draggable=true>Drag</div></div>
<div id=blank></div><div id=lower></div><custom-area id=custom></custom-area>
<script>
window.clicks=0; document.querySelector('button').addEventListener('click',()=>window.clicks++);
window.events=[]; for(const type of ['pointerdown','mousedown','pointermove','mousemove','mouseup','click'])
 window.addEventListener(type,e=>window.events.push({type:e.type, trusted:e.isTrusted, prevented:e.defaultPrevented,
  x:e.clientX,y:e.clientY,sx:e.screenX,sy:e.screenY,buttons:e.buttons,detail:e.detail,primary:e.isPrimary,pointerType:e.pointerType}));
window.pageHandler=null;
window.installHandler=(type,kind)=>{
 if(window.pageHandler) document.querySelector('#blank').removeEventListener(...window.pageHandler);
 const fn=e=>{if(kind==='capture')e.target.setPointerCapture(e.pointerId);else e.preventDefault()};
 document.querySelector('#blank').addEventListener(type,fn); window.pageHandler=[type,fn];
};
window.clearHandler=()=>{if(window.pageHandler)document.querySelector('#blank').removeEventListener(...window.pageHandler);window.pageHandler=null};
</script>`

app.whenReady().then(async () => {
  const display = screen.getAllDisplays().find(display => display.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))
  assert.ok(display && display.id !== screen.getPrimaryDisplay().id, 'A leased non-primary virtual display is required')
  const pointBounds = { x: Number(process.env.CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_X),
    y: screen.getPrimaryDisplay().bounds.height - Number(process.env.CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_Y)
      - Number(process.env.CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_HEIGHT),
    width: Number(process.env.CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_WIDTH),
    height: Number(process.env.CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_HEIGHT) }
  assert.deepEqual(display.bounds, pointBounds, 'Electron and the independent AppKit lease must agree')
  const contained = bounds => bounds.x >= display.bounds.x && bounds.y >= display.bounds.y
    && bounds.x + bounds.width <= display.bounds.x + display.bounds.width
    && bounds.y + bounds.height <= display.bounds.y + display.bounds.height
  const window = new BrowserWindow({ show: false, focusable: false,
    x: display.bounds.x + 40, y: display.bounds.y + 40, width: 1100, height: 720, frame: false,
    webPreferences: { contentviewTag: true, nodeIntegration: true, contextIsolation: false },
    browserTabSessionWindow: { version: 3, groups: [], activeTabId: 'page', tabs: [{ id: 'page', url: `data:text/html,${encodeURIComponent(html)}` }] },
    browserTabSessionOptions: { maxTabs: 1, preloadPath: join(runDir, 'preload.js') } })
  const guard = setTimeout(() => { app.exit(2) }, 40_000)
  assert.ok(contained(window.getBounds()))
  try {
    await window.loadURL('data:text/html,<body>Isolated page-drag host</body>')
    await waitFor(() => window.getBrowserTabs()[0]?.webContents && !window.getBrowserTabs()[0].loading, 'guest')
    const tab = window.getBrowserTabs()[0]
    const page = tab.webContents
    assert.equal(window.setBrowserTabViewports([{ webContentsHandleId: tab.webContentsHandleId,
      bounds: { x: 0, y: 0, width: 1100, height: 720 }, visible: true }]), true)
    await window.webContents.executeJavaScript(`(() => {
      window.requests=[]; window.webContents.getAll({adopt:true});
      window.webContents.fromId(${tab.webContentsHandleId}).addEventListener('ipc-message', e => {
        const channel=e.channel ?? e.detail?.channel;
        if(channel==='browser-shell:page-window-drag') window.requests.push(e.args ?? e.detail?.args);
      });
    })()`)
    const evaluate = code => page.executeJavaScript(code)
    await evaluate(readFileSync(join(runDir, 'page-drag.js'), 'utf8'))
    const requests = () => window.webContents.executeJavaScript('window.requests.length')
    const point = selector => evaluate(`(() => {const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`)
    const send = (type, p, extra = {}) => page.sendInputEvent({ type, ...p, globalX: p.x, globalY: p.y, ...extra })
    async function gesture(name, p, expected, options = {}) {
      await evaluate('getSelection().removeAllRanges()')
      const count = await requests()
      send('mouseMove', p)
      send('mouseDown', p, { button: 'left', clickCount: 1, ...options })
      await pause(25)
      send('mouseMove', { x: p.x + 12, y: p.y }, { button: 'left', modifiers: ['leftButtonDown'], ...options })
      await pause(80)
      const observed = await requests() - count
      send('mouseUp', { x: p.x + 12, y: p.y }, { button: 'left', clickCount: 1, ...options })
      await pause(15)
      result.cases.push({ name, observed, expected, diagnostic: observed === expected ? undefined : await evaluate(`({
        events:window.events, hit:document.elementFromPoint(${p.x},${p.y})?.outerHTML,
        empty:PageDrag.isEmptyPageTopPoint(document,${p.x},${p.y}),
        selection:getSelection().toString(),width:document.documentElement.clientWidth,height:document.documentElement.clientHeight})`) })
      assert.equal(observed, expected, name)
    }
    // The production isolated-world preload and its actual ContentView channel.
    await gesture('blank top background', await point('#blank'), 1)
    await gesture('below top strip', await point('#lower'), 0)
    // Suppress the fixture's native drag/drop session (not the production
    // pointer listeners); WindowServer drag/drop is outside a hidden test.
    await evaluate("document.addEventListener('dragstart', e => e.preventDefault())")
    for (const selector of ['a','button','input','#text','canvas','svg','[role=button]','[tabindex]',
      '[contenteditable]','[draggable=true]','[style="cursor:grab"]','#custom']) {
      await gesture(selector, await point(selector), 0)
    }
    for (const type of ['pointerdown','mousedown','pointermove','mousemove']) {
      await evaluate(`installHandler('${type}','prevent')`)
      await gesture(`page prevents ${type}`, await point('#blank'), 0)
      await evaluate('clearHandler()')
    }
    await evaluate("installHandler('pointerdown','capture')")
    await gesture('page captures pointer', await point('#blank'), 0)
    await evaluate('clearHandler()')
    await gesture('modified drag', await point('#blank'), 0, { modifiers: ['shift','leftButtonDown'] })
    await gesture('double click drag', await point('#blank'), 0, { clickCount: 2 })
    // Normal page activation still reaches the original control.
    const button = await point('button')
    const clicks = await evaluate('window.clicks')
    send('mouseMove', button)
    send('mouseDown', button, { button: 'left', clickCount: 1 })
    send('mouseUp', button, { button: 'left', clickCount: 1 })
    await pause(40)
    assert.equal(await evaluate('window.clicks'), clicks + 1)
    const input = await point('input')
    send('mouseMove', input)
    send('mouseDown', input, { button: 'left', clickCount: 1 })
    send('mouseUp', input, { button: 'left', clickCount: 1 })
    assert.equal(await evaluate('document.activeElement.tagName'), 'INPUT')
    result.cases.push({ name: 'normal button click and input focus', passed: true })
    const count = await requests()
    await evaluate(`(() => {for(const type of ['pointerdown','pointermove'])window.dispatchEvent(new PointerEvent(type,{bubbles:true,isPrimary:true,pointerType:'mouse',buttons:1,clientX:1000,clientY:16,screenX:type==='pointerdown'?1000:1020,screenY:16}));})()`)
    await pause(40)
    assert.equal(await requests(), count, 'synthetic page events must be ignored')
    result.cases.push({ name: 'synthetic page gesture ignored', passed: true })
    // No native mouse is pressed: even a fabricated host request cannot drag.
    const addon = require(join(radius, 'native/macos-window-drag/build/Release/window_drag_bridge.node'))
    assert.equal(addon.beginPageWindowDrag(window.getNativeWindowHandle(), 0, 0, 1100, 32), false)
    result.cases.push({ name: 'native gate rejects fabricated/hidden-window request', passed: true })
    // Check hit testing on simple pages with no top-bar wrapper, including text.
    await evaluate(readFileSync(join(runDir, 'page-drag.js'), 'utf8'))
    assert.equal(await evaluate('PageDrag.isEmptyPageTopPoint(document,1000,16)'), true)
    const text = await point('#text')
    assert.equal(await evaluate(`PageDrag.isEmptyPageTopPoint(document,${text.x},${text.y})`), false)
    await evaluate('document.body.innerHTML="Hello"')
    assert.equal(await evaluate('PageDrag.isEmptyPageTopPoint(document,5,8)'), false)
    assert.equal(await evaluate('PageDrag.isEmptyPageTopPoint(document,1000,8)'), true)
    await evaluate('document.body.innerHTML=""')
    assert.equal(await evaluate('PageDrag.isEmptyPageTopPoint(document,1000,8)'), true)
    result.cases.push({ name: 'glyph versus whitespace and completely empty body', passed: true })
    assert.ok(contained(window.getBounds()))
    assert.equal(window.isFocused(), false)
    result.passed = true
  } catch (error) { result.error = String(error.stack ?? error) }
  finally {
    clearTimeout(guard)
    result.isolatedDisplay = contained(window.getBounds())
    result.windowFocused = window.isFocused()
    window.destroy()
    writeFileSync(join(runDir, 'result.json'), JSON.stringify(result, null, 2))
    app.exit(result.passed ? 0 : 1)
  }
}).catch(error => { writeFileSync(join(runDir, 'result.json'), JSON.stringify({error:String(error.stack)})); app.exit(1) })
