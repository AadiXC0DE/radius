import { app, BrowserWindow, screen } from 'electron'
import assert from 'node:assert/strict'
import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import { observeWindowCloseDiagnostics } from '../../../src/main/windows/window-close-diagnostics'

const dir = process.env.RADIUS_CLOSE_PROBE_DIR!
const phase = process.env.RADIUS_CLOSE_PROBE_INTERRUPT!
const trace = (event: string, detail: Record<string, unknown> = {}) =>
  appendFileSync(join(dir, 'events.jsonl'), JSON.stringify({ event, at: Date.now(), ...detail }) + '\n')
app.setPath('userData', join(dir, 'profile'))
app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  createRequire(import.meta.url)(join(dir, 'activation-guard.node')).install()
  app.setActivationPolicy('accessory')
  const display = screen.getAllDisplays().find(d => d.id === Number(process.env.CODEX_VIRTUAL_DISPLAY_ID))!
  assert(display)
  const w = new BrowserWindow({ show: false, x: display.bounds.x + 40, y: display.bounds.y + 40,
    webPreferences: { contentviewTag: true, nodeIntegration: true, contextIsolation: false },
    browserTabSessionOptions: { partition: 'interrupted-close', maxTabs: 1 },
    browserTabSessionWindow: { version: 3, groups: [], activeTabId: 'draft', tabs: [
      { id: 'draft', url: 'data:text/html,<input value="unsaved draft">', restoreDisposition: 'immediate' },
    ] },
  } as never) as BrowserWindow & { getBrowserTabs(): { id: number; webContentsHandleId: number; webContents: Electron.WebContents }[] }
  observeWindowCloseDiagnostics(w, trace)
  await w.loadURL('data:text/html,<h1>Shell</h1>')
  const tab = w.getBrowserTabs()[0] as unknown as { id: number; webContentsHandleId: number; webContents: Electron.WebContents }
  assert(tab?.webContents)
  await tab.webContents.loadURL('data:text/html,<input value="unsaved draft">')
  let cancelled = false
  w.on('browser-window-close-cancelled' as never, () => { cancelled = true })
  if (phase === 'late-veto') {
    const first = w as BrowserWindow & {
      beginWindowCloseTransaction(ids: number[]): number
      cancelWindowCloseTransaction(id: number): void
    }
    const second = new BrowserWindow({ show: false })
    await second.loadURL('data:text/html,second')
    await w.webContents.executeJavaScript('window.onbeforeunload=()=>false;void 0')
    w.webContents.debugger.attach('1.3')
    await w.webContents.debugger.sendCommand('Runtime.enable')
    const blocked = new Promise<void>(resolve => w.webContents.debugger.on('message', (_e, method) => {
      if(method==='Runtime.consoleAPICalled')resolve()
    }))
    void w.webContents.debugger.sendCommand('Runtime.evaluate', {
      expression:'console.log("late-veto");{const end=Date.now()+2000;while(Date.now()<end){}}',
    }).catch(()=>{})
    await blocked
    const transaction=first.beginWindowCloseTransaction([w.id,second.id])
    assert(transaction)
    w.close()
    first.cancelWindowCloseTransaction(transaction)
    await delay(2500)
    assert(cancelled)
    assert(!w.isDestroyed() && !second.isDestroyed())
    assert(first.beginWindowCloseTransaction([w.id,second.id])>transaction,
      'a late shell veto must drain the cancelled generation and permit retry')
    assert.equal(await tab.webContents.executeJavaScript('document.querySelector("input").value'),'unsaved draft')
    await w.webContents.executeJavaScript('window.onbeforeunload=null;void 0')
    const closed=Promise.all([w,second].map(window=>new Promise<void>(resolve=>window.once('closed',resolve))))
    w.close();second.close()
    await closed
    writeFileSync(join(dir,'result.json'),JSON.stringify({passed:true,phase,electron:process.versions.electron}))
    app.quit()
    return
  }
  if (phase === 'guest' || phase === 'freeze') {
    await w.webContents.executeJavaScript(`(async()=>{
      const h=window.webContents.fromId(${tab.webContentsHandleId},{adopt:true});
      window.held=h;window.promptWaiting=false;
      h.addEventListener('prompt-request', e=>{if(e.kind==='js-beforeunload')window.promptWaiting=true});
      await h.whenReady();
    })()`)
    await tab.webContents.executeJavaScript('window.onbeforeunload=()=>false;void 0')
    w.close()
    for(let i=0;i<100 && !await w.webContents.executeJavaScript('window.promptWaiting');i++) await delay(20)
    assert(await w.webContents.executeJavaScript('window.promptWaiting'))
  } else {
    await w.webContents.executeJavaScript('window.onbeforeunload=()=>{};void 0')
    w.webContents.debugger.attach('1.3')
    await w.webContents.debugger.sendCommand('Runtime.enable')
    const blocked = new Promise<void>(resolve => w.webContents.debugger.on('message', (_e, method) => {
      if(method==='Runtime.consoleAPICalled') resolve()
    }))
    void w.webContents.debugger.sendCommand('Runtime.evaluate', {
      expression:'console.log("blocked");{const end=Date.now()+10000;while(Date.now()<end){}}',
    }).catch(()=>{})
    await blocked
    w.close()
  }
  trace('ready', { phase })
  if (phase === 'freeze') {
    const state = w.setBrowserTabFrozen(tab.id, true)
    trace('freeze-while-voting', { frozen: state?.frozen })
    assert.equal(state?.frozen, false, 'An outstanding close voter must remain runnable')
  }
  const gone = new Promise<void>(resolve=>w.webContents.once('render-process-gone',()=>resolve()))
  w.webContents.forcefullyCrashRenderer()
  await gone
  await delay(200)
  trace('after-crash', { cancelled, destroyed:w.isDestroyed() })
  assert(!w.isDestroyed(), 'Losing a close voter must not approve destruction of surviving guest drafts')
  assert(cancelled, 'Lost shell reply or prompt owner must cancel the pending close')
  assert.equal(await tab.webContents.executeJavaScript('document.querySelector("input").value'), 'unsaved draft')
  // Recovery must obtain a fresh decision, never use the lost shell's vote.
  await new Promise<void>(resolve=>{w.webContents.once('did-finish-load',()=>resolve());w.reload()})
  await tab.webContents.executeJavaScript('window.onbeforeunload=null;void 0')
  const closed = new Promise<void>(resolve=>w.once('closed',()=>resolve()))
  w.close()
  await closed
  writeFileSync(join(dir,'result.json'),JSON.stringify({passed:true,phase,electron:process.versions.electron}))
  app.quit()
}).catch(error=>{trace('failure',{error:String(error),stack:error.stack});app.exit(2)})
