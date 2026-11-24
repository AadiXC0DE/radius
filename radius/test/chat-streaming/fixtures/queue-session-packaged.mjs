// Actual packaged transport, streaming service, queue store and chat UI.
// Only the external runtime IPC boundary is deterministic. A journal replay
// rejects once; this is fault-injected integration evidence, not a model run.
/* global WebSocket */
import assert from 'node:assert/strict'
import process from 'node:process'
import console from 'node:console'
import { Buffer } from 'node:buffer'
import { setTimeout, clearTimeout } from 'node:timers'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { spawn, execFileSync } from 'node:child_process'

assert(process.env.RADIUS_QUEUE_ISOLATED_HOST === '1' && process.env.CODEX_VIRTUAL_DISPLAY_ID)
const [url, outputArg, mode = 'before'] = process.argv.slice(2)
const fast=process.env.RADIUS_QUEUE_SCENARIO==='fast'
const output=resolve(outputArg)
await mkdir(output,{recursive:false,mode:0o700})
const socket=new WebSocket(url)
await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true})})
let nextId=0
const pending=new Map()
socket.addEventListener('message',event=>{const response=JSON.parse(event.data),p=pending.get(response.id);if(!p)return;pending.delete(response.id);clearTimeout(p.timer);if(response.error||response.result?.exceptionDetails)p.reject(Error(JSON.stringify(response.error||response.result.exceptionDetails)));else p.resolve(response.result.result.value)})
const evaluate=expression=>new Promise((resolve,reject)=>{const id=++nextId,timer=setTimeout(()=>{pending.delete(id);reject(Error('Inspector timeout'))},25000);pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,returnByValue:true,awaitPromise:true}}))})
const main=body=>evaluate(`(async()=>{const require=process.getBuiltinModule('module').createRequire(process.cwd()+'/package.json'),e=require('electron');${body}})()`)
const page=(id,expression)=>main(`return e.webContents.fromId(${id}).executeJavaScript(${JSON.stringify(expression)})`)
async function until(read,label){const deadline=Date.now()+40000;let error;while(Date.now()<deadline){try{const value=await read();if(value)return value}catch(e){error=e}await delay(100)}throw Error(`${label}: ${error?.message}`)}
const report={mode,scenario:fast?'end-before-continue-ack':'replay-rejection',setup:'Synthetic runtime IPC; real packaged event delivery, streaming session, queue and UI. No real provider call. Replay case injects one journal replay rejection; fast case completes before continue ACK.',stages:[]}
let recording
let recordingBounds
try{
  report.identity=await main(`return {version:e.app.getVersion(),packaged:e.app.isPackaged,profile:e.app.getPath('userData'),testBridge:process.env.BSHELL_TEST_BRIDGE,asarSha256:require('node:crypto').createHash('sha256').update(require('original-fs').readFileSync(e.app.getAppPath())).digest('hex')}`)
  assert.equal(report.identity.version,'0.1.101-nightly.70');assert.equal(report.identity.testBridge,'1')
  if(mode==='before')assert.equal(report.identity.asarSha256,'acc2ba67de5993e0cda3851086ee3960ed4f184292641f98d4ba4a1541128705')
  const host=await until(()=>main(`return e.BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('/out/renderer/'))?.webContents.id`),'host')
  await until(()=>page(host,'Boolean(window.__browserShellBenchmark?.seedChatConversation&&window.browserShell&&window.webContents)'),'test bridge')
  const id=`queue-fixture-${Date.now()}`
  const tab=await page(host,`window.webContents.createTab({url:'about:blank',active:true,reusePrewarmed:false}).id`)
  await page(host,`window.__browserShellBenchmark.seedChatConversation({browserTabId:${tab},conversationId:${JSON.stringify(id)},label:'Queue completion — synthetic runtime fault'});window.webContents.fromId(${tab}).loadURL(${JSON.stringify('radius://chat/?id='+id)});true`)
  const chat=await until(()=>main(`return e.webContents.getAllWebContents().find(w=>w.getURL().includes(${JSON.stringify(id)}))?.id`),'chat page')
  await until(()=>page(chat,`Boolean(document.querySelector('[contenteditable="true"]'))`),'chat composer')
  const modules=await main(`const fs=require('node:fs'),path=require('node:path'),assets=path.join(e.app.getAppPath(),'out/renderer/assets');return {queue:fs.readdirSync(assets).find(n=>/^browser-shell-queued-messages-store-.*\\.js$/.test(n)),context:fs.readdirSync(assets).find(n=>/^renderer-window-context-store-.*\\.js$/.test(n))}`)
  const scope=await page(host,`(async()=>{const q=await import('./assets/${modules.queue}'),c=await import('./assets/${modules.context}');const state=JSON.parse(localStorage.getItem('browser-shell.chat.host.v2'));const scopeId=Object.entries(state.conversationsByScopeId).find(([,cs])=>cs.some(c=>c.id===${JSON.stringify(id)}))[0];window.__queueProof={service:q.B,queue:q.d,context:c.bI,scopeId,id:${JSON.stringify(id)},unhandled:[]};window.addEventListener('unhandledrejection',e=>window.__queueProof.unhandled.push(String(e.reason)));return scopeId})()`)
  await until(()=>page(host,`Boolean(window.__queueProof.context(${JSON.stringify(scope)},${JSON.stringify(id)}))`),'registered context')
  await main(`const channel=n=>'browser-shell:chat.turn.'+n, originals=new Map(), turns=new Map();let counter=0;
    const fixture=globalThis.__queueRuntime={turns,starts:[],resumes:[],faults:0};
    function install(name,handler){const key=channel(name),original=e.ipcMain._invokeHandlers.get(key);originals.set(key,original);e.ipcMain.removeHandler(key);e.ipcMain.handle(key,(event,request)=>handler(event,request,original));}
    function belongs(r){return r.conversationId===${JSON.stringify(id)}||turns.has(r.turnId)}
    install('start',(event,request,original)=>{if(!belongs(request))return original(event,request);const turnId=${JSON.stringify(id)}+'-turn-'+(++counter),turn={turnId,requestId:request.requestId,event,sender:event.sender,events:[],end:null};turns.set(turnId,turn);fixture.starts.push({turnId,text:request.request.messages.at(-1)?.parts?.find(p=>p.type==='text')?.text});return {ok:true,turnId,requestId:request.requestId,activeTurnIndex:counter-1,events:[]}});
    install('continue',async(event,request,original)=>{if(!turns.has(request.turnId))return original(event,request);if(${fast}&&request.turnId.endsWith('-1')){fixture.emit(1,1,'turn.started');fixture.emit(1,2,'message.completed',{itemId:'answer',text:'FIRST_TURN_COMPLETE — before continue acknowledgment.'});fixture.finish(1);await new Promise(resolve=>setTimeout(resolve,250));}return {ok:true}});
    install('subscribe',(event,request,original)=>turns.has(request.turnId)?{ok:true,active:true,subscriptionId:'fixture'}:original(event,request));
    install('control-attach',(event,request,original)=>turns.has(request.turnId)?{ok:true,active:true,attachmentId:'fixture'}:original(event,request));
    install('resume',(event,request,original)=>{const turn=turns.get(request.turnId);if(!turn)return original(event,request);fixture.resumes.push({turnId:request.turnId,afterSeq:request.afterSeq});if(fixture.injectFault&&fixture.faults++===0)throw Error('Synthetic journal replay read failure');return {ok:true,events:turn.events.filter(x=>x.seq>request.afterSeq),end:turn.end}});
    install('steer',(event,request,original)=>turns.has(request.turnId)?{ok:false,error:'Unknown active chat turn.'}:original(event,request));
    fixture.emit=(number,seq,kind,payload={})=>{const turn=[...turns.values()][number-1],event={protocol:'radius.agent.event',version:1,eventId:turn.turnId+':'+seq,conversationId:${JSON.stringify(id)},turnId:turn.turnId,runId:turn.requestId,source:'codex-bridge',seq,createdAt:Date.now(),kind,payload};turn.events.push(event);turn.sender.send('browser-shell:chat.turn.events:'+turn.turnId,{turnId:turn.turnId,events:[event]});return event};
    fixture.finish=number=>{const turn=[...turns.values()][number-1];turn.end={ok:true};turn.sender.send('browser-shell:chat.turn.end:'+turn.turnId,turn.end)};return true`)
  const read=async()=>({runtime:await main(`return {starts:__queueRuntime.starts,resumes:__queueRuntime.resumes.length,faults:__queueRuntime.faults}`),session:await page(host,`(()=>{const p=window.__queueProof;return {streaming:p.service.isStreaming(p.scopeId,p.id),status:p.service.getSession(p.scopeId,p.id)?.state.status,queue:p.queue.getQueue(p.scopeId,p.id).map(x=>x.text),unhandled:p.unhandled}})()`),ui:await page(chat,`({text:document.body.innerText,buttons:[...document.querySelectorAll('button')].map(b=>({label:b.getAttribute('aria-label'),title:b.getAttribute('title')}))})`)})
  async function checkpoint(name){
    const geometry=await main(`return {display:e.screen.getAllDisplays().find(d=>d.id===${Number(process.env.CODEX_VIRTUAL_DISPLAY_ID)})?.bounds,windows:e.BrowserWindow.getAllWindows().filter(w=>w.isVisible()).map(w=>w.getBounds())}`)
    await writeFile(join(output,name+'-geometry.json'),JSON.stringify(geometry,null,2))
    assert.deepEqual(geometry.display,recordingBounds,'Display remained at the recorded bounds')
    for(const w of geometry.windows)assert(w.x>=recordingBounds.x&&w.y>=recordingBounds.y&&w.x+w.width<=recordingBounds.x+recordingBounds.width&&w.y+w.height<=recordingBounds.y+recordingBounds.height,'Visible owned window remains contained')
    const observation=await read();report.stages.push({name,at:Date.now(),geometry,...observation});const image=await main(`return (await e.webContents.fromId(${chat}).capturePage()).toPNG().toString('base64')`);await writeFile(join(output,name+'.png'),Buffer.from(image,'base64'));console.log(name,JSON.stringify(observation.session));return observation
  }
  // Begin through the production session service, then enqueue through its
  // actual host-owned store. The UI observes both stores through normal bindings.
  await page(host,`(()=>{const p=window.__queueProof;p.send=p.service.sendMessage(p.scopeId,p.id,{text:'Synthetic test: complete this turn, then run the queued follow-up.'});return true})()`)
  await until(async()=> (await read()).runtime.starts.length===1,'first turn start')
  if(!fast)await main(`__queueRuntime.emit(1,1,'turn.started');return true`)
  await page(host,`(()=>{const p=window.__queueProof,c=p.context(p.scopeId,p.id);p.queue.enqueue({scopeId:p.scopeId,sessionId:p.id,conversationId:p.id,origin:'page',text:'QUEUE_FOLLOWUP: confirm that the next turn runs exactly once.',inputText:'QUEUE_FOLLOWUP: confirm that the next turn runs exactly once.',html:'',quoteAttachments:[],prepared:{text:'QUEUE_FOLLOWUP: confirm that the next turn runs exactly once.',displayText:'QUEUE_FOLLOWUP: confirm that the next turn runs exactly once.',metadata:{},body:{}},chatContext:c});return true})()`)
  await delay(800)
  const display=await main(`return e.screen.getAllDisplays().find(d=>d.id===${Number(process.env.CODEX_VIRTUAL_DISPLAY_ID)})`)
  recordingBounds=display.bounds
  const displayIds=JSON.parse(execFileSync('/usr/bin/swift',['-e','import CoreGraphics; import Foundation; var ids=[CGDirectDisplayID](repeating:0,count:32); var count:UInt32=0; CGGetActiveDisplayList(32,&ids,&count); print(String(data:try! JSONEncoder().encode(Array(ids.prefix(Int(count)))),encoding:.utf8)!)'],{encoding:'utf8'}))
  const displayIndex=displayIds.indexOf(display.id)+1
  assert(displayIndex>1,'Only record the selected non-primary display')
  report.captureDisplay={id:display.id,index:displayIndex,activeDisplayIds:displayIds,bounds:display.bounds}
  recording=spawn('/usr/sbin/screencapture',['-x','-v',`-D${displayIndex}`,'-V','25',join(output,'lifecycle.mov')],{stdio:['ignore','pipe','pipe']})
  let captureLog='';recording.stderr.on('data',b=>captureLog+=b)
  await checkpoint('01-queued')
  await delay(2000)
  if(!fast){
    await main(`__queueRuntime.injectFault=true;__queueRuntime.emit(1,3,'message.completed',{itemId:'answer',text:'FIRST_TURN_COMPLETE — synthetic runtime finished.'});return true`)
    await until(async()=> (await read()).runtime.faults>=1,'replay fault')
    await delay(500)
    await main(`__queueRuntime.finish(1);return true`)
  }
  await delay(1000)
  await checkpoint('02-backend-completed')
  if(mode==='after'){
    await until(async()=> (await read()).runtime.starts.length===2,'queue drained')
    await main(`__queueRuntime.emit(2,1,'turn.started');__queueRuntime.emit(2,2,'message.completed',{itemId:'followup',text:'QUEUE_FOLLOWUP_COMPLETE — delivered exactly once.'});return true`)
    await delay(1000);await main('__queueRuntime.finish(2);return true')
  }
  await delay(16500)
  const final=await checkpoint('03-final')
  assert.equal(final.session.streaming,mode==='before');assert.equal(final.runtime.starts.length,mode==='before'?1:2);assert.equal(final.session.queue.length,mode==='before'?1:0)
  assert(final.ui.buttons.some(b=>b.label===(mode==='before'?'Stop run':'Send message')),'Composer reflects the actual lifecycle')
  if(mode==='after'){assert.equal(final.session.unhandled.length,0);assert(!final.ui.text.includes('Taking longer than usual'));assert(final.ui.text.includes('QUEUE_FOLLOWUP_COMPLETE'))}
  await new Promise(resolve=>recording.exitCode!==null?resolve():recording.once('exit',resolve))
  assert.equal(recording.exitCode,0,'Screen recorder completed normally')
  await writeFile(join(output,'capture.log'),captureLog)
  report.ok=true
}catch(error){report.ok=false;report.error=String(error.stack||error);console.error(report.error);process.exitCode=1}
finally{if(recording&&recording.exitCode===null)recording.kill('SIGINT');await writeFile(join(output,'result.json'),JSON.stringify(report,null,2));socket.close()}
