// Genuine packaged UI with canonical synthetic Claude events at the IPC boundary.
// No model call, personal data, replacement UI, or production login is involved.
/* global WebSocket */
import assert from 'node:assert/strict'
import process from 'node:process'
import console from 'node:console'
import { Buffer } from 'node:buffer'
import { URL } from 'node:url'
import { setTimeout, clearTimeout } from 'node:timers'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { spawn, spawnSync, execFileSync } from 'node:child_process'
import { installClaudeSubagentClientFixture } from './claude-subagent-client.mjs'

assert(process.env.RADIUS_CLAUDE_CLIPPING_ISOLATED_HOST === '1' && process.env.CODEX_VIRTUAL_DISPLAY_ID)
const [url, outputArg, mode = 'before'] = process.argv.slice(2)
const normalChatProof = mode === 'chat' || mode === 'chat-before'
const sourceRoot = resolve(new URL('../../../../', import.meta.url).pathname)
const generated = normalChatProof ? spawnSync(process.execPath, [
  '--import', join(sourceRoot, 'radius/node_modules/tsx/dist/loader.mjs'), '--input-type=module', '-e',
  `import {claudeSubagentChatFixture} from './radius/test/chat/fixtures/claude-subagent-chat-events.ts';process.stdout.write(JSON.stringify(claudeSubagentChatFixture()))`,
], { cwd: sourceRoot, env: { ...process.env, TSX_TSCONFIG_PATH: join(sourceRoot, 'radius/tsconfig.test.json') }, encoding: 'utf8' }) : null
if (generated && (generated.error || generated.status !== 0 || !generated.stdout.trim())) {
  throw Error(`Canonical fixture generator failed: ${JSON.stringify({ status: generated.status, signal: generated.signal, error: String(generated.error ?? ''), stderr: generated.stderr })}`)
}
const canonicalChild = generated ? JSON.parse(generated.stdout) : null
assert.equal(new URL(url).hostname, '127.0.0.1')
const output = resolve(outputArg)
await mkdir(output, { recursive: false, mode: 0o700 })
const socket = new WebSocket(url)
await new Promise((done, reject) => { socket.addEventListener('open', done, { once: true }); socket.addEventListener('error', reject, { once: true }) })
let sequence = 0
const pending = new Map()
socket.addEventListener('message', event => {
  const response = JSON.parse(event.data), p = pending.get(response.id)
  if (!p) return
  pending.delete(response.id); clearTimeout(p.timer)
  if (response.error || response.result?.exceptionDetails) p.reject(Error(JSON.stringify(response.error || response.result.exceptionDetails)))
  else p.done(response.result.result.value)
})
const evaluate = expression => new Promise((done, reject) => {
  const id = ++sequence, timer = setTimeout(() => { pending.delete(id); reject(Error('Inspector timeout')) }, 25000)
  pending.set(id, { done, reject, timer })
  socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }))
})
const main = body => evaluate(`(async()=>{const require=process.getBuiltinModule('module').createRequire(process.cwd()+'/package.json'),e=require('electron');${body}})()`)
const page = (id, expression) => main(`return e.webContents.fromId(${id}).executeJavaScript(${JSON.stringify(expression)})`)
async function until(read, label) {
  const deadline = Date.now() + 40000
  let error
  while (Date.now() < deadline) { try { const result = await read(); if (result) return result } catch (e) { error = e } await delay(100) }
  throw Error(`${label}: ${error?.message ?? 'timed out'}`)
}
const report = { mode, setup: 'Seeded local test account and synthetic canonical Claude events; genuine packaged Radius transport/session/UI. No live model or production login claim.', stages: [] }
let recording
try {
  report.identity = await main(`return {version:e.app.getVersion(),pid:process.pid,packaged:e.app.isPackaged,profile:e.app.getPath('userData'),testBridge:process.env.BSHELL_TEST_BRIDGE,asarSha256:require('node:crypto').createHash('sha256').update(require('original-fs').readFileSync(e.app.getAppPath())).digest('hex')}`)
  assert.equal(report.identity.version, '0.1.101-nightly.70'); assert.equal(report.identity.packaged, true)
  if (mode === 'before' || mode === 'chat-before') assert.equal(report.identity.asarSha256, 'acc2ba67de5993e0cda3851086ee3960ed4f184292641f98d4ba4a1541128705')
  const host = await until(() => main(`return e.BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('/out/renderer/'))?.webContents.id`), 'host')
  await until(() => page(host, 'Boolean(window.__browserShellBenchmark?.seedChatConversation&&window.browserShell&&window.webContents)'), 'bridge')
  const id = `claude-clipping-fixture-${Date.now()}`
  const tab = await page(host, `window.webContents.createTab({url:'about:blank',active:true,reusePrewarmed:false}).id`)
  await page(host, `window.__browserShellBenchmark.seedChatConversation({browserTabId:${tab},conversationId:${JSON.stringify(id)},label:'Claude clipping — synthetic local UI test'});window.webContents.fromId(${tab}).loadURL(${JSON.stringify('radius://chat/?id='+id)});true`)
  const chat = await until(() => main(`return e.webContents.getAllWebContents().find(w=>w.getURL().includes(${JSON.stringify(id)}))?.id`), 'chat')
  await until(() => page(chat, `Boolean(document.querySelector('[contenteditable="true"]'))`), 'composer')
  const modules = await main(`const fs=require('node:fs'),path=require('node:path'),assets=path.join(e.app.getAppPath(),'out/renderer/assets');return {queue:fs.readdirSync(assets).find(n=>/^browser-shell-queued-messages-store-.*\\.js$/.test(n))}`)
  await page(host, `(async()=>{const q=await import('./assets/${modules.queue}');const state=JSON.parse(localStorage.getItem('browser-shell.chat.host.v2'));const scope=Object.entries(state.conversationsByScopeId).find(([,cs])=>cs.some(c=>c.id===${JSON.stringify(id)}))[0];const service=Object.values(q).find(value=>typeof value?.sendMessage==='function');if(!service)throw Error('Queued message service unavailable');window.__clippingProof={service,scope,id:${JSON.stringify(id)}};return true})()`)
  await main(`const fixture=globalThis.__clippingRuntime={seq:0,turn:null,events:[]};
    for(const name of ['start','continue','subscribe','control-attach','resume']){const channel='browser-shell:chat.turn.'+name,original=e.ipcMain._invokeHandlers.get(channel);e.ipcMain.removeHandler(channel);e.ipcMain.handle(channel,(event,request)=>{
      if(request.conversationId!==${JSON.stringify(id)}&&request.turnId!==fixture.turn?.id)return original(event,request);
      if(name==='start'){fixture.turn={id:${JSON.stringify(id)}+'-turn',requestId:request.requestId,sender:event.sender};return {ok:true,turnId:fixture.turn.id,requestId:request.requestId,activeTurnIndex:0,events:[]}}
      if(name==='resume')return {ok:true,events:fixture.events.filter(x=>x.seq>request.afterSeq)};
      return {ok:true,active:true,subscriptionId:'fixture',attachmentId:'fixture'};
    })}
    fixture.emit=(kind,payload={})=>{const seq=++fixture.seq,event={protocol:'radius.agent.event',version:1,eventId:fixture.turn.id+':'+seq,conversationId:${JSON.stringify(id)},turnId:fixture.turn.id,runId:fixture.turn.requestId,source:'claude-code',seq,createdAt:Date.now(),kind,payload};fixture.events.push(event);fixture.turn.sender.send('browser-shell:chat.turn.events:'+fixture.turn.id,{turnId:fixture.turn.id,events:[event]})};return true`)
  await page(host, `(()=>{const p=window.__clippingProof;p.send=p.service.sendMessage(p.scope,p.id,{text:'Seeded local UI test: inspect Claude subagent and Fetching rows. Synthetic events only; no model request.'});return true})()`)
  await until(() => main('return Boolean(__clippingRuntime.turn)'), 'synthetic turn')
  await main(`__clippingRuntime.emit('turn.started');__clippingRuntime.emit('tool.completed',{toolId:'child-start',toolName:'ClaudeSubagentActivity',label:'Layout review started working',tool:{kind:'subagent',protocol:'native',isExploreLike:false},args:{activity:'started',agentThreadId:'claude:synthetic:child',agentPath:'child',displayName:'Layout review',agentType:'general-purpose'}});
    __clippingRuntime.emit('tool.started',{toolId:'agent',toolName:'Agent',label:'Inspecting typography and fetching rows — g j p q y',tool:{kind:'subagent',protocol:'native',isExploreLike:false},args:{description:'Inspecting typography'}});
    __clippingRuntime.emit('tool.started',{toolId:'fetch',toolName:'WebFetch',label:'Fetching page',tool:{kind:'browser',protocol:'native',isExploreLike:true},args:{url:'https://public-documentation-reference.example.org/reference',prompt:'Read the public heading.'}});return true`)
  await until(() => page(chat, `document.body.innerText.includes('Fetching') && document.body.innerText.includes('Layout review')`), 'both Claude row types')
  const observe = () => page(chat, `(()=>{
    const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom}};
    const leaves=[...document.querySelectorAll('span,button')].filter(e=>e.children.length===0&&/Fetching|public-documentation|Inspecting typography|Layout review|started working|finished/.test(e.textContent));
    return {text:document.body.innerText,width:innerWidth,theme:{dark:document.documentElement.classList.contains('dark'),colorScheme:getComputedStyle(document.documentElement).colorScheme},leaves:leaves.map(e=>{const s=getComputedStyle(e),ancestors=[];for(let a=e.parentElement;a&&ancestors.length<6;a=a.parentElement){const c=getComputedStyle(a);ancestors.push({tag:a.tagName,class:a.className,rect:rect(a),overflow:c.overflow,font:c.font,lineHeight:c.lineHeight,fill:c.webkitTextFillColor,backgroundClip:c.backgroundClip,backgroundImage:c.backgroundImage})}return {text:e.textContent,rect:rect(e),clientWidth:e.clientWidth,scrollWidth:e.scrollWidth,font:s.font,lineHeight:s.lineHeight,fill:s.webkitTextFillColor,color:s.color,ancestors}})}
  })()`)
  async function checkpoint(name) {
    await delay(1300)
    const geometry = await main(`return {display:e.screen.getAllDisplays().find(d=>d.id===${Number(process.env.CODEX_VIRTUAL_DISPLAY_ID)})?.bounds,windows:e.BrowserWindow.getAllWindows().filter(w=>w.isVisible()).map(w=>w.getBounds())}`)
    for (const w of geometry.windows) { const d = geometry.display; assert(w.x>=d.x&&w.y>=d.y&&w.x+w.width<=d.x+d.width&&w.y+w.height<=d.y+d.height) }
    const observation = await observe()
    report.stages.push({ name, geometry, observation, at: Date.now() })
    const png = await main(`return (await e.webContents.fromId(${chat}).capturePage()).toPNG().toString('base64')`)
    await writeFile(join(output, name+'.png'), Buffer.from(png, 'base64'))
    console.log(name, JSON.stringify({ width:observation.width,theme:observation.theme,rows:observation.leaves.map(l=>({text:l.text,rect:l.rect})) }))
  }
  await main(`e.nativeTheme.themeSource='dark';return true`)
  if(process.env.RADIUS_CLAUDE_CLIPPING_RECORD==='1'){
    const display=await main(`return e.screen.getAllDisplays().find(d=>d.id===${Number(process.env.CODEX_VIRTUAL_DISPLAY_ID)})`)
    const window=JSON.parse(execFileSync('/usr/bin/swift',['-e',`import CoreGraphics; import Foundation; let ws=CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements],kCGNullWindowID) as! [[String:Any]]; let own=ws.filter{($0[kCGWindowOwnerPID as String] as? Int)==${report.identity.pid} && ($0[kCGWindowLayer as String] as? Int)==0}; print(String(data:try! JSONSerialization.data(withJSONObject:own),encoding:.utf8)!)`],{encoding:'utf8'})).find(w=>w.kCGWindowBounds.Width>500)
    assert(window,'Exact owned onscreen window required')
    const b=window.kCGWindowBounds,d=display.bounds;assert(b.X>=d.x&&b.Y>=d.y&&b.X+b.Width<=d.x+d.width&&b.Y+b.Height<=d.y+d.height)
    await mkdir(join(output,'video'))
    report.capture={displayId:display.id,windowId:window.kCGWindowNumber,ownerPid:report.identity.pid,bounds:display.bounds,startedAt:Date.now(),scope:'Exact owned window; display index intentionally unused'}
    recording=spawn('/usr/sbin/screencapture',['-x','-v','-o',`-l${window.kCGWindowNumber}`,'-V',normalChatProof?'90':'50',join(output,'video/segment-000.mov')],{stdio:['ignore','ignore','pipe']})
    let log='';recording.stderr.on('data',b=>log+=b);recording.once('exit',code=>{report.capture.exitCode=code;report.capture.log=log})
    await delay(1000)
  }
  await checkpoint('01-dark-active-wide')
  const initialFetchVisible = await page(chat, `Boolean([...document.querySelectorAll('[data-streaming-style-part="interleaved-title"]')].find(e=>e.textContent.startsWith('Fetching ')))`)
  assert.equal(initialFetchVisible, mode === 'after' || mode === 'chat', 'URL-only WebFetch visibility matches the expected build')
  // Exercise the streaming-output shape as well as the initial args-only event.
  await main(`__clippingRuntime.emit('tool.output.delta',{toolId:'fetch',toolName:'WebFetch',text:'Synthetic fetching progress',tool:{kind:'browser',protocol:'native',isExploreLike:true}});return true`)
  await until(()=>page(chat,`Boolean([...document.querySelectorAll('[data-streaming-style-part="interleaved-title"]')].find(e=>e.textContent.startsWith('Fetching ')))`),'Fetching row after output')
  await checkpoint('01b-dark-fetching-wide')
  await main(`for(const w of e.BrowserWindow.getAllWindows().filter(w=>w.isVisible()))w.setSize(780,820);return true`)
  await checkpoint('02-dark-active-narrow')
  await main(`e.nativeTheme.themeSource='light';return true`)
  await checkpoint('03-light-active-narrow')
  await main(`__clippingRuntime.emit('tool.completed',{toolId:'agent',toolName:'Agent',label:'Inspected typography and fetching rows — g j p q y',tool:{kind:'subagent',protocol:'native',isExploreLike:false},result:{success:{}}});
    __clippingRuntime.emit('tool.completed',{toolId:'fetch',toolName:'WebFetch',label:'Fetched page',tool:{kind:'browser',protocol:'native',isExploreLike:true},args:{url:'https://public-documentation-reference.example.org/reference',prompt:'Read the public heading.'},result:{success:{url:'https://public-documentation-reference.example.org/reference',status_code:200,response:'Synthetic public heading. Descenders: g j p q y. No network was used.'}}});
    __clippingRuntime.emit('tool.completed',{toolId:'child-end',toolName:'ClaudeSubagentActivity',label:'Layout review finished',tool:{kind:'subagent',protocol:'native',isExploreLike:false},args:{activity:'completed',agentThreadId:'claude:synthetic:child',agentPath:'child',displayName:'Layout review',agentType:'general-purpose'}});
    __clippingRuntime.emit('message.completed',{itemId:'answer',phase:'final_answer',text:'CLAUDE_CLIPPING_FIXTURE_DONE — synthetic UI lifecycle complete.'});__clippingRuntime.turn.sender.send('browser-shell:chat.turn.end:'+__clippingRuntime.turn.id,{ok:true});return true`)
  await checkpoint('04-light-completed-narrow')
  await main(`e.nativeTheme.themeSource='dark';for(const w of e.BrowserWindow.getAllWindows().filter(w=>w.isVisible()))w.setSize(1280,820);return true`)
  await page(chat, `[...document.querySelectorAll('button')].filter(b=>/Worked/.test(b.textContent)).forEach(b=>b.click());true`)
  await checkpoint('05-dark-completed-wide')
  // The native child uses real SubagentStore serialized data. This is
  // deliberately local fixture data, not a claim that a provider ran these tools.
  const childDetail = { threadId:'claude:synthetic:child',provider:'claude-code',agentPath:'child',name:'Public documentation typography and fetching layout review',agentType:'general-purpose',model:'claude-opus-5-5',status:'running',updatedAt:Date.now(),runs:[{key:'child-run',runId:'child-run',turnIndex:0,items:[
    {kind:'tool',key:'task',runId:'child-run',callId:'task',toolName:'Task',label:'Running task',status:'started',payload:{args:{description:'Public documentation typography and fetching layout review — g j p q y'},result:{}}},
    {kind:'tool',key:'agent',runId:'child-run',callId:'agent',toolName:'Agent',label:'Inspecting typography and fetching rows — g j p q y',status:'started',tool:{kind:'subagent',protocol:'native',isExploreLike:false}},
    {kind:'tool',key:'fetch',runId:'child-run',callId:'fetch',toolName:'WebFetch',label:'Fetching page',status:'started',payload:{args:{url:'https://public-documentation-reference.example.org/reference',prompt:'Read the public heading.'}}},
  ]}] }
  if (canonicalChild) Object.assign(childDetail, canonicalChild.active)
  await main(`const fs=require('node:fs'),path=require('node:path'),hash=v=>require('node:crypto').createHash('sha256').update(v).digest('hex'),detail=${JSON.stringify(childDetail)};const dir=path.join(process.env.RADIUS_HOME,'state','codex-subagents',hash(${JSON.stringify(id)}));fs.mkdirSync(dir,{recursive:true});const data={version:1,ownerPid:process.pid,conversationId:${JSON.stringify(id)},parentRequestId:'fixture-child',detail};const file=path.join(dir,hash(detail.threadId)+'.json');fs.writeFileSync(file,JSON.stringify(data));fs.writeFileSync(file+'.summary',JSON.stringify({...data,detail:{...detail,runs:[]}}));return true`)
  if (mode === 'chat') report.syntheticClient = await main(`return (${installClaudeSubagentClientFixture.toString()})(e,require,${JSON.stringify(id)})`)
  await page(chat, `document.querySelector('[aria-label="Open subagent Layout review"]').click();true`)
  const child = await until(()=>main(`return e.webContents.getAllWebContents().find(w=>w.getURL().includes(${JSON.stringify(id)})&&w.getURL().includes('subagent='))?.id`),'native child page')
  await until(()=>page(child,`document.body.innerText.includes('Fetching') || document.body.innerText.includes('fetching')`),'child fetching card')
  await delay(1500)
  report.child = {id:child,text:await page(child,'document.body.innerText'),url:await main(`return e.webContents.fromId(${child}).getURL()`)}
  await writeFile(join(output,'06-dark-native-child.png'),Buffer.from(await main(`return(await e.webContents.fromId(${child}).capturePage()).toPNG().toString('base64')`),'base64'))
  await main(`for(const w of e.BrowserWindow.getAllWindows().filter(w=>w.isVisible()))w.setSize(780,820);return true`)
  async function childCheckpoint(name) {
    await delay(1500)
    const observation=await page(child,`(()=>{const selectors=['.codex-subagent-pane','.codex-subagent-detail-header','.codex-subagent-detail-header>span','.codex-subagent-model','header','header span','div.self-start','div.self-start>span'];return {width:innerWidth,text:document.body.innerText,elements:selectors.flatMap(selector=>[...document.querySelectorAll(selector)].map(e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {selector,text:e.textContent,rect:{x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom},clientWidth:e.clientWidth,scrollWidth:e.scrollWidth,minWidth:s.minWidth,overflow:s.overflow,display:s.display,whiteSpace:s.whiteSpace,textOverflow:s.textOverflow}}))}})()`)
    report.stages.push({name,observation,at:Date.now()})
    await writeFile(join(output,name+'.png'),Buffer.from(await main(`return(await e.webContents.fromId(${child}).capturePage()).toPNG().toString('base64')`),'base64'))
    if(mode==='after'){
      const header=observation.elements.find(e=>e.selector==='header'&&e.text.startsWith('Fetching'))
      assert(header);assert(header.scrollWidth<=header.clientWidth+1,'Fetching header must not overflow')
      const wrapper=observation.elements.find(e=>e.selector==='div.self-start>span'&&e.text.startsWith('Inspecting typography'))
      assert(wrapper);assert(wrapper.rect.width>100,'Subagent label must use its container, not a second viewport gutter')
    }
  }
  await childCheckpoint('07-dark-child-narrow')
  await main(`e.nativeTheme.themeSource='light';return true`)
  await childCheckpoint('08-light-child-narrow')
  await main(`const fs=require('node:fs'),path=require('node:path'),hash=v=>require('node:crypto').createHash('sha256').update(v).digest('hex');const dir=path.join(process.env.RADIUS_HOME,'state','codex-subagents',hash(${JSON.stringify(id)})),file=path.join(dir,hash('claude:synthetic:child')+'.json'),saved=JSON.parse(fs.readFileSync(file,'utf8'));saved.detail.status='completed';saved.detail.updatedAt=Date.now();for(const item of saved.detail.runs[0].items){item.status='completed';if(item.toolName==='WebFetch')item.payload.result={success:{url:item.payload.args.url,status_code:200,response:'Synthetic public heading. No network was used.'}}}if(${Boolean(canonicalChild)})saved.detail=${JSON.stringify(canonicalChild?.completed ?? null)};fs.writeFileSync(file,JSON.stringify(saved));fs.writeFileSync(file+'.summary',JSON.stringify({...saved,detail:{...saved.detail,runs:[]}}));return true`)
  await until(()=>page(child,`!document.body.innerText.includes('Working for')`),'child lifecycle settles')
  await page(child,`[...document.querySelectorAll('button')].filter(b=>/Worked/.test(b.textContent)).forEach(b=>b.click());true`)
  await delay(1000)
  await writeFile(join(output,'09-child-completed.png'),Buffer.from(await main(`return(await e.webContents.fromId(${child}).capturePage()).toPNG().toString('base64')`),'base64'))
  report.childFinal=await page(child,'document.body.innerText')
  assert(report.childFinal.includes('Fetched') || normalChatProof && report.childFinal.includes('not a live Claude response'))
  if (mode === 'chat') {
    await main(`e.nativeTheme.themeSource='dark';for(const w of e.BrowserWindow.getAllWindows().filter(w=>w.isVisible()))w.setSize(1280,820);return true`)
    const enterText = async (webContentsId, text) => {
      await page(webContentsId, `(()=>{const editor=document.querySelector('[contenteditable="true"]');if(!editor)throw Error('Native chat composer missing');editor.focus();return true})()`)
      await main(`e.webContents.fromId(${webContentsId}).insertText(${JSON.stringify(text)});return true`)
      await until(() => page(webContentsId, `document.querySelector('[contenteditable="true"]')?.textContent.includes(${JSON.stringify(text)})`), 'composer text input')
    }
    await enterText(chat, 'PARENT DRAFT — keep this text and parent binding unchanged')
    const parentBefore = await page(chat, `({text:document.body.innerText,draft:document.querySelector('[contenteditable="true"]').textContent,url:location.href})`)
    await enterText(child, 'Check g j p q y once more in this same subagent.')
    await childCheckpoint('10-child-composer-ready')
    await until(() => page(child, `Boolean(document.querySelector('button[aria-label="Send message"]:not(:disabled)'))`), 'real child send available')
    await page(child, `document.querySelector('button[aria-label="Send message"]:not(:disabled)').click();true`)
    await until(() => page(child, `Boolean(document.querySelector('[data-permission-approval-card]'))`), 'child permission card')
    assert.equal(await page(child, `Boolean(document.querySelector('[data-subagent-chat] [role="status"]'))`), false, 'Running approval must not duplicate the busy capability banner')
    assert.equal(await page(child, `document.querySelector('[contenteditable="true"]')?.getAttribute('data-placeholder') === 'Message…' || document.querySelector('[data-placeholder="Message…"]') !== null`), true, 'Narrow child composer uses the short placeholder')
    await childCheckpoint('11-child-permission')
    report.permissionTitle = await page(child, `document.querySelector('[data-permission-approval-card]')?.textContent`)
    assert(report.permissionTitle.includes('Layout review'), 'Approval must identify the exact child')
    const approval = await page(child, `[...document.querySelectorAll('button')].filter(b=>!b.disabled).map(b=>({label:b.getAttribute('aria-label'),text:b.textContent}))`)
    report.permissionButtons = approval
    await page(child, `(()=>{const button=document.querySelector('[data-permission-approval-card] button[aria-label="Allow once"]:not(:disabled)');if(!button)throw Error('Unambiguous child approval button missing');button.click();return true})()`)
    await until(() => page(child, `document.body.innerText.includes('CHILD_FOLLOWUP_DONE')`), 'same child final answer')
    await until(() => main(`return __claudeSubagentProof.done || __claudeSubagentProof.error`), 'synthetic SDK completion')
    report.childSend = await main(`const p=__claudeSubagentProof;return {parentUnchanged:JSON.stringify({events:p.parentEvents,ends:p.parentEnds})===p.parentSnapshot,childInputs:p.childInputs,permission:p.permission,error:p.error,done:p.done}`)
    assert.equal(report.childSend.error,null);assert.equal(report.childSend.parentUnchanged,true);assert.equal(report.childSend.childInputs.length,1);assert.equal(report.childSend.childInputs[0].agentId,'child');assert.equal(report.childSend.permission,'allow')
    const parentAfter = await page(chat, `({text:document.body.innerText,draft:document.querySelector('[contenteditable="true"]').textContent,url:location.href})`)
    assert.deepEqual(parentAfter,parentBefore,'Child send must not change the parent transcript, draft or binding')
    report.parentIsolation = { before: parentBefore, after: parentAfter }
    await childCheckpoint('12-child-followup-complete')
    await enterText(child, 'CHILD DRAFT — survives this child page reload')
    await main(`e.webContents.fromId(${child}).reload();return true`)
    await until(() => page(child, `document.body.innerText.includes('CHILD_FOLLOWUP_DONE') && document.body.innerText.includes('Check g j p q y once more in this same subagent.')`), 'durable child history after reload')
    await until(() => page(child, `document.querySelector('[contenteditable="true"]')?.textContent.includes('CHILD DRAFT — survives this child page reload')`), 'surface-local child draft after reload')
    assert.equal(await page(child, 'document.title'), 'Subagent — Layout review')
    assert.equal(await main('return __claudeSubagentProof.childInputs.length'), 1, 'Reload must not resend native child input')
    assert.deepEqual(await page(chat, `({text:document.body.innerText,draft:document.querySelector('[contenteditable="true"]').textContent,url:location.href})`), parentBefore)
    await childCheckpoint('13-child-reload-persisted')
    report.reloadPersistence = { history: true, childDraft: true, parentUnchanged: true, nativeInputCount: 1 }
    report.proofLimitations = ['Real packaged main/preload/renderer/send/permission/persistence paths with synthetic SDK client and child history boundary.', 'No live provider or production authentication claim.', 'Child send requires an idle local child and parent; no queue, steer, attachments or provider/model controls exposed. Unsupported remote/provider context reports a reason.', 'No user Stop route; a five-minute backend safety deadline bounds scoped execution. Shared normal-chat layout is not full ordinary-chat feature parity.']
    await delay(5000)
    if (report.capture) {
      report.capture.proofFinishedAt = Date.now()
      assert(report.capture.proofFinishedAt < report.capture.startedAt + 88_000, 'Movie must cover the complete send, approval, completion and post-roll')
    }
  }
  if(recording){await new Promise(done=>recording.exitCode!==null?done():recording.once('exit',done));assert.equal(recording.exitCode,0);report.capture.finishedAt=Date.now()}
  report.ok = true
} catch (error) { report.ok = false; report.error = String(error.stack || error); console.error(report.error); process.exitCode = 1 }
finally { if(recording&&recording.exitCode===null)recording.kill('SIGINT');await writeFile(join(output,'result.json'),JSON.stringify(report,null,2)); socket.close() }
