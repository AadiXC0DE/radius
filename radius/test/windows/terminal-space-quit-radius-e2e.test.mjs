import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import process from 'node:process'
import test from 'node:test'
import console from 'node:console'
import { RadiusProcess, makeFixture, until, json, seedSpace, collectSurface, compareSurfaces } from '../profiles/last-surface-close-radius-e2e.test.mjs'

// Full built Radius and a real Ghostty/PTY page. No updater substitution: this
// gate verifies ordinary Quit + restart, not ShipIt installation.
const enabled = process.env.RADIUS_TERMINAL_QUIT_E2E === '1' && process.env.CODEX_VIRTUAL_DISPLAY_ID
const root = resolve(import.meta.dirname, '../../..')
class CloseProbeRadius extends RadiusProcess {
  async expectedRuntimeVersion() {
    const receiptPath=process.env.RADIUS_ELECTRON_BUILD_RECEIPT
    if(!receiptPath)return super.expectedRuntimeVersion()
    const receipt=JSON.parse(await readFile(receiptPath,'utf8'))
    assert.equal(await realpath(receipt.binary.path),await realpath(this.electron))
    assert.equal(await realpath(join(receipt.worktreeRoot,'src/out',receipt.build.build,'build-receipt.json')),await realpath(receiptPath))
    return receipt.binary.version.replace(/^v/,'')
  }
}
for (const split of [false, true]) test(`Radius retained Spaces + terminal/web, split=${split}: Quit and restore`, {
  skip: !enabled, timeout: 240_000,
}, async () => {
  await mkdir(join(root, 'tmp'), { recursive: true })
  const dir = await mkdtemp(join(root, 'tmp/terminal-space-quit-'))
  console.log(`Full Radius quit evidence: ${dir}`)
  const fixture = await makeFixture(dir)
  const server = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end('<title>Owned quit fixture</title><input id="draft" value="retained draft">')
  })
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
  const url = `http://127.0.0.1:${server.address().port}/draft`
  const processes = []
  const launch = async () => {
    const app = new CloseProbeRadius({ electron: resolve(process.env.RADIUS_ELECTRON_EXEC_PATH), fixture, runDir: dir, generation: processes.length + 1 })
    processes.push(app)
    await app.start()
    await app.main(`process.env.ELECTRON_WINDOW_CLOSE_TRACE='1';
      const emit=(event,data={})=>require('node:fs').appendFileSync(${JSON.stringify(join(dir,'close.jsonl'))},JSON.stringify({event,time:Date.now(),pid:process.pid,...data})+'\\n');
      for(const w of e.BrowserWindow.getAllWindows()){
        w.on('close',event=>{emit('close',{windowId:w.id,wc:w.webContents.id,rendererPid:w.webContents.getOSProcessId()});queueMicrotask(()=>emit('close-after',{windowId:w.id,prevented:event.defaultPrevented}))});
        w.webContents.on('-before-unload-fired',(_event,proceed)=>emit('shell-reply',{windowId:w.id,proceed}));
        w.on('browser-window-close-cancelled',()=>emit('cancelled',{windowId:w.id}));
        w.on('unresponsive',()=>emit('unresponsive',{windowId:w.id}));
        w.once('closed',()=>emit('closed',{windowId:w.id}));
      }
      e.app.on('before-quit',()=>emit('before-quit'));e.app.on('will-quit',()=>emit('will-quit'));return true`)
    return app
  }
  const quit = async app => {
    await app.main('setTimeout(()=>e.app.quit(),100);return true')
    await app.waitForCleanExit()
  }
  const activeShell = app => app.main(`return e.BrowserWindow.getAllWindows().find(w=>
    w.webContents.getURL().includes('/out/renderer/') && w.getBrowserViewportPresentation().active)?.id`)
  try {
    const app = await launch(), first = await activeShell(app)
    const spaces = await app.renderer(first, 'window.browserShell.profiles.listSpaces()')
    spaces.push(await app.createSpace(first, { profileId:'default',name:'Terminal quit fixture',color:'purple' }))
    await seedSpace(app, await app.switchSpace(first,spaces[0].id), 3, 'retained-background')
    const active = await app.switchSpace(first,spaces[1].id)
    const terminalUrl = 'radius://terminal/?scopeId=quit-fixture&conversationId=quit-fixture&terminalInstanceId=quit-fixture&allowHomeDirectory=1'
    const terminal = await app.renderer(active, `window.__browserShellBenchmark.openTabSet(${JSON.stringify({activeUrl:terminalUrl,forceNewActive:false,timeoutMs:30000})})`)
    await until('real terminal running', async()=>{
      const tabs = await app.main(`return e.BrowserWindow.fromId(${active}).getBrowserTabs().filter(t=>t.webContents).map(t=>({handle:t.webContentsHandleId,id:t.webContents.id}))`)
      const tab = tabs.find(t=>t.handle===terminal.activeTabId)
      return tab && await app.main(`return e.webContents.fromId(${tab.id}).executeJavaScript('document.querySelector("[data-terminal-engine]")?.dataset.terminalSessionState === "running"')`)
    })
    await app.renderer(active, `window.__browserShellBenchmark.openTabSet(${JSON.stringify({activeUrl:url,forceNewActive:true,timeoutMs:30000})})`)
    if(split) {
      const layout = await app.renderer(active, `window.__browserShellBenchmark.splitActiveWithTabs([${terminal.activeTabId}])`)
      assert.equal(layout.leaves.length,2)
    }
    const before = await collectSurface(app,first,spaces,'before-quit')
    await app.switchSpace(first,spaces[1].id)
    await app.assertHidden()
    if(process.env.RADIUS_TERMINAL_QUIT_CANCEL==='1') {
      const owners=await app.main('return e.BrowserWindow.getAllWindows().map(w=>({id:w.id,tabs:w.getBrowserTabs().map(t=>({id:t.id,wc:t.webContents?.id}))}))')
      await app.main(`const w=e.BrowserWindow.fromId(${active});
        await w.webContents.executeJavaScript('addEventListener("beforeunload",()=>{const end=Date.now()+10000;while(Date.now()<end){}});void 0');
        globalThis.__cancelledClose=false;
        w.once('browser-window-close-cancelled',()=>{globalThis.__cancelledClose=true});
        w.once('close',()=>setTimeout(()=>{if(!w.isDestroyed())w.webContents.forcefullyCrashRenderer()},100));
        setTimeout(()=>e.app.quit(),100);return true`)
      await until('native close cancelled',()=>app.main('return globalThis.__cancelledClose'))
      await app.main(`const w=e.BrowserWindow.fromId(${active});if(!w)throw Error('Cancelled owner destroyed');
        await new Promise(resolve=>{w.webContents.once('did-finish-load',resolve);w.reload()});return true`)
      await until('recovered shell ready',()=>app.renderer(active,'Boolean(window.__browserShellBenchmark && window.browserShell?.profiles)'))
      const recovered=await collectSurface(app,first,spaces,'after-cancel')
      compareSurfaces(before,recovered)
      assert.deepEqual(await app.main('return e.BrowserWindow.getAllWindows().map(w=>({id:w.id,tabs:w.getBrowserTabs().map(t=>({id:t.id,wc:t.webContents?.id}))}))'),
        owners,'native owners and guests must survive; recreation is not cancellation')
      await app.switchSpace(first,spaces[1].id)
    }
    await quit(app)
    const restored = await launch(), restoredFirst = await activeShell(restored)
    const after = await collectSurface(restored,restoredFirst,spaces,'after-relaunch')
    compareSurfaces(before,after)
    await quit(restored)
    await json(join(dir,'result.json'),{passed:true,split,verified:['real-terminal-running','normal-quit','natural-exit','relaunch','native-session-restored'],notVerified:['ShipIt-installation','update-version-change']})
  } finally {
    for(const app of processes) await app.cleanupFailure()
    await new Promise(resolveClose=>server.close(resolveClose))
  }
})
