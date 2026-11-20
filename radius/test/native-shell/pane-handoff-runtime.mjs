#!/usr/bin/env node
// Full built Radius process, disposable home/profile, exact local fork and
// process-local AppKit pointer delivery. Run under virtual-display-run.
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createWriteStream, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import process from 'node:process'
import { Buffer } from 'node:buffer'
import { URL } from 'node:url'
import { performance } from 'node:perf_hooks'
import { setTimeout, clearTimeout } from 'node:timers'
import console from 'node:console'
import { paneHarnessEnvironment, validatePaneHarnessOptions } from './pane-handoff-options.mjs'

const inheritedEnv = paneHarnessEnvironment(process.env)
const options = validatePaneHarnessOptions(inheritedEnv, existsSync)
// Invalid launch options must fail without loading optional runtime dependencies.
const { default: WebSocket } = await import('ws')

const radius = resolve(import.meta.dirname, '../..')
const displayRunner = resolve(radius, '../.agents/skills/macos-virtual-display-lab/scripts/virtual-display-run')
const expectedElectron = JSON.parse(await readFile(join(radius,'package.json'),'utf8')).devDependencies['@sandbox-technologies/electron']
const launchApp = radius
const expectRecovery = inheritedEnv.RADIUS_PANE_EXPECT_RECOVERY === '1'
const { stallMs, executable, output, paneCount: stressPaneCount } = options
const launchExecutable = executable
await mkdir(output, { recursive: true, mode: 0o700 })
const home = join(output, 'home'), profile = join(output, 'profile')
let restored
if(options.restoreFrom){
  const from=options.restoreFrom
  restored=JSON.parse(await readFile(join(from,'result.json'),'utf8'))
  assert(restored.ok&&restored.output===from&&restored.globalInput===false,'Only restore a completed owned fixture')
  await cp(join(from,'profile'),profile,{recursive:true,errorOnExist:true,force:false})
}
await mkdir(home, { recursive: true, mode: 0o700 })
await mkdir(profile, { recursive: true, mode: 0o700 })
await mkdir(join(profile, 'agent-runtimes'), { recursive: true, mode: 0o700 })
await writeFile(join(profile, 'agent-runtimes/.radius-provisioning.json'), JSON.stringify({ schemaVersion: 1,
  agents: { codex: { retention: 'evicted' }, 'claude-code': { retention: 'evicted' } } }))
await writeFile(join(home, 'config.toml'), 'version = 1\n[appearance]\ntheme = "light"\n[preferences]\nwarn_before_quitting = false\n')
const now=Date.now(), encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url')
await writeFile(join(profile,'native-nux-startup-state.json'),JSON.stringify({version:1,startedAtMs:now-10000,completedAtMs:now-9000}))
await writeFile(join(profile,'workos-auth-session.json'),JSON.stringify({session:{accessToken:[encode({alg:'none',typ:'JWT'}),encode({exp:Math.floor(now/1000)+86400,sid:'sess_t01_synthetic'}),'signature'].join('.'),refreshToken:'local-fixture-only',user:{id:'user_t01_synthetic',email:'bugbash@example.test',firstName:'Bug',lastName:'Bash'},sessionId:'sess_t01_synthetic',expiresAt:now+86400000},pkce:null}))
const server = createServer((req, res) => {
  const n = Number(req.url.slice(1)) || 0
  res.setHeader('Content-Type', 'text/html')
  res.end(`<title>Pane Runtime ${n}</title><style>html{background:${['#d5e8ff','#ffe2ce','#d8efdd','#eadcff'][n%4]}}body{font:18px system-ui;height:2500px;margin:16px}</style>
    <h1>Pane ${n}</h1><input value="preserved ${n}"><p>Live browser content</p>
    ${n===1?'<canvas width="80" height="32"></canvas><video autoplay muted playsinline width="80" height="32"></video>':''}
    <script>window.resizes=0;window.identity=Math.random().toString(36);addEventListener('resize',()=>resizes++);
    if(document.querySelector('canvas')){const c=document.querySelector('canvas'),ctx=c.getContext('2d');window.animationTicks=0;
      const draw=()=>{ctx.fillStyle=++animationTicks%2?'#234':'#678';ctx.fillRect(0,0,80,32);requestAnimationFrame(draw)};draw();
      const v=document.querySelector('video');v.srcObject=c.captureStream(30);v.play().catch(()=>{})}
    </script>`)
})
await new Promise(done => server.listen(restored?Number(new URL(restored.origin).port):0, '127.0.0.1', done))
const origin = `http://127.0.0.1:${server.address().port}`
const pause = ms => new Promise(done => setTimeout(done, ms))
async function port() {
  const s = createServer(); await new Promise(done => s.listen(0, '127.0.0.1', done))
  const p = s.address().port; await new Promise(done => s.close(done)); return p
}
const cdp = await port(), inspector = await port()
const env = { ...inheritedEnv, RADIUS_HOME: home, HOME:join(output,'home-system'), CFFIXED_USER_HOME:join(output,'home-system'), CODEX_HOME:join(output,'codex-home'), RADIUS_AGENT_RUNTIME_ROOT:options.agentRuntimeRoot, BROWSER_SHELL_USER_DATA_DIR: profile,
  BROWSER_SHELL_SKIP_STARTUP_NUX: '1', BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION: '1',
  BROWSER_SHELL_KEEP_WINDOWS_HIDDEN: inheritedEnv.RADIUS_PANE_HIDDEN==='1'?'1':'0', BSHELL_TEST_BRIDGE: '1', RADIUS_AUTH_BYPASS: '1',
  RADIUS_SPLIT_FLASH_RUN_DIR: output, RADIUS_REMOTE_DEBUG_PORT: String(cdp),
  RADIUS_NATIVE_PERFORMANCE_TRACE: '1', RADIUS_DEBUG_LOG_PATH: join(output,'radius-debug.log'),
  ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([{scheme:'radius',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}]) }
delete env.ELECTRON_RUN_AS_NODE
delete env.RADIUS_SPLIT_FLASH_ACTIVATE
await mkdir(env.HOME,{recursive:true}); await mkdir(env.CODEX_HOME,{recursive:true})
env.RELEASE_KIT_UPDATE_CHECKS_ENABLED = '0'
let probe
try {
  // Geometry discovery owns no credentials. Isolate its profile and avoid
  // Keychain authorization prompts after rebuilding the Electron binary.
  const probeEnv = {...env, HOME:home, BROWSER_SHELL_USER_DATA_DIR:join(output,'display-probe-profile')}
  probe=execFileSync(executable,['--use-mock-keychain','--user-data-dir='+join(output,'display-probe-profile'),
    join(radius,'scripts/actions-display-probe.cjs')],{env:probeEnv,encoding:'utf8',timeout:5000,killSignal:'SIGKILL'})
} catch(error) {
  if(error.code!=='ETIMEDOUT'||!String(error.stdout).includes('{"actionsDisplay":'))throw error
  probe=String(error.stdout)
}
const {actionsDisplay:display,primary} = JSON.parse(probe.split('\n').find(x=>x.startsWith('{"actionsDisplay":')))
const point = JSON.parse(execFileSync(displayRunner,
  ['--inspect-display',String(display.id)],{env,encoding:'utf8',timeout:5000})).pointBounds
assert.deepEqual(display.bounds,{x:point.x,y:primary.bounds.height-point.y-point.height,width:point.width,height:point.height})
const largeMatrix=(restored?.paneCount??stressPaneCount)===8;
const bounds = {x:display.bounds.x+40,y:display.bounds.y+40,width:largeMatrix?1800:1280,height:largeMatrix?960:800}
assert(bounds.width+80<=point.width && bounds.height+80<=point.height)
async function assertLease() {
  const live=JSON.parse(execFileSync(displayRunner,
    ['--inspect-display',String(display.id)],{env,encoding:'utf8',timeout:5000}));
  assert.equal(live.displayID,display.id);assert(live.refreshHz>=100);
  assert.deepEqual(live.pointBounds,point,'Lease topology changed since geometry probe');
  assert.notEqual(display.id,primary.id,'Never use the primary display');
  if(main) {
    const geometry=await main.eval(`(() => {const s=process.getBuiltinModule('module').createRequire(process.cwd()+'/package.json')('electron').screen;return {primary:s.getPrimaryDisplay().id,display:s.getAllDisplays().find(d=>d.id===${display.id})?.bounds};})()`);
    assert.notEqual(geometry.primary,display.id,'Lease became primary');
    assert.deepEqual(geometry.display,display.bounds,'Lease moved since launch');
  }
}
env.BROWSER_SHELL_INITIAL_WINDOW_BOUNDS = Object.values(bounds).join(',')
execFileSync('clang++',['-std=c++20','-fobjc-arc','-shared','-undefined','dynamic_lookup','-framework','AppKit','-framework','QuartzCore',
  '-I',env.RADIUS_ELECTRON_NODE_HEADERS,join(radius,'test/native-shell/fixtures/split-frame-clock.mm'),'-o',join(output,'clock.node')],{env})

class Client {
  constructor(url) {
    this.id=0; this.pending=new Map(); this.socket=new WebSocket(url)
    this.ready=new Promise((done,fail)=>{this.socket.once('open',done);this.socket.once('error',fail)})
    this.socket.on('message',data=>{const m=JSON.parse(String(data)),p=this.pending.get(m.id);if(!p)return
      this.pending.delete(m.id);if(m.error)p.fail(Error(m.error.message));else p.done(m.result)})
    this.socket.on('close',()=>{for(const p of this.pending.values())p.fail(Error('Owned process disconnected'));this.pending.clear()})
  }
  async eval(expression) {
    await this.ready; assert.equal(this.socket.readyState,WebSocket.OPEN,'Owned debug socket closed'); const id=++this.id
    const r=await new Promise((done,fail)=>{const timer=setTimeout(()=>{this.pending.delete(id);fail(Error('CDP timeout'))},20000)
      this.pending.set(id,{done:v=>{clearTimeout(timer);done(v)},fail:e=>{clearTimeout(timer);fail(e)}})
      this.socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,awaitPromise:true,returnByValue:true}}))})
    if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text)
    return r.result?.value
  }
  close(){this.socket.close()}
}
let child, main, renderer, recorder, fatalOutput
const result={ok:false,globalInput:false,output,executable:launchExecutable,origin,paneCount:restored?.paneCount??stressPaneCount,profileMode:restored?'restored-owned':'fresh',scenarios:[],errors:[]}
result.captureEnabled=options.captureEnabled;result.hidden=inheritedEnv.RADIUS_PANE_HIDDEN==='1';
result.revision=execFileSync('git',['rev-parse','HEAD'],{env,cwd:resolve(radius,'..'),encoding:'utf8'}).trim();
result.nativeSourceRevision=inheritedEnv.RADIUS_PANE_NATIVE_SOURCE_REVISION||result.revision;
result.nativeLibraries={};
for(const name of ['native_browser_shell_bridge.node','libRadiusNativeTabs.dylib']) {
  const path=join(radius,'native/macos-native-browser-shell/build/Release',name);
  result.nativeLibraries[name]={path,sha256:createHash('sha256').update(await readFile(path)).digest('hex')};
}
const native='(() => { const s=window.webContents.getCurrentWindowSnapshot(); return {ids:s.ids,activeTabId:s.activeTabId,revision:s.revision,layoutRevision:s.layoutRevision,layout:s.layout}; })()'
const treeFlat=(t,ancestorHidden=false)=>{
  const value={...t,hidden:ancestorHidden||t.hidden};
  return [value,...(t.children??[]).flatMap(child=>treeFlat(child,value.hidden))];
}
const pressOffset = result.paneCount > 2 ? 15 : 40;
async function until(read,label,timeout=60000) {
  const end=Date.now()+timeout
  let lastError;
  while(Date.now()<end){if(child?.exitCode!==null && child)throw Error('Radius exited: '+label)
    if(fatalOutput)throw Error('Radius native crash: '+fatalOutput)
    if(liveClip && recorder && (recorder.exitCode!==null || recorder.signalCode!==null))throw Error('Owned recorder stopped during '+label)
    try{const v=await read();if(v)return v}catch(error){lastError=error}
    await pause(30)}
  throw Error('Deadline: '+label+(lastError?' ('+String(lastError)+')':''))
}
async function pointer(phase,x,y){await assertLease();return main.eval(`__paneClock.panePointer(${phase},${x},${y})`)}
async function tree(){return treeFlat(JSON.parse(await main.eval('__paneClock.tree()')))}
async function preview(){return (await tree()).some(v=>v.identifier==='radius.pane-drag-preview')}
let liveClip=null
async function startClip(name){
  if(!result.captureEnabled)return;
  assert(!liveClip)
  const directory=join(output,name)
  await mkdir(directory,{recursive:true})
  await assertLease();
  const capture=options.captureBinary;
  assert(capture && existsSync(capture),'Compile fixtures/pane-handoff-capture.swift and set RADIUS_PANE_CAPTURE_BINARY');
  recorder=spawn(capture,[output,directory],{env,stdio:'inherit'})
  const done=new Promise(resolve=>recorder.once('exit',(code,signal)=>resolve({code,signal})))
  liveClip={directory,done}
  await until(()=>{if(recorder.exitCode!==null||recorder.signalCode!==null)throw Error('Recorder exited before first frame');return existsSync(join(directory,'ready'))},'movie first frame')
  await pause(700)
}
async function stopClip(){
  if(!liveClip)return
  await pause(700)
  const clip=liveClip; liveClip=null;
  await writeFile(join(clip.directory,'stop'),'stop')
  const code=await clip.done
  recorder=null;
  assert.equal(code.code,0,'capture exited successfully')
  const manifest=JSON.parse(await readFile(join(clip.directory,'manifest.json'),'utf8'))
  assert.equal(manifest.valid,true)
  result.scenarios.push({name:'movie',directory:clip.directory,delivered:manifest.deliveredFrameCount,unique:manifest.visuallyUniqueFrameCount})
}
async function captureWindow(name){const p=join(output,name+'.json');await writeFile(p,JSON.stringify(await tree(),null,2));return p}
async function pages(){return main.eval(`Promise.all(__paneWindow.getBrowserTabs().filter(t=>t.title.startsWith('Pane Runtime ')).map(async t=>({
  id:t.id,title:t.title,data:await t.webContents.executeJavaScript('({width:innerWidth,height:innerHeight,resizes,identity,value:document.querySelector("input").value})')
})))`)}
async function move(sourceCell,targetCell,{edge=false,cancel=false}={}) {
  const headers=(await tree()).filter(v=>v.class.endsWith('RadiusNativeSplitTitleHeader')&&!v.hidden)
  const source=headers.find(v=>v.identifier==='radius.split-header.runtime-cell-'+sourceCell)
  const target=headers.find(v=>v.identifier==='radius.split-header.runtime-cell-'+targetCell)
  assert(source&&target,'native gesture headers missing')
  const [sx,sy]=source.windowFrame,[tx,ty,tw]=target.windowFrame
  const x=tx+(edge?tw*0.08:tw/2), y=ty+80
  const before=await renderer.eval(native)
  await pointer(0,sx+pressOffset,sy+15);await pointer(1,x,y)
  await until(preview,'gesture preview',5000)
  await pause(90)
  const started=performance.now()
  if(cancel)await pointer(3,x,y);else await pointer(2,x,y)
  await until(async()=>!(await preview())&&(cancel||(await renderer.eval(native)).layoutRevision>before.layoutRevision),'gesture settle')
  const after=await renderer.eval(native)
  assert.equal(after.activeTabId,before.activeTabId)
  if(cancel)assert.deepEqual(after.layout,before.layout)
  else assert.equal(after.layoutRevision,before.layoutRevision+1,'one accepted layout revision per drop')
  return {elapsedMs:performance.now()-started,beforeRevision:before.layoutRevision,afterRevision:after.layoutRevision}
}
try {
  await assertLease();
  const mockKeychain = true
  child=spawn(launchExecutable,[`--inspect=${inspector}`,launchApp,`--remote-debugging-port=${cdp}`,
    ...(mockKeychain?['--use-mock-keychain']:[]),'--disable-background-networking'],{env,cwd:launchApp,stdio:['ignore','pipe','pipe']})
  const log=createWriteStream(join(output,'electron.log'));child.stdout.pipe(log);child.stderr.pipe(log)
  let stderrTail=''
  child.stderr.on('data',data=>{
    const text=stderrTail+data.toString()
    fatalOutput??=text.match(/[^\n]*FATAL:[^\n]*/)?.[0]
    stderrTail=text.slice(-4096)
  })
  result.pid=child.pid
  const processExit=new Promise(resolve=>child.once('exit',(code,signal)=>{result.naturalExit={code,signal};resolve()})); result._processExit=processExit
  await writeFile(join(output,'running.json'),JSON.stringify({pid:child.pid,display,bounds,electron:executable}))
  console.log(JSON.stringify({pid:child.pid,output}))
  main=new Client((await until(async()=> (await (await globalThis.fetch(`http://127.0.0.1:${inspector}/json/list`)).json())[0],'main')).webSocketDebuggerUrl)
  renderer=new Client((await until(async()=> (await (await globalThis.fetch(`http://127.0.0.1:${cdp}/json/list`)).json()).find(t=>t.type==='page'&&t.url.includes('index.html')),'renderer')).webSocketDebuggerUrl)
  result.packaging=await main.eval(`(() => {const {app}=process.getBuiltinModule('module').createRequire(process.cwd()+'/package.json')('electron');return {isPackaged:app.isPackaged,version:app.getVersion(),appPath:app.getAppPath(),resourcesPath:process.resourcesPath};})()`)
  result.runtime=await main.eval('({versions:process.versions,execPath:process.execPath})');
  assert.equal(result.packaging.isPackaged,false)
  assert.equal(result.runtime.versions.electron,expectedElectron,'Runtime must match this checkout exact Electron dependency')
  const startup = await until(()=>renderer.eval('window.webContents&&document.querySelector(".window-frame[data-native-sidebar-mode=native]")?"ready":document.querySelector(".radius-auth-gate")?"sign-in":false'),'native shell or authentication gate')
  if(startup==='sign-in') {
    result.authenticationRequired=true
    throw Error('Synthetic fixture did not reach authenticated native shell; do not use real credentials')
  }
  if(inheritedEnv.RADIUS_PANE_BACKDROP_SENTINEL==='1') {
    // Owned renderer only: expose missing native backdrop coverage in captures.
    // Guest surfaces and AppKit chrome must completely cover this magenta slab.
    await renderer.eval(`(() => {const sentinel=document.createElement('div');
      sentinel.id='pane-backdrop-sentinel';
      sentinel.style.cssText='position:fixed;inset:0;background:#ff00ff;z-index:2147483647;pointer-events:none';
      document.body.append(sentinel);})()`)
    result.backdropSentinel=true
  }
  await main.eval(`globalThis.__paneWindow=process.getBuiltinModule('module').createRequire(process.cwd()+'/package.json')('electron').BrowserWindow.getAllWindows().find(w=>w.getBrowserTabs?.().length);
    globalThis.__paneClock=process.getBuiltinModule('module').createRequire(process.cwd()+'/package.json')(${JSON.stringify(join(output,'clock.node'))});
    __paneClock(__paneWindow.getNativeWindowHandle())`)
  await main.eval(`(() => {
    const ipc=process.getBuiltinModule('module').createRequire(process.cwd()+'/package.json')('electron').ipcMain, original=ipc._invokeHandlers.get('native-browser-shell:update');
    ipc._invokeHandlers.set('native-browser-shell:update',(event,...args)=>{globalThis.__paneShellId=args[0]?.shellId;return original(event,...args)});
    globalThis.__paneViewportCalls=0;const apply=__paneWindow.setBrowserTabViewports.bind(__paneWindow);
    __paneWindow.setBrowserTabViewports=(...args)=>{__paneViewportCalls++;return apply(...args)};
  })()`)
  assert.deepEqual(await main.eval('__paneWindow.getBounds()'),bounds)
  if(restored){
    const count=restored.paneCount??8
    await until(async()=>(await tree()).filter(v=>v.class.endsWith('RadiusNativeSplitTitleHeader')&&!v.hidden).length===count,'restored pane layout')
    await until(async()=>(await pages()).length===count,'restored pages')
    const before=await pages(), nativeBefore=await renderer.eval(native)
    const gesture=await move(0,count-1)
    const after=await pages()
    assert(after.every(p=>before.some(b=>b.id===p.id&&b.data.identity===p.data.identity&&b.data.value===p.data.value)))
    result.scenarios.push({name:`restored ${count}-pane interaction`,tabCount:nativeBefore.ids.length,gesture})
    const stable=await renderer.eval(native)
    const headers=(await tree()).filter(v=>v.class.endsWith('RadiusNativeSplitTitleHeader')&&!v.hidden)
    const source=headers.find(v=>v.identifier==='radius.split-header.runtime-cell-0')
    const target=headers.find(v=>v.identifier==='radius.split-header.runtime-cell-'+(count-1))
    const [sx,sy]=source.windowFrame,[tx,ty,tw]=target.windowFrame
    await pointer(0,sx+10,sy+15);await pointer(1,tx+tw/2,ty+80)
    await until(preview,'navigation-race preview')
    await main.eval(`__paneWindow.getBrowserTabs().find(t=>t.title==='Pane Runtime 0').webContents.loadURL(${JSON.stringify(origin+'/0?navigated')})`)
    await until(async()=>!(await preview()),'navigation cancels retained old document')
    await pointer(2,tx+tw/2,ty+80)
    assert.deepEqual((await renderer.eval(native)).layout,stable.layout,'navigation cancellation must not commit a move')
    result.scenarios.push({name:'navigation during hover cancels without layout mutation'})
    result.ok=true
  }else{
  await renderer.eval(`(() => {
    const ns=window.webContents;window.__paneIDs=[];
    for(let i=0;i<${stressPaneCount};i++)__paneIDs.push(ns.createTab({url:${JSON.stringify(origin)}+'/'+i,active:false}).id);
    const leaf=i=>({kind:'leaf',id:'runtime-cell-'+i,tabId:__paneIDs[i]});
    const rest=ns.getAll({adopt:true}).filter(t=>!__paneIDs.includes(t.id)).map(t=>({id:'rest-'+t.id,root:{kind:'leaf',id:'rest-cell-'+t.id,tabId:t.id}}));
    const root=${stressPaneCount}===8?{kind:'split',id:'runtime-root',axis:'vertical',sizes:[1,1],children:Array.from({length:2},(_,r)=>({kind:'split',id:'runtime-row-'+r,axis:'horizontal',sizes:[1,1,1,1],children:Array.from({length:4},(_,c)=>leaf(r*4+c))}))}:{kind:'split',id:'runtime-root',axis:'horizontal',sizes:Array(${stressPaneCount}).fill(1),children:Array.from({length:${stressPaneCount}},(_,i)=>leaf(i))};
    ns.setTabLayout({slots:[{id:'runtime-slot',root},...rest],activeSlotId:'runtime-slot',focusedCellId:'runtime-cell-0'},__paneIDs[0]);
    ns.activateTab(__paneIDs[0]);
  })()`)
  await until(async()=>(await tree()).filter(v=>v.class.endsWith('RadiusNativeSplitTitleHeader')&&!v.hidden).length===stressPaneCount,'all pane headers')
  await until(async()=>(await pages()).length===stressPaneCount,'all loaded pages')
  await pause(500)
  if(inheritedEnv.RADIUS_PANE_GROUPED==='1') {
    result.group=await renderer.eval(`(() => {const n=window.webContents;return n.groupTabs(__paneIDs.map(id=>n.fromId(id,{adopt:true})),{title:'T01 owned panes',color:'blue',collapsed:false})})()`);
    assert(Number.isFinite(result.group),'Native group created');
    await until(async()=>(await tree()).filter(v=>v.class.endsWith('RadiusNativeSplitTitleHeader')&&!v.hidden).length===stressPaneCount,'grouped pane headers');
  }
  if(inheritedEnv.RADIUS_PANE_MULTI_SPACE==='1') {
    result.spaceBefore=await renderer.eval('browserShell.profiles.listSpaces()');
    assert.equal(result.spaceBefore.length,1,'Only fresh owned fixture Space is in scope');
    result.extraSpace=await renderer.eval(`(async()=>{const p=await browserShell.profiles.getCurrentProfile();return browserShell.profiles.createSpace({profileId:p.profile.id,name:'T01 isolated second space',color:'green'},'t01-fixture-second')})()`);
    const mainSource=await readFile(join(radius,'out/main/main.js'),'utf8');
    const binding=mainSource.split('\n').find(line=>line.startsWith('import {')&&line.includes(' as activeProfileSpaceWindow,'));
    const exported=binding?.match(/([\w$]+) as activeProfileSpaceWindow/)[1], chunk=binding?.match(/from "([^"]+)"/)[1];
    assert(exported&&chunk,'Resolve existing bundled active-Space accessor without modifying production');
    const chunkPath=resolve(radius,'out/main',chunk);
    result.spaceRoundTrip=await main.eval(`process.getBuiltinModule('module').createRequire(process.cwd()+'/package.json')(${JSON.stringify(chunkPath)})[${JSON.stringify(exported)}](__paneWindow).webContents.executeJavaScript(${JSON.stringify(`browserShell.profiles.switchSpace(${JSON.stringify(result.spaceBefore[0].id)})`)})`);
    await until(async()=>(await tree()).filter(v=>v.class.endsWith('RadiusNativeSplitTitleHeader')&&!v.hidden).length===stressPaneCount,'pane headers after Space round-trip');
    result.spaces=await renderer.eval('browserShell.profiles.listSpaces()');
    assert.equal(result.spaces.length,2);
    // The IPC resolves the selected model before the native Space transition
    // finishes publishing its input target. Do not press the outgoing header.
    let lastGeometry='',stableSince=0;
    await until(async()=>{
      const geometry=JSON.stringify((await tree()).filter(v=>v.class.endsWith('RadiusNativeSplitTitleHeader')&&!v.hidden).map(v=>v.windowFrame));
      if(geometry!==lastGeometry){lastGeometry=geometry;stableSince=performance.now()}
      return performance.now()-stableSince>=500;
    },'Space native header geometry settled');
  }
  result.pagesBefore=await pages();

  result.scope = 'Full built Radius app, exact dependency-matched Electron; synthetic disposable profile and app-local input, not installed production or physical gesture';
  result.baseline = [];
  for (let i = 0; i < 3; i++) result.baseline.push(await move(0,1));
  const headers=(await tree()).filter(v=>v.class.endsWith('RadiusNativeSplitTitleHeader')&&!v.hidden);
  const source=headers.find(v=>v.identifier==='radius.split-header.runtime-cell-0');
  const target=headers.find(v=>v.identifier==='radius.split-header.runtime-cell-1');
  const [sx,sy]=source.windowFrame,[tx,ty,tw]=target.windowFrame;
  // Switch the vertical baseline layout back to horizontal so both pages
  // must submit resized frames; a same-size swap can reuse retained frames.
  const x=tx+tw*0.92,y=ty+120;
  await startClip('drop-movie');
  const before=await renderer.eval(native);
  await pointer(0,sx+pressOffset,sy+15);await pointer(1,x,y);
  await until(preview,'slow page drag preview');
  await pause(100);
  // A finite busy page on our local test origin, not a browser/main-thread stall.
  await main.eval(`Promise.all(__paneWindow.getBrowserTabs().filter(t=>t.title.startsWith('Pane Runtime ')).map(t=>t.webContents.executeJavaScript('setTimeout(()=>{const end=performance.now()+${stallMs};while(performance.now()<end){}},50); "scheduled"')))`);
  await pause(150);
  const released=performance.now();
  await pointer(2,x,y);
  const observations=[];
  for(let i=0;i<32;i++){
    const views=await tree();
    const messages=views.filter(v=>!v.hidden&&String(v.value ?? '').includes('Pane movement was interrupted'))
      .map(v=>({class:v.class,value:v.value,identifier:v.identifier}));
    const snapshot=await renderer.eval(native);
    observations.push({elapsedMs:performance.now()-released,preview:await preview(),
      modelRevision:snapshot.revision,layoutRevision:snapshot.layoutRevision,messages});
    if(messages.length){await writeFile(join(output,'toast-tree.json'),JSON.stringify(views,null,2));break;}
    if(expectRecovery && !observations.at(-1).preview)break;
    await pause(100);
  }
  const after=await renderer.eval(native);
  result.reproduction={beforeRevision:before.layoutRevision,afterRevision:after.layoutRevision,
    layoutChanged:JSON.stringify(before.layout)!==JSON.stringify(after.layout),
    exactToast:observations.some(o=>JSON.stringify(o.messages).includes('Pane movement was interrupted: staleRevision')),
    observations};
  result.finalCapture=await captureWindow('slow-page-result');
  assert.equal(result.reproduction.exactToast,!expectRecovery,'A stalled drop must recover without a false revision error in the fixed build');
  assert.equal(after.layoutRevision,before.layoutRevision+1,'The move committed exactly once');
  assert(observations.every(o=>o.layoutRevision===after.layoutRevision),'No intervening layout revision conflict');
  if(!expectRecovery)await pause(4500);
  result.recovery=await move(0,1);
  await stopClip();
  result.normalCancel=await move(0,1,{edge:true,cancel:true});
  await pause(150);
  assert(!(await tree()).some(v=>!v.hidden&&String(v.value??'').includes('Pane movement was interrupted')),
    'No visible old toast before testing cancellation');
  const cancelHeaders=(await tree()).filter(v=>v.class.endsWith('RadiusNativeSplitTitleHeader')&&!v.hidden);
  const cancelSource=cancelHeaders.find(v=>v.identifier==='radius.split-header.runtime-cell-0');
  const cancelTarget=cancelHeaders.find(v=>v.identifier==='radius.split-header.runtime-cell-1');
  const [csx,csy]=cancelSource.windowFrame,[ctx,cty,ctw]=cancelTarget.windowFrame;
  const cx=ctx+ctw*0.92,cy=cty+120;
  await startClip('cancel-movie');
  const cancelBefore=await renderer.eval(native);
  await pointer(0,csx+pressOffset,csy+15);await pointer(1,cx,cy);
  await until(preview,'cancel preview');
  await pause(150);
  await main.eval(`Promise.all(__paneWindow.getBrowserTabs().filter(t=>t.title.startsWith('Pane Runtime ')).map(t=>t.webContents.executeJavaScript('setTimeout(()=>{const end=performance.now()+${stallMs};while(performance.now()<end){}},50); "scheduled"')))`);
  await pause(150);
  const cancelledAt=performance.now();
  await pointer(3,cx,cy);
  const cancelObservations=[];
  for(let i=0;i<32;i++){
    const views=await tree(),snapshot=await renderer.eval(native);
    const messages=views.filter(v=>!v.hidden&&String(v.value??'').includes('Pane movement was interrupted'))
      .map(v=>({class:v.class,value:v.value}));
    cancelObservations.push({elapsedMs:performance.now()-cancelledAt,preview:await preview(),
      modelRevision:snapshot.revision,layoutRevision:snapshot.layoutRevision,messages});
    if(messages.length)break;
    if(expectRecovery && !cancelObservations.at(-1).preview)break;
    await pause(100);
  }
  const cancelAfter=await renderer.eval(native);
  result.cancelReproduction={beforeRevision:cancelBefore.layoutRevision,afterRevision:cancelAfter.layoutRevision,
    exactToast:cancelObservations.some(o=>o.messages.length>0),observations:cancelObservations};
  assert.deepEqual(cancelAfter.layout,cancelBefore.layout,'Cancellation must not mutate layout');
  assert.equal(result.cancelReproduction.exactToast,!expectRecovery,'A stalled cancellation must recover without a false revision error in the fixed build');
  result.cancelCapture=await captureWindow('cancel-result');
  if(!expectRecovery)await pause(4500);
  result.afterCancelRecovery=await move(0,1);
  result.afterCancelSecondMove=await move(0,1,{edge:true});
  await stopClip();
  result.stallMs=stallMs;
  if(expectRecovery){
    const trace=JSON.parse(await main.eval(`Object.values(process.getBuiltinModule('module').createRequire(process.cwd()+'/package.json')('node:module')._cache).find(m=>m.filename?.endsWith('native_browser_shell_bridge.node')).exports.getNativeBrowserShellPerformanceTraceForTest(__paneShellId)`));
    result.handoffTimeouts=trace.samples.filter(s=>s.stage==='paneDragHandoffTimeout');
    assert(result.handoffTimeouts.some(s=>s.action==='drop')&&result.handoffTimeouts.some(s=>s.action==='return'),'Both stalled handoff paths must actually time out');
    assert(!(await tree()).some(v=>!v.hidden&&String(v.value??'').includes('Pane movement was interrupted')),'Repeated moves must not leave an error toast');
  }
  result.pagesAfter=await pages();
  assert.equal(result.pagesAfter.length,result.pagesBefore.length);
  assert(result.pagesAfter.every(p=>result.pagesBefore.some(b=>b.id===p.id&&b.data.identity===p.data.identity&&b.data.value===p.data.value)),'Pane content identity/input retained');
  if(result.group!==undefined) {
    result.groupsAfter=await renderer.eval('window.webContents.getCurrentWindowSnapshot().groups');
    assert(result.groupsAfter.some(g=>g.id===result.group&&g.title==='T01 owned panes'&&!g.collapsed),'Native group retained across interactions');
  }
  result.ok=true;
  }
} catch(error){result.ok=false;result.errors.push(String(error.stack));process.exitCode=1}
finally {
  result.cleanupDiagnostics=[];
  result.forcedCleanup=false;
  const childIsRunning=()=>child?.exitCode===null && child?.signalCode===null;
  if(liveClip)try{await stopClip()}catch(error){result.ok=false;result.errors.push('capture cleanup: '+String(error))}
  if(main&&childIsRunning())try{await writeFile(join(output,'final-native-trace.json'),await main.eval(`Object.values(process.getBuiltinModule('module').createRequire(process.cwd()+'/package.json')('node:module')._cache).find(m=>m.filename?.endsWith('native_browser_shell_bridge.node')).exports.getNativeBrowserShellPerformanceTraceForTest(__paneShellId)`))}catch(error){result.cleanupDiagnostics.push('trace: '+String(error))}
  if(renderer&&childIsRunning())try{await writeFile(join(output,'final-native-state.json'),JSON.stringify(await renderer.eval(native),null,2))}catch(error){result.cleanupDiagnostics.push('state: '+String(error))}
  if(main&&childIsRunning())try{await writeFile(join(output,'final-tree.json'),await main.eval('__paneClock.tree()'))}catch(error){result.cleanupDiagnostics.push('tree: '+String(error))}
  if(recorder?.exitCode===null && recorder?.signalCode===null){recorder.kill('SIGTERM');await Promise.race([new Promise(done=>recorder.once('exit',done)),pause(5000)])}
  if(main && childIsRunning())try{await main.eval("setTimeout(()=>process.getBuiltinModule('module').createRequire(process.cwd()+'/package.json')('electron').app.quit(),100); true");renderer?.close();main?.close();await Promise.race([result._processExit,pause(15000)])}catch(error){result.ok=false;result.errors.push('Natural quit request failed: '+String(error))}
  renderer?.close();main?.close()
  if(childIsRunning()){result.ok=false;result.forcedCleanup=true;result.errors.push('Natural quit failed; owned process cleanup required');child.kill('SIGTERM');await Promise.race([result._processExit,pause(5000)]);if(childIsRunning())child.kill('SIGKILL')}
  // An observed exit is not necessarily a successful quit. Validate the event
  // before publishing success, including crashes that happened before finally.
  if(result.naturalExit?.code!==0 || result.naturalExit?.signal!==null){
    result.ok=false;result.errors.push('Radius did not exit cleanly: '+JSON.stringify(result.naturalExit??null));
  }
  delete result._processExit
  await new Promise(done=>server.close(done))
  await writeFile(join(output,'result.json'),JSON.stringify(result,null,2))
  if(!result.ok)process.exitCode=1;
  console.log(JSON.stringify({ok:result.ok,output,errors:result.errors}))
}
