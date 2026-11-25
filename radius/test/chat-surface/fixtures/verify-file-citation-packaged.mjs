#!/usr/bin/env node
// Isolated-display/guest synthetic conversation in the genuine packaged UI.
// The coordinator launches Radius with its supported local test-account setup.
// This does not launch Radius, stage credentials, invoke a model, or replace UI.
import assert from 'node:assert/strict'
import { mkdir, writeFile, copyFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

assert(process.env.RADIUS_TART_GUEST === '1' || (process.env.RADIUS_CITATION_ISOLATED_HOST === '1' && process.env.CODEX_VIRTUAL_DISPLAY_ID), 'Requires disposable guest or owned isolated-display launcher')
const [inspectorUrl, outputArg, mode = 'before'] = process.argv.slice(2)
assert(inspectorUrl && outputArg, 'Usage: verify-file-citation-packaged.mjs <main-inspector-websocket> <new-output-directory> [before|after]')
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
const report = { mode, setup: 'Synthetic persisted Codex conversation and innocuous workbook; genuine packaged Radius UI. No production login or model execution claimed.', stages: [] }
try {
  report.identity = await main(`return {version:e.app.getVersion(),packaged:e.app.isPackaged,profile:e.app.getPath('userData'),radiusHome:process.env.RADIUS_HOME,testBridge:process.env.BSHELL_TEST_BRIDGE,pid:process.pid,asarSha256:require('node:crypto').createHash('sha256').update(require('original-fs').readFileSync(e.app.getAppPath())).digest('hex')}`)
  assert.equal(report.identity.packaged, true)
  assert.equal(report.identity.testBridge, '1', 'Coordinator must launch the isolated test fixture')
  assert(report.identity.radiusHome)
  if (mode === 'before') {
    assert.equal(report.identity.version, '0.1.101-nightly.70')
    assert.equal(report.identity.asarSha256, 'acc2ba67de5993e0cda3851086ee3960ed4f184292641f98d4ba4a1541128705')
  }
  const fixture = join(output, 'workbook')
  for (const directory of ['', '_rels', 'xl', 'xl/_rels', 'xl/worksheets']) await mkdir(join(fixture, directory), { recursive: true })
  const files = {
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Synthetic Report" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Synthetic report — no personal data</t></is></c></row></sheetData></worksheet>',
  }
  for (const [name, text] of Object.entries(files)) await writeFile(join(fixture, name), text)
  const filePath = join(output, 'report.xlsx')
  const zip = spawnSync('/usr/bin/zip', ['-q', filePath, ...Object.keys(files)], { cwd: fixture, encoding: 'utf8' })
  assert.equal(zip.status, 0, zip.stderr)
  const specialPath = join(output, 'report #1?50%:123.xlsx')
  await copyFile(filePath, specialPath)
  const now = Date.now(), conversationId = `citation-fixture-${now}`, turnId = `${conversationId}-turn`, runId = `${conversationId}-run`
  const answer = `Here is the synthetic report.\n\nDone &amp; saved \\*locally\\*. :codex-file-citation{path="${filePath}" artifact_kind="workbook" purpose="output"}\n\nFilename delimiter check: :codex-file-citation{path="${specialPath}" artifact_kind="workbook" purpose="output"}`
  const hostId = await until(() => main(`return e.BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('/out/renderer/'))?.webContents.id`), 'host')
  await until(() => inPage(hostId, 'Boolean(window.__browserShellBenchmark?.seedChatConversation&&window.browserShell&&window.webContents)'), 'fixture bridge')
  const tabId = await inPage(hostId, `window.webContents.createTab({url:'about:blank',active:true,reusePrewarmed:false}).id`)
  report.conversationId = conversationId
  report.filePath = filePath
  await inPage(hostId, `(async()=>{
    window.__browserShellBenchmark.seedChatConversation({browserTabId:${tabId},conversationId:${JSON.stringify(conversationId)},label:'Synthetic file citation — real Radius UI'});
    const state=JSON.parse(localStorage.getItem('browser-shell.chat.host.v2'));
    const [scopeId,conversations]=Object.entries(state.conversationsByScopeId).find(([,cs])=>cs.some(c=>c.id===${JSON.stringify(conversationId)}));
    const conversation=conversations.find(c=>c.id===${JSON.stringify(conversationId)});
    const persistenceRootPath=conversation.workspace?.persistenceRootPath||state.tabExtrasById?.[${tabId}]?.persistenceRootPath||scopeId;
    await window.browserShell.saveChatHistory({scopeId,sessionId:conversation.id,persistenceRootPath,state:{messages:[
      {id:'user',role:'user',parts:[{type:'text',text:'Synthetic fixture: show the report.xlsx output citation.'}],createdAt:${now},metadata:{activeTurnIndex:0,turnId:${JSON.stringify(turnId)}}},
      {id:'answer',role:'assistant',parts:[{type:'text',text:${JSON.stringify(answer)}}],createdAt:${now+1000},metadata:{turnId:${JSON.stringify(turnId)},runId:${JSON.stringify(runId)}}}
    ],persistence:{updatedAt:Date.now()}}});return true;
  })()`)
  const events = ['turn.started', 'message.completed', 'turn.completed'].map((kind, index) => ({ protocol: 'radius.agent.event', version: 1,
    eventId: `${turnId}:${index+1}`, conversationId, turnId, runId, source: 'codex', seq: index+1, createdAt: now+index*500,
    kind, status: index ? 'completed' : 'running', payload: index === 1 ? { itemId: 'answer', phase: 'final_answer', text: answer, startedAtMs: now } : {} }))
  await main(`const db=new(require('node:sqlite').DatabaseSync)(require('node:path').join(process.env.RADIUS_HOME,'state','agent-chat.sqlite'));
    db.exec('PRAGMA busy_timeout=5000;BEGIN IMMEDIATE');try{
    db.prepare('INSERT INTO turns(id,conversation_id,request_id,status,model,active_turn_index,created_at,completed_at) VALUES(?,?,?,?,?,?,?,?)').run(${JSON.stringify(turnId)},${JSON.stringify(conversationId)},${JSON.stringify(turnId)},'completed','synthetic-citation-fixture',0,${now},${now+1000});
    const insert=db.prepare('INSERT INTO events(turn_id,seq,event_id,kind,created_at,payload_json) VALUES(?,?,?,?,?,?)');
    for(const event of ${JSON.stringify(events)})insert.run(event.turnId,event.seq,event.eventId,event.kind,event.createdAt,JSON.stringify(event));db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error}finally{db.close()}return true;`)
  await inPage(hostId, `window.webContents.fromId(${tabId}).loadURL(${JSON.stringify(`radius://chat/?id=${conversationId}`)})`)
  const pageId = await until(() => main(`return e.webContents.getAllWebContents().find(w=>w.getURL().includes(${JSON.stringify(conversationId)}))?.id`), 'chat target')
  const inspect = () => inPage(pageId, `({text:document.body.innerText,links:[...document.querySelectorAll('[data-chat-file-link]')].map(a=>({text:a.textContent,href:a.getAttribute('href')}))})`)
  async function checkpoint(name, id = pageId) {
    await delay(1200)
    const observation = await inspect()
    report.stages.push({ name, observation })
    const png = await main(`return(await e.webContents.fromId(${id}).capturePage()).toPNG().toString('base64')`)
    await writeFile(join(output, `${name}.png`), Buffer.from(png, 'base64'))
    return observation
  }
  await until(async()=>{const state=await inspect();return state.text.includes('Here is the synthetic report.')}, 'hydrated assistant message')
  const initial = await checkpoint('citation')
  if (mode === 'before') {
    assert(initial.text.includes(':codex-file-citation{'))
    assert.equal(initial.links.length, 0)
  } else {
    assert(!initial.text.includes(':codex-file-citation{'))
    assert(initial.links.some(link=>link.text.includes('report.xlsx')))
    await inPage(pageId, `document.querySelector('[data-chat-file-link]').click()`)
    const viewerId = await until(() => main(`return e.webContents.getAllWebContents().find(w=>{try{const u=new URL(w.getURL());return ((u.protocol==='radius:'&&u.hostname==='files')||u.protocol==='chrome-extension:')&&u.searchParams.get('path')===${JSON.stringify(filePath)}}catch{return false}})?.id`), 'real file-viewer navigation')
    report.viewerUrl = await main(`return e.webContents.fromId(${viewerId}).getURL()`)
    await checkpoint('opened-report', viewerId)
    await inPage(pageId, `[...document.querySelectorAll('[data-chat-file-link]')].find(a=>a.textContent.includes('report #1')).click()`)
    const specialViewerId = await until(() => main(`return e.webContents.getAllWebContents().find(w=>{try{const u=new URL(w.getURL());return ((u.protocol==='radius:'&&u.hostname==='files')||u.protocol==='chrome-extension:')&&u.searchParams.get('path')===${JSON.stringify(specialPath)}}catch{return false}})?.id`), 'filename delimiter navigation')
    report.specialViewerUrl = await main(`return e.webContents.fromId(${specialViewerId}).getURL()`)
    await checkpoint('opened-special-report', specialViewerId)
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
