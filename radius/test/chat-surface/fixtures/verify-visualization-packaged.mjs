#!/usr/bin/env node
/* global Buffer, URL, WebSocket, clearTimeout, console, process, setTimeout */
// Replay a synthetic completed conversation through the genuine packaged chat.
// Requires an owned isolated-display launcher; never touches a production profile.
import assert from 'node:assert/strict'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

assert(process.env.RADIUS_VISUALIZATION_ISOLATED_HOST === '1' && process.env.CODEX_VIRTUAL_DISPLAY_ID)
const [inspectorUrl, outputArg, mode = 'before'] = process.argv.slice(2)
assert(inspectorUrl && outputArg)
assert(['before', 'after'].includes(mode))
assert.equal(new URL(inspectorUrl).hostname, '127.0.0.1')
const output = resolve(outputArg)
await mkdir(output, { recursive: false, mode: 0o700 })
const socket = new WebSocket(inspectorUrl)
await new Promise((done, reject) => { socket.addEventListener('open', done, { once: true }); socket.addEventListener('error', reject, { once: true }) })
let sequence = 0
const pending = new Map()
socket.addEventListener('message', message => {
  const data = JSON.parse(message.data), request = pending.get(data.id)
  if (!request) return
  pending.delete(data.id)
  clearTimeout(request.timer)
  if (data.error || data.result?.exceptionDetails) request.reject(new Error(JSON.stringify(data.error ?? data.result.exceptionDetails)))
  else request.done(data.result.result.value)
})
const evaluate = expression => new Promise((done, reject) => {
  const id = ++sequence
  const timer = setTimeout(() => { pending.delete(id); reject(new Error('Inspector request timed out')) }, 20000)
  pending.set(id, { done, reject, timer })
  socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }))
})
const main = body => evaluate(`(async()=>{const require=process.getBuiltinModule('module').createRequire(process.cwd()+'/package.json');const e=require('electron');${body}})()`)
const inPage = (id, expression) => main(`return e.webContents.fromId(${Number(id)}).executeJavaScript(${JSON.stringify(expression)})`)
async function until(read, label) {
  const deadline = Date.now() + 45000
  let error
  while (Date.now() < deadline) {
    try { const value = await read(); if (value) return value } catch (caught) { error = caught }
    await delay(150)
  }
  throw Error(`Timed out: ${label}: ${error?.message ?? ''}`)
}
const report = { mode, setup: 'Synthetic canonical conversation and local HTML artifact in genuine packaged Radius UI; no production login or live model turn.', stages: [] }
try {
  report.identity = await main(`return {version:e.app.getVersion(),packaged:e.app.isPackaged,profile:e.app.getPath('userData'),radiusHome:process.env.RADIUS_HOME,testBridge:process.env.BSHELL_TEST_BRIDGE,pid:process.pid,asarSha256:require('node:crypto').createHash('sha256').update(require('original-fs').readFileSync(e.app.getAppPath())).digest('hex')}`)
  assert.equal(report.identity.packaged, true)
  assert.equal(report.identity.testBridge, '1')
  assert(report.identity.radiusHome)
  if (mode === 'before') {
    assert.equal(report.identity.version, '0.1.101-nightly.70')
    assert.equal(report.identity.asarSha256, 'acc2ba67de5993e0cda3851086ee3960ed4f184292641f98d4ba4a1541128705')
  }
  await main(`globalThis.visualizationProbeConsole=[];const watch=w=>w.on('console-message',(_event,level,message)=>{if(level>=2)globalThis.visualizationProbeConsole.push({id:w.id,level,message})});e.webContents.getAllWebContents().forEach(watch);e.app.on('web-contents-created',(_event,w)=>watch(w));return true`)
  const artifact = join(output, 'counter.html')
  await writeFile(artifact, await readFile(new URL('./visualization-chart.html', import.meta.url)))
  const now = Date.now(), conversationId = `visualization-fixture-${now}`, turnId = `${conversationId}-turn`, runId = `${conversationId}-run`
  const answer = `Here is the interactive chart using synthetic sample data.\n\n\uE200visualize\uE202${JSON.stringify({ path: artifact, title: 'Monthly usage' })}\uE201\n\nVISUALIZATION_COMPLETE`
  const hostId = await until(() => main(`return e.BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('/out/renderer/'))?.webContents.id`), 'host')
  await until(() => inPage(hostId, 'Boolean(window.__browserShellBenchmark?.seedChatConversation&&window.browserShell&&window.webContents)'), 'fixture bridge')
  const tabId = await inPage(hostId, `window.webContents.createTab({url:'about:blank',active:true,reusePrewarmed:false}).id`)
  report.conversationId = conversationId
  await inPage(hostId, `(async()=>{
    window.__browserShellBenchmark.seedChatConversation({browserTabId:${tabId},conversationId:${JSON.stringify(conversationId)},label:'Visualization verification'});
    const state=JSON.parse(localStorage.getItem('browser-shell.chat.host.v2'));
    const [scopeId,conversations]=Object.entries(state.conversationsByScopeId).find(([,cs])=>cs.some(c=>c.id===${JSON.stringify(conversationId)}));
    const conversation=conversations.find(c=>c.id===${JSON.stringify(conversationId)});
    const persistenceRootPath=conversation.workspace?.persistenceRootPath||state.tabExtrasById?.[${tabId}]?.persistenceRootPath||scopeId;
    await window.browserShell.saveChatHistory({scopeId,sessionId:conversation.id,persistenceRootPath,state:{messages:[
      {id:'user',role:'user',parts:[{type:'text',text:'Show an interactive chart of monthly sample usage.'}],createdAt:${now},metadata:{activeTurnIndex:0,turnId:${JSON.stringify(turnId)}}},
      {id:'answer',role:'assistant',parts:[{type:'text',text:${JSON.stringify(answer)}}],createdAt:${now+1000},metadata:{turnId:${JSON.stringify(turnId)},runId:${JSON.stringify(runId)}}}
    ],persistence:{updatedAt:Date.now()}}});return true;
  })()`)
  const events = ['turn.started', 'message.completed', 'turn.completed'].map((kind, index) => ({ protocol: 'radius.agent.event', version: 1,
    eventId: `${turnId}:${index+1}`, conversationId, turnId, runId, source: 'codex', seq: index+1, createdAt: now+index*500,
    kind, status: index ? 'completed' : 'running', payload: index === 1 ? { itemId: 'answer', phase: 'final_answer', text: answer, startedAtMs: now } : {} }))
  await main(`const db=new(require('node:sqlite').DatabaseSync)(require('node:path').join(process.env.RADIUS_HOME,'state','agent-chat.sqlite'));
    db.exec('PRAGMA busy_timeout=5000;BEGIN IMMEDIATE');try{
    db.prepare('INSERT INTO turns(id,conversation_id,request_id,status,model,active_turn_index,created_at,completed_at) VALUES(?,?,?,?,?,?,?,?)').run(${JSON.stringify(turnId)},${JSON.stringify(conversationId)},${JSON.stringify(turnId)},'completed','synthetic-visualization-fixture',0,${now},${now+1000});
    const insert=db.prepare('INSERT INTO events(turn_id,seq,event_id,kind,created_at,payload_json) VALUES(?,?,?,?,?,?)');
    for(const event of ${JSON.stringify(events)})insert.run(event.turnId,event.seq,event.eventId,event.kind,event.createdAt,JSON.stringify(event));db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error}finally{db.close()}return true;`)
  await inPage(hostId, `window.webContents.fromId(${tabId}).loadURL(${JSON.stringify(`radius://chat/?id=${conversationId}`)})`)
  const pageId = await until(() => main(`return e.webContents.getAllWebContents().find(w=>w.getURL().includes(${JSON.stringify(conversationId)}))?.id`), 'chat target')
  const inspect = () => inPage(pageId, `({text:document.body.innerText,previews:document.querySelectorAll('.radius-viz').length,iframes:[...document.querySelectorAll('.radius-viz iframe')].map(f=>({src:f.src,rect:f.getBoundingClientRect().toJSON()})),errors:[...document.querySelectorAll('.radius-viz-error')].map(e=>e.textContent),ready:[...document.querySelectorAll('.radius-viz button')].some(b=>b.textContent==='Design controls'&&!b.disabled)})`)
  const frame = body => main(`const frame=e.webContents.fromId(${pageId}).mainFrame.framesInSubtree.find(f=>f.name.startsWith('radius-visualization-'));if(!frame)throw Error('No preview frame');return frame.executeJavaScript(${JSON.stringify(body)})`)
  const canvasColor = () => frame(`(() => {
    const probe=document.createElement('span');probe.style.backgroundColor='var(--background)';document.body.append(probe);
    const color=getComputedStyle(probe).backgroundColor;probe.remove();return color;
  })()`)
  const assertCanvasMatchesHost = async label => {
    const host = await inPage(pageId, `(() => {
      for(let node=document.querySelector('.radius-viz');node;node=node.parentElement){
        const color=getComputedStyle(node).backgroundColor;
        if(color.startsWith('rgb('))return color;
      }throw Error('No opaque chat canvas');
    })()`)
    await until(async()=>await canvasColor()===host, `${label} canvas match`)
    ;(report.canvasMatches ??= []).push({label,host,frame:await canvasColor()})
  }
  const assertRenderedMarch = async expected => {
    const labels = await until(() => frame(`(() => {
      const labels=[];
      const visit=root=>{for(const node of root.querySelectorAll('*')){
        if(node.localName==='text'&&node.closest('svg')&&node.getBoundingClientRect().width>0)labels.push(node.textContent.trim());
        if(node.shadowRoot)visit(node.shadowRoot);
      }};
      visit(document.querySelector('[data-viz-container]'));
      return labels.includes('Mar')&&labels.includes(${JSON.stringify(String(expected))})?labels:null;
    })()`), `rendered March label ${expected} GB`)
    ;(report.renderedMarch ??= []).push({ expected, labels })
  }
  async function checkpoint(name) {
    await delay(process.env.RADIUS_VISUALIZATION_RECORDER ? 3000 : 1200)
    const observation = await inspect()
    report.stages.push({ name, observation })
    report.console = await main("return globalThis.visualizationProbeConsole.filter(entry=>!entry.message.includes('sentry-ipc')&&!entry.message.includes('Sentry SDK'))")
    report.frames = await main(`return e.webContents.fromId(${pageId}).mainFrame.framesInSubtree.map(f=>({url:f.url,name:f.name}))`)
    const png = await main(`return(await e.webContents.fromId(${pageId}).capturePage()).toPNG().toString('base64')`)
    await writeFile(join(output, `${name}.png`), Buffer.from(png, 'base64'))
    await writeFile(join(output, 'result.json'), JSON.stringify(report, null, 2))
    console.log(JSON.stringify({ name, observation, frames: report.frames, console: report.console }))
    return observation
  }
  await until(async()=>{const state=await inspect();return state.text.includes('VISUALIZATION_COMPLETE')&&state.previews===1}, 'hydrated visualization')
  await delay(12000)
  const initial = await checkpoint('preview')
  if (mode === 'before') {
    assert.equal(await frame("document.querySelector('[data-viz-container]').childElementCount"), 0, 'Chart should be blank on the affected baseline')
    assert(report.console.some(entry=>entry.message.includes('persistent.oaistatic.com')&&entry.message.includes('Content Security Policy')), 'Expected the blocked chart module diagnostic')
  } else {
    assert.equal(initial.errors.length, 0)
    assert.equal(initial.ready, true)
    report.chart = await frame(`(() => {
      const rendered = [];
      const visit = root => { for (const node of root.querySelectorAll('*')) {
        if (['svg', 'canvas'].includes(node.localName)) rendered.push({ tag: node.localName, width: node.getBoundingClientRect().width, height: node.getBoundingClientRect().height });
        if (node.shadowRoot) visit(node.shadowRoot);
      } };
      visit(document.querySelector('[data-viz-container]'));
      return rendered;
    })()`)
    assert(report.chart.some(node => node.width > 100 && node.height > 100), 'Actual chart graphics must render')
    assert.equal(await frame("document.getElementById('value').textContent"), '0')
    await assertRenderedMarch(31)
    if (process.env.RADIUS_VISUALIZATION_BUTTON_REVIEW) {
      await assertCanvasMatchesHost('light')
      await inPage(pageId, "document.querySelector('.radius-viz').style.backgroundColor='rgb(10, 20, 30)'")
      await until(async()=>await canvasColor()==='rgb(10, 20, 30)', 'surface-local color update')
      report.localCanvasUpdate=await canvasColor()
      await inPage(pageId, "document.querySelector('.radius-viz').style.removeProperty('background-color')")
      await assertCanvasMatchesHost('light restored')
      await inPage(pageId, "const style=document.createElement('style');style.id='canvas-theme-probe';style.textContent='.canvas-theme-probe{background-color:rgb(22,33,44)}';document.head.append(style);document.querySelector('.radius-viz').classList.add('canvas-theme-probe')")
      await until(async()=>await canvasColor()==='rgb(22, 33, 44)', 'surface-local class update')
      report.localCanvasClassUpdate=await canvasColor()
      await inPage(pageId, "document.querySelector('.radius-viz').classList.remove('canvas-theme-probe');document.getElementById('canvas-theme-probe').remove()")
      await assertCanvasMatchesHost('light class restored')
      report.customCanvas = await frame(`(() => {
        const root=document.documentElement,probe=document.createElement('span');probe.style.backgroundColor='var(--background)';document.body.append(probe);
        root.style.setProperty('--color-background-primary','rgb(70, 80, 90)');const primary=getComputedStyle(probe).backgroundColor;
        root.style.setProperty('--background','rgb(90, 80, 70)');const background=getComputedStyle(probe).backgroundColor;
        root.style.removeProperty('--background');root.style.removeProperty('--color-background-primary');probe.remove();return {primary,background};
      })()`)
      assert.deepEqual(report.customCanvas,{primary:'rgb(70, 80, 90)',background:'rgb(90, 80, 70)'})
      report.buttonStyles = await frame(`(() => {
        const button=document.getElementById('increment'),style=getComputedStyle(button);
        const override=document.createElement('style');override.textContent='.artifact-custom-button{border-radius:2px;background:rgb(12,34,56)}';document.head.append(override);
        const custom=document.createElement('button');custom.className='artifact-custom-button';document.body.append(custom);
        const customStyle=getComputedStyle(custom);
        const result={className:button.className,height:button.getBoundingClientRect().height,radius:style.borderRadius,font:style.fontFamily,color:style.color,background:style.backgroundColor,transition:style.transitionDuration,customRadius:customStyle.borderRadius,customBackground:customStyle.backgroundColor};
        custom.remove();override.remove();button.disabled=true;result.disabledOpacity=getComputedStyle(button).opacity;button.disabled=false;return result;
      })()`)
      assert.equal(report.buttonStyles.className, '', 'Exercise the production fallback, not fixture styling')
      assert(report.buttonStyles.height >= 32)
      assert.equal(report.buttonStyles.radius, '6px')
      assert.equal(report.buttonStyles.customRadius, '2px')
      assert.equal(report.buttonStyles.customBackground, 'rgb(12, 34, 56)')
      assert.equal(report.buttonStyles.disabledOpacity, '0.4')
      const iframeRect=(await inspect()).iframes[0].rect
      const buttonRect=await frame("document.getElementById('increment').getBoundingClientRect().toJSON()")
      const point={x:Math.round(iframeRect.x+buttonRect.x+buttonRect.width/2),y:Math.round(iframeRect.y+buttonRect.y+buttonRect.height/2)}
      await main(`const d=e.webContents.fromId(${pageId}).debugger;d.attach('1.3');await d.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});await d.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',...${JSON.stringify(point)}});return true`)
      await until(()=>frame("document.getElementById('increment').matches(':hover')"),'button hover')
      await checkpoint('button-hover')
      await main(`await e.webContents.fromId(${pageId}).debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});return true`)
      await frame("document.getElementById('increment').focus()")
      await until(()=>frame("document.getElementById('increment').matches(':focus-visible')"),'keyboard focus')
      report.buttonFocus=await frame("({outline:getComputedStyle(document.getElementById('increment')).outlineStyle,width:getComputedStyle(document.getElementById('increment')).outlineWidth})")
      assert.equal(report.buttonFocus.outline, 'solid')
      assert.equal(report.buttonFocus.width, '2px')
      await checkpoint('button-focus')
      await main(`const d=e.webContents.fromId(${pageId}).debugger;await d.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\\r',unmodifiedText:'\\r',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});await d.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});return true`)
    } else await frame("document.getElementById('increment').click()")
    await until(()=>frame("document.getElementById('status').textContent==='Saved'"), 'saved interactive state')
    await assertRenderedMarch(32)
    await checkpoint('interactive-saved')
    await main(`e.webContents.fromId(${pageId}).reload();return true`)
    await until(async()=>{const state=await inspect();return state.ready&&await frame("document.getElementById('value').textContent==='1'")}, 'restored visualization state')
    await assertRenderedMarch(32)
    await checkpoint('restored')
    if (process.env.RADIUS_VISUALIZATION_BUTTON_REVIEW) {
      await main("e.nativeTheme.themeSource='dark';return true")
      await until(()=>frame("document.documentElement.dataset.theme==='dark'"),'dark theme propagation')
      await assertCanvasMatchesHost('dark')
      report.darkButton=await frame("({color:getComputedStyle(document.getElementById('increment')).color,background:getComputedStyle(document.getElementById('increment')).backgroundColor,radius:getComputedStyle(document.getElementById('increment')).borderRadius})")
      assert.notEqual(report.darkButton.color, report.buttonStyles.color)
      assert.notEqual(report.darkButton.background, report.buttonStyles.background)
      assert.equal(report.darkButton.radius, '6px')
      await assertRenderedMarch(32)
      await checkpoint('dark-restored')
      try {
        await main(`const w=e.webContents.fromId(${pageId}),d=w.debugger,url=w.mainFrame.framesInSubtree.find(f=>f.name.startsWith('radius-visualization-')).url;
          const {targetInfos}=await d.sendCommand('Target.getTargets');const target=targetInfos.find(t=>t.url===url);if(!target)throw Error('Owned visualization target absent');
          const {sessionId}=await d.sendCommand('Target.attachToTarget',{targetId:target.targetId,flatten:true});
          await d.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]},sessionId);return true`)
        report.reducedMotion=await frame("({matches:matchMedia('(prefers-reduced-motion: reduce)').matches,transition:getComputedStyle(document.getElementById('increment')).transitionDuration})")
        assert.equal(report.reducedMotion.matches, true)
        assert.equal(report.reducedMotion.transition, '0s')
      } finally {
        await main(`e.webContents.fromId(${pageId}).debugger.detach();return true`)
      }
    }
    report.security = await frame(`(async () => {
      let parentBlocked = false;
      try { void parent.document.body } catch { parentBlocked = true }
      const violations = [];
      const listen = event => violations.push({ directive: event.effectiveDirective, uri: event.blockedURI });
      document.addEventListener('securitypolicyviolation', listen);
      const script = document.createElement('script');
      const rejected = new Promise(resolve => { script.onerror = () => resolve(true); script.onload = () => resolve(false) });
      script.src = 'https://persistent.oaistatic.com/not-a-visualization.js';
      document.body.appendChild(script);
      const scriptBlocked = await rejected;
      script.remove();
      let fetchBlocked = false;
      try { await fetch('https://persistent.oaistatic.com/plugins/visualize/charts/1.8.1/element.js') } catch { fetchBlocked = true }
      await new Promise(resolve => setTimeout(resolve, 50));
      document.removeEventListener('securitypolicyviolation', listen);
      return { parentBlocked, scriptBlocked, fetchBlocked, nodeUnavailable: typeof require === 'undefined', violations };
    })()`)
    assert.equal(report.security.parentBlocked, true)
    assert.equal(report.security.scriptBlocked, true)
    assert.equal(report.security.fetchBlocked, true)
    assert.equal(report.security.nodeUnavailable, true)
    assert(report.security.violations.some(entry => entry.directive === 'script-src-elem'))
    assert(report.security.violations.some(entry => entry.directive === 'connect-src'))
  }
  report.ok = true
} catch (error) {
  report.ok = false
  report.error = String(error.stack || error)
  process.exitCode = 1
} finally {
  await writeFile(join(output, 'result.json'), JSON.stringify(report, null, 2))
  socket.close()
}
