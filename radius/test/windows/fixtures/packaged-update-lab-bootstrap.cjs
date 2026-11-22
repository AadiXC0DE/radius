// Test-only packaged entrypoint. Never included by the production build.
/* global require, process, __dirname, setTimeout */
/* eslint-disable @typescript-eslint/no-require-imports -- Set the isolated environment before loading Electron and Radius. */
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const { randomUUID } = require('node:crypto')
const { retryDeferredSpaceCreation } = require('./packaged-update-lab-retry.cjs')
const config = JSON.parse(fs.readFileSync(path.join(process.resourcesPath, 'update-lab-config.json'), 'utf8'))
Object.assign(process.env, config.env)
const { app, BrowserWindow } = require('electron')
app.commandLine.appendSwitch('use-mock-keychain')
app.commandLine.appendSwitch('disable-background-networking')
const version = app.getVersion()
const record = (event, detail = {}) => fs.appendFileSync(path.join(config.dir, 'packaged-events.jsonl'), JSON.stringify({event,version,pid:process.pid,at:Date.now(),...detail})+'\n')
record('boot', { executable:process.execPath, electron:process.versions.electron, packaged:app.isPackaged })
app.on('quit', (_event,code) => record('quit',{code}))
const sleep = ms => new Promise(resolve => setTimeout(resolve,ms))
async function until(label, fn, timeout=60000) {
  const end=Date.now()+timeout;let error
  while(Date.now()<end) { try {const result=await fn();if(result)return result} catch(e){error=e} await sleep(100) }
  throw Error(`${label} timed out: ${error || ''}`)
}
const renderer = (w,code) => w.webContents.executeJavaScript(code)
const active = () => BrowserWindow.getAllWindows().find(w=>!w.isDestroyed() && w.webContents.getURL().includes('/out/renderer/') && w.getBrowserViewportPresentation().active)
async function ready() {
  return until('active Radius shell',async()=>{
    const w=active();return w && await renderer(w,'Boolean(window.__browserShellBenchmark && window.browserShell?.profiles)') && w
  })
}
async function switchSpace(id) {
  const w=await ready()
  const result=await until('Space published to native collection',()=>
    renderer(w,`window.browserShell.profiles.switchSpace(${JSON.stringify(id)})`))
  const next=BrowserWindow.fromId(result.windowId)
  await until('Space ready',()=>renderer(next,'Boolean(window.__browserShellBenchmark && window.webContents.getCurrentWindowSnapshot().membershipComplete)'))
  return next
}
async function snapshot(spaces) {
  const rows=[]
  for(const space of spaces) {
    const w=await switchSpace(space.id)
    rows.push({spaceId:space.id, snapshot:await renderer(w,`(()=>{
      const s=window.webContents.getCurrentWindowSnapshot(),ids=new Map(s.states.map(t=>[t.id,t.browserTabId]));
      const layout=structuredClone(s.layout);const visit=n=>{if(n.kind==='leaf')n.tabId=ids.get(n.tabId);else n.children.forEach(visit)};
      layout.slots.forEach(slot=>visit(slot.root));
      return {tabs:s.states.map(t=>({id:t.browserTabId,url:t.url,pinned:!!t.pinned})),activeTabId:ids.get(s.activeTabId),layout};
    })()`)})
  }
  return rows
}
async function drafts(spaces, seed=false) {
  const rows=[]
  for(const space of spaces) {
    const w=await switchSpace(space.id)
    for(const tab of w.getBrowserTabs()) {
      const wc=tab.webContents
      if(!wc || !wc.getURL().startsWith(config.pageUrl))continue
      await until('draft page ready',()=>wc.executeJavaScript('Boolean(document.querySelector("input"))'))
      if(seed)await wc.executeJavaScript(`document.querySelector("input").value=${JSON.stringify('unsaved-'+space.id+'-'+tab.id)};void 0`)
      rows.push({spaceId:space.id,tabId:tab.id,webContentsId:wc.id,
        value:await wc.executeJavaScript('document.querySelector("input").value')})
    }
  }
  return rows
}
async function run() {
  // Packaged Radius correctly rejects plaintext auth stores. Provision only
  // the fabricated local fixture using Electron's real mock-keychain crypto,
  // then start a fresh process so production scheme registration stays early.
  const authPath=path.join(config.env.BROWSER_SHELL_USER_DATA_DIR,'workos-auth-session.json')
  const auth=fs.readFileSync(authPath)
  if(process.argv.includes('--prepare-auth-only') && auth[0]!==123){app.exit(0);return}
  if(auth[0]===123) {
    app.setPath('userData',config.env.BROWSER_SHELL_USER_DATA_DIR)
    await app.whenReady()
    const { safeStorage }=require('electron')
    assert(await safeStorage.isAsyncEncryptionAvailable())
    fs.writeFileSync(authPath,await safeStorage.encryptStringAsync(auth.toString('utf8')))
    record('synthetic-auth-encrypted')
    if(!process.argv.includes('--prepare-auth-only'))app.relaunch()
    app.exit(0);return
  }
  await import(pathToFileURL(path.join(__dirname,'main.js')).href)
  await app.whenReady()
  app.setActivationPolicy('accessory')
  const w=await ready()
  assert(app.isPackaged)
  assert.equal(app.getPath('userData'),config.env.BROWSER_SHELL_USER_DATA_DIR)
  const hook=globalThis.__closeUpdateLab
  assert(hook,'test hook must come from the staged production main bundle')
  if(version===config.oldVersion) {
    const spaces=await renderer(w,'window.browserShell.profiles.listSpaces()')
    await renderer(w,`window.__browserShellBenchmark.openTabSet(${JSON.stringify({activeUrl:config.pageUrl+'retained',forceNewActive:false,timeoutMs:30000})})`)
    const draftId = randomUUID()
    spaces.push(await retryDeferredSpaceCreation(
      () => renderer(w,`window.browserShell.profiles.createSpace({profileId:'default',name:'Update terminal split',color:'purple'},${JSON.stringify(draftId)})`),
      () => record('space-readiness-deferred-retry'),
    ))
    const second=await ready()
    const terminal=await renderer(second,`window.__browserShellBenchmark.openTabSet(${JSON.stringify({activeUrl:'radius://terminal/?scopeId=packaged-quit&conversationId=packaged-quit&terminalInstanceId=packaged-quit&allowHomeDirectory=1',forceNewActive:false,timeoutMs:30000})})`)
    await until('real packaged PTY',async()=>{
      const tab=second.getBrowserTabs().find(t=>t.webContentsHandleId===terminal.activeTabId)
      return tab?.webContents && await tab.webContents.executeJavaScript('document.querySelector("[data-terminal-engine]")?.dataset.terminalSessionState === "running"')
    })
    await renderer(second,`window.__browserShellBenchmark.openTabSet(${JSON.stringify({activeUrl:config.pageUrl+'split',forceNewActive:true,timeoutMs:30000})})`)
    const split=await renderer(second,`window.__browserShellBenchmark.splitActiveWithTabs([${terminal.activeTabId}])`)
    assert.equal(split.leaves.length,2)
    const before=await snapshot(spaces)
    const unsavedDrafts=config.interruptOwner ? await drafts(spaces,true) : []
    fs.writeFileSync(path.join(config.dir,'expected.json'),JSON.stringify({spaces,before}))
    await switchSpace(spaces[1].id)
    record('seeded',{spaces:spaces.length,tabs:before.map(s=>s.snapshot.tabs.length)})
    const updater=hook.autoUpdater
    updater.allowPrerelease=true
    updater.autoDownload=true
    updater.autoInstallOnAppQuit=false
    updater.channel='latest'
    updater.setFeedURL({provider:'generic',url:config.feedUrl})
    const downloaded=new Promise((resolve,reject)=>{updater.once('update-downloaded',resolve);updater.once('error',reject)})
    await updater.checkForUpdates()
    const info=await downloaded
    record('downloaded',{target:info.version})
    if(config.interruptOwner) {
      const voter=await ready()
      await renderer(voter,'addEventListener("beforeunload",()=>{const end=Date.now()+10000;while(Date.now()<end){}});void 0')
      voter.once('close',()=>setTimeout(()=>{
        if(!voter.isDestroyed())voter.webContents.forcefullyCrashRenderer()
      },100))
      const interrupted=await hook.install()
      record('interrupted-install-requested',interrupted)
      assert.equal(interrupted.ok,true,JSON.stringify(interrupted))
      await until('native owner-loss cancellation reaches real updater',()=>{
        const state=hook.state();return !state.installInProgress && state.status==='ready-to-install'
      },15000)
      assert(!voter.isDestroyed(),'lost vote cannot discard the window')
      assert.equal(active()?.id,voter.id,'earlier yes voters must not steal the active Space on cancellation')
      record('interrupted-install-cancelled')
      await new Promise(resolve=>{voter.webContents.once('did-finish-load',resolve);voter.reload()})
      await ready()
      assert.deepEqual(await snapshot(spaces),before,'recovery must retain every native guest and split')
      assert.deepEqual(await drafts(spaces),unsavedDrafts,'cancelling must preserve live drafts, not recreate their pages')
      record('recovered-before-retry')
    }
    const result=await hook.install()
    record('install-requested',{ok:result.ok,status:result.state.status})
    assert.equal(result.ok,true)
  } else {
    assert.equal(version,config.newVersion,'ShipIt must launch the new packaged version')
    const expected=JSON.parse(fs.readFileSync(path.join(config.dir,'expected.json'),'utf8'))
    const after=await snapshot(expected.spaces)
    fs.writeFileSync(path.join(config.dir,'restored.json'),JSON.stringify(after))
    assert.deepEqual(after,expected.before,'all retained Spaces and split layout must survive installation')
    const terminalWindow=await switchSpace(expected.spaces[1].id)
    await until('restored terminal running',async()=>{
      const tab=terminalWindow.getBrowserTabs().find(t=>t.url.startsWith('radius://terminal/'))
      return tab?.webContents && await tab.webContents.executeJavaScript('document.querySelector("[data-terminal-engine]")?.dataset.terminalSessionState === "running"')
    })
    record('restored')
    fs.writeFileSync(path.join(config.dir,'result.json'),JSON.stringify({passed:true,version,electron:process.versions.electron,pid:process.pid}))
    app.quit()
  }
}
run().catch(error=>{record('failure',{error:String(error),stack:error.stack});fs.writeFileSync(path.join(config.dir,'failure.json'),JSON.stringify({error:String(error),stack:error.stack}));app.exit(2)})
