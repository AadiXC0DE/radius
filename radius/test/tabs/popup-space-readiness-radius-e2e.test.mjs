import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import process from 'node:process'
import console from 'node:console'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { RadiusProcess, makeFixture } from '../lib/space-deletion-radius-app.mjs'

// Built production Radius, disposable profile, explicit Electron and display.
// RADIUS_POPUP_READINESS_E2E=1 RADIUS_ELECTRON_EXEC_PATH=/exact/Electron \
//   virtual-display-run ... -- node --test test/tabs/popup-space-readiness-radius-e2e.test.mjs
const root = resolve(import.meta.dirname, '../../..')
const enabled = process.env.RADIUS_POPUP_READINESS_E2E === '1'
// Importing RadiusProcess from the Space deletion file also registers its
// tests here; they write under <repo>/tmp, which a clean checkout lacks.
if (enabled) await mkdir(join(root, 'tmp'), { recursive: true })
const until = async (label, read, timeout = 10_000) => {
  const end = Date.now() + timeout
  while (Date.now() < end) { const value = await read(); if (value) return value; await delay(50) }
  throw Error(`Timed out: ${label}`)
}

test('standalone login popup shows without a Space sidebar, completes and retries after restart', {
  skip: !enabled || process.platform !== 'darwin', timeout: 180_000,
}, async () => {
  assert(process.env.CODEX_VIRTUAL_DISPLAY_ID, 'Lease a virtual display first')
  assert(process.env.RADIUS_ELECTRON_EXEC_PATH, 'Select the exact Electron executable')
  await mkdir(join(root, 'tmp'), { recursive: true })
  const runDir = await mkdtemp(join(root, 'tmp/popup-readiness-'))
  console.log(`Popup readiness evidence: ${runDir}`)
  const fixture = await makeFixture(runDir)
  const requests = [], results = [], processes = []
  const server = createServer((req, res) => {
    requests.push(req.url)
    res.setHeader('content-type', 'text/html')
    res.setHeader('cache-control', 'no-store')
    res.end(req.url.startsWith('/child')
      ? `<!doctype html><title>OAuth popup regression</title><style>button{position:fixed;inset:0;font:24px system-ui}</style>
        <button id="complete" onclick="opener.postMessage('oauth-complete','*');window.close()">Complete test sign-in</button>`
      : `<!doctype html><title>OAuth opener regression</title><style>button{position:fixed;inset:0;font:24px system-ui}</style>
        <button id="open" onclick="window.trusted=event.isTrusted;window.child=window.open('/child?run='+window.run,'login','popup,width=600,height=600')">Open sign-in popup</button>
        <script>window.messages=[];addEventListener('message',e=>messages.push(e.data))</script>`)
  })
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
  const origin = `http://127.0.0.1:${server.address().port}`
  const rows = app => app.main(`return __radiusBugBashLifecycle.windows()`)
  const tabs = app => app.main(`return e.BrowserWindow.getAllWindows().flatMap(w=>w.getBrowserTabs().map(t=>({windowId:w.id,id:t.webContentsHandleId,wcId:t.webContents?.id,url:t.webContents?.getURL()})))`)
  const guest = (app, wcId, expression) => app.main(`return e.webContents.fromId(${wcId}).executeJavaScript(${JSON.stringify(expression)})`)
  const click = async (app, wcId, selector) => {
    const point = await guest(app, wcId, `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
    await app.main(`const wc=e.webContents.fromId(${wcId});wc.debugger.attach('1.3');try{
      for(const type of ['mousePressed','mouseReleased'])await wc.debugger.sendCommand('Input.dispatchMouseEvent',{type,...${JSON.stringify(point)},button:'left',clickCount:1});
    }finally{wc.debugger.detach()}return true`)
    return { input: 'trusted-CDP' }
  }
  try {
    for (const generation of [1, 2]) {
      const app = new RadiusProcess({ electron: resolve(process.env.RADIUS_ELECTRON_EXEC_PATH), fixture, runDir, generation })
      processes.push(app)
      await app.start()
      const initial = await rows(app)
      const shell = initial.find(w => w.space && w.id === w.activeId).id
      if (generation === 1) {
        // Multiple Spaces make accidental sibling preparation observable.
        await app.createSpace(shell, { profileId: 'default', name: 'Personal', color: 'purple' })
        await app.switchSpace(shell, initial.find(w => w.id === shell).space.id)
        await app.renderer(shell, `window.__browserShellBenchmark.openTabSet({activeUrl:${JSON.stringify(origin + '/')},forceNewActive:true})`)
      }
      const source = await until('source document', async () => (await tabs(app)).find(t => t.url === origin + '/'))
      const host = (await rows(app)).find(w => w.id === source.windowId).hostId
      await until('source button', () => guest(app, source.wcId, 'Boolean(document.querySelector("#open"))'))
      await app.main(`const d=e.screen.getAllDisplays().find(d=>d.id===${Number(process.env.CODEX_VIRTUAL_DISPLAY_ID)});if(!d)throw Error('Missing owned display');
        globalThis.__popupEvents=[];globalThis.__popupBounds={x:d.bounds.x+30,y:d.bounds.y+30,width:1000,height:760};
        for(const w of e.BrowserWindow.getAllWindows())w.setBounds(__popupBounds);
        e.app.on('browser-window-created',(_,w)=>{w.setBounds({...__popupBounds,width:600,height:600});for(const event of ['ready-to-show','show','hide','closed'])w.on(event,()=>__popupEvents.push({event,id:w.id,time:Date.now()}));});
        delete process.env.BROWSER_SHELL_KEEP_WINDOWS_HIDDEN;
        e.BrowserWindow.fromId(${host}).showInactive();return true`)
      const beforeWindows = (await rows(app)).map(w => w.id).sort()
      const beforeTabs = (await tabs(app)).map(t => t.id).sort()
      for (const attempt of [1, 2]) {
        const run = `${generation}-${attempt}`
        await guest(app, source.wcId, `window.run=${JSON.stringify(run)};window.messages=[];window.trusted=false`)
        const input = await click(app, source.wcId, '#open')
        assert.equal(await guest(app, source.wcId, 'window.trusted'), true, 'Real trusted click must reach the source')
        const popup = await until('native popup target', async () => (await tabs(app)).find(t => t.url === `${origin}/child?run=${run}`))
        await until('popup shown without manual reveal', () => app.main(`return e.BrowserWindow.fromId(${popup.windowId})?.isVisible()`))
        const dom = await until('popup bound to original native target', async () => {
          const value = await app.renderer(popup.windowId, `(()=>{const v=document.querySelector('contentview'),r=v?.getBoundingClientRect();return {mode:document.querySelector('[data-app-mode]')?.dataset.appMode,sidebar:document.querySelector('[data-native-sidebar-mode]')?.dataset.nativeSidebarMode,bound:v?.webContents?.id,width:r?.width,height:r?.height}})()`)
          return value.bound === popup.id && value.width > 0 && value.height > 0 ? value : null
        })
        assert.equal(dom.mode, 'page-popup')
        assert.equal(dom.sidebar, 'react')
        assert.equal((await rows(app)).length, beforeWindows.length + 1, 'Popup must not create sibling Space runtimes')
        assert.deepEqual((await tabs(app)).map(t => t.id).sort(), [...beforeTabs, popup.id].sort(), 'Exactly one native target is adopted')
        assert.equal(await guest(app, popup.wcId, 'opener!==null && name==="login"'), true)
        assert.equal(await guest(app, source.wcId, 'child!==null && !child.closed'), true)
        assert.equal(requests.filter(url => url === `/child?run=${run}`).length, 1)
        await until('completion button', () => guest(app, popup.wcId, 'Boolean(document.querySelector("#complete"))'))
        await click(app, popup.wcId, '#complete')
        await until('popup destroyed after website completion', () => app.main(`return !e.BrowserWindow.fromId(${popup.windowId}) && !e.webContents.fromId(${popup.wcId})`))
        assert.deepEqual(await guest(app, source.wcId, 'messages'), ['oauth-complete'])
        assert.equal(await guest(app, source.wcId, 'child.closed'), true)
        assert.deepEqual((await rows(app)).map(w => w.id).sort(), beforeWindows)
        assert.deepEqual((await tabs(app)).map(t => t.id).sort(), beforeTabs)
        results.push({ generation, attempt, input, popup, dom, events: await app.main(`return __popupEvents.filter(event=>event.id===${popup.windowId})`) })
      }
      await app.main('setTimeout(()=>e.app.quit(),100);return true')
      await app.waitForCleanExit()
    }
    await writeFile(join(runDir, 'result.json'), JSON.stringify({ passed: true, input: 'trusted-CDP', results }, null, 2))
  } catch (error) {
    await writeFile(join(runDir, 'result.json'), JSON.stringify({ passed: false, input: 'trusted-CDP', error: error.stack, results }, null, 2))
    // CI keeps no artifacts: surface the failing launch's own log tail.
    const generation = processes.length
    const log = await readFile(join(runDir, `app-${generation}.log`), 'utf8').catch(() => '')
    console.log(`--- app-${generation}.log tail ---\n${log.slice(-6000)}`)
    throw error
  } finally {
    for (const app of processes) if (!app.exit) await app.cleanupFailure()
    server.closeAllConnections()
    await new Promise(resolveClose => server.close(resolveClose))
  }
})
