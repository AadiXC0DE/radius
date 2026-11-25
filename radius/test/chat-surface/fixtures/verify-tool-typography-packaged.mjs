// Genuine packaged UI, synthetic completed canonical turn; no model/command execution.
import assert from 'node:assert/strict'
import { mkdir, writeFile, access } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { toolTypographyFixture, inspectToolTypography } from './tool-typography.mjs'
import { insertToolTypographyJournal } from './tool-typography-journal.mjs'
assert(process.env.RADIUS_TYPOGRAPHY_ISOLATED_HOST === '1' && process.env.CODEX_VIRTUAL_DISPLAY_ID)
const [inspectorUrl, outputArg, mode = 'before'] = process.argv.slice(2)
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
  pending.delete(data.id); clearTimeout(request.timer)
  if (data.error || data.result?.exceptionDetails) request.reject(Error(JSON.stringify(data.error ?? data.result.exceptionDetails)))
  else request.done(data.result.result.value)
})
const evaluate = expression => new Promise((done, reject) => {
  const id = ++sequence
  const timer = setTimeout(() => { pending.delete(id); reject(Error('Inspector timeout')) }, 20000)
  pending.set(id, { done, reject, timer })
  socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }))
})
const main = body => evaluate(`(async()=>{const require=process.getBuiltinModule('module').createRequire(process.cwd()+'/package.json');const e=require('electron');${body}})()`)
const page = (id, expression) => main(`return e.webContents.fromId(${Number(id)}).executeJavaScript(${JSON.stringify(expression)})`)
async function until(read, label) {
  const deadline = Date.now() + 45000
  let error
  while (Date.now() < deadline) {
    try { const value = await read(); if (value) return value } catch (caught) { error = caught }
    await delay(150)
  }
  throw Error(`Timed out: ${label}: ${error?.message ?? ''}`)
}
const report = { mode, setup: 'Synthetic canonical completed turn and local test account; genuine packaged Radius UI, no model/command execution.', stages: [] }
let recording
try {
  report.identity = await main(`return {version:e.app.getVersion(),packaged:e.app.isPackaged,profile:e.app.getPath('userData'),radiusHome:process.env.RADIUS_HOME,pid:process.pid,asarSha256:require('node:crypto').createHash('sha256').update(require('original-fs').readFileSync(e.app.getAppPath())).digest('hex')}`)
  assert.equal(report.identity.packaged, true)
  if (mode === 'before') assert.equal(report.identity.asarSha256, 'acc2ba67de5993e0cda3851086ee3960ed4f184292641f98d4ba4a1541128705')
  const now = Date.now() - 60000, archivePath = join(output, 'synthetic-output.txt')
  await writeFile(archivePath, 'Harmless synthetic output; no command was executed.\n'.repeat(3000))
  const fixture = toolTypographyFixture({ now, archivePath })
  const { conversationId, turnId, runId, events } = fixture
  report.fixtureIds = { conversationId, turnId, runId }
  const hostId = await until(() => main(`return e.BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('/out/renderer/'))?.webContents.id`), 'host')
  await until(() => page(hostId, 'Boolean(window.__browserShellBenchmark?.seedChatConversation&&window.browserShell&&window.webContents)'), 'fixture bridge')
  const tabId = await page(hostId, `window.webContents.createTab({url:'about:blank',active:true,reusePrewarmed:false}).id`)
  const answer = events.find(event => event.kind === 'message.completed' && event.payload.phase === 'final_answer').payload.text
  await page(hostId, `(async()=>{
    window.__browserShellBenchmark.seedChatConversation({browserTabId:${tabId},conversationId:${JSON.stringify(conversationId)},label:'Synthetic tool typography — real Radius UI'});
    const state=JSON.parse(localStorage.getItem('browser-shell.chat.host.v2'));
    const [scopeId,conversations]=Object.entries(state.conversationsByScopeId).find(([,cs])=>cs.some(c=>c.id===${JSON.stringify(conversationId)}));
    const conversation=conversations.find(c=>c.id===${JSON.stringify(conversationId)});
    const persistenceRootPath=conversation.workspace?.persistenceRootPath||state.tabExtrasById?.[${tabId}]?.persistenceRootPath||scopeId;
    await window.browserShell.saveChatHistory({scopeId,sessionId:conversation.id,persistenceRootPath,state:{messages:[
      {id:'user',role:'user',parts:[{type:'text',text:'Synthetic fixture: inspect three files, list once and run fifteen checks.'}],createdAt:${now},metadata:{activeTurnIndex:0,turnId:${JSON.stringify(turnId)}}},
      {id:'answer',role:'assistant',parts:[{type:'text',text:${JSON.stringify(answer)}}],createdAt:${now+43000},metadata:{turnId:${JSON.stringify(turnId)},runId:${JSON.stringify(runId)}}}
    ],persistence:{updatedAt:Date.now()}}});return true;
  })()`)
  await main(`const db=new(require('node:sqlite').DatabaseSync)(require('node:path').join(process.env.RADIUS_HOME,'state','agent-chat.sqlite'));
    try { (${insertToolTypographyJournal.toString()})(db,${JSON.stringify(fixture)},${now}) }
    finally { db.close() } return true;`)
  await page(hostId, `window.webContents.fromId(${tabId}).loadURL(${JSON.stringify(`radius://chat/?id=${conversationId}`)})`)
  const pageId = await until(() => main(`return e.webContents.getAllWebContents().find(w=>w.getURL().includes(${JSON.stringify(conversationId)}))?.id`), 'chat target')
  await until(() => page(pageId, `document.body.innerText.includes('TYPOGRAPHY_COMPLETE')`), 'completed turn')
  await page(pageId, `[...document.querySelectorAll('[data-streaming-style-part="worked-disclosure-button"]')].forEach(b=>{if(b.getAttribute('aria-expanded')==='false')b.click()})`)
  await until(() => page(pageId, `document.body.innerText.includes(${JSON.stringify(fixture.expectedSummary)})`), 'reported tool summary')
  await page(pageId, 'document.fonts.ready.then(()=>true)')
  assert(process.env.RADIUS_TYPOGRAPHY_RECORDER, 'Supply an exact-owned-window ScreenCaptureKit recorder')
  recording = spawn(process.env.RADIUS_TYPOGRAPHY_RECORDER, [String(report.identity.pid), output, '30'], { stdio: ['ignore','pipe','pipe'] })
  let captureLog='';recording.stderr.on('data',b=>captureLog+=b)
  await until(async()=>{await access(join(output,'recording-ready'));return true},'recording ready')
  async function checkpoint(name) {
    await delay(2500)
    const observation = await page(pageId, `(${inspectToolTypography.toString()})()`)
    const windows = await main(`return e.BrowserWindow.getAllWindows().filter(w=>w.isVisible()).map(w=>({id:w.id,bounds:w.getBounds(),focused:w.isFocused()}))`)
    const display = await main(`return e.screen.getAllDisplays().find(d=>d.id===${Number(process.env.CODEX_VIRTUAL_DISPLAY_ID)})`)
    for (const { bounds } of windows) assert(bounds.x>=display.bounds.x && bounds.y>=display.bounds.y && bounds.x+bounds.width<=display.bounds.x+display.bounds.width && bounds.y+bounds.height<=display.bounds.y+display.bounds.height)
    report.stages.push({ name, observation, windows, display })
    if(mode==='after') {
      if (name.includes('output')) {
        assert.equal(observation.archive.length,2)
        assert(await page(pageId, `Boolean(document.querySelector('[data-streaming-style-part="interleaved-command-shell"] [data-command-output-archive]'))`))
      } else {
        assert.equal(observation.archive.length,0,'No subordinate archive line under summary')
      }
    }
    const png = await main(`return(await e.webContents.fromId(${pageId}).capturePage()).toPNG().toString('base64')`)
    await writeFile(join(output, `${name}.png`), Buffer.from(png, 'base64'))
    await writeFile(join(output, 'result.json'), JSON.stringify(report, null, 2))
    console.log(JSON.stringify({stage:name,summary:observation.summary,archive:observation.archive}))
  }
  await checkpoint('light-collapsed')
  await page(pageId, `document.querySelector('[data-streaming-style-part="interleaved-button"]').click()`)
  await checkpoint('light-expanded')
  await page(pageId, `document.querySelector('[data-streaming-style-part="interleaved-button"]').click()`)
  await main(`e.nativeTheme.themeSource='dark';return true`)
  await checkpoint('dark-collapsed')
  if(mode==='after') {
    await page(pageId, `document.querySelector('[data-streaming-style-part="interleaved-button"]').click()`)
    await checkpoint('dark-expanded')
    await page(pageId, `[...document.querySelectorAll('[data-streaming-style-part="interleaved-command-title"]')].at(-1).click()`)
    await checkpoint('dark-output')
  }
  await main(`e.nativeTheme.themeSource='light';return true`)
  await page(pageId, `document.querySelector('[data-command-output-archive] button').focus()`)
  await checkpoint(mode==='after'?'light-output':'archive-focused')
  await page(pageId, `document.querySelector('[data-command-output-archive] button').click()`)
  report.viewer = await until(()=>main(`return e.webContents.getAllWebContents().map(w=>w.getURL()).find(url=>url.includes('path=')&&decodeURIComponent(url).includes(${JSON.stringify(archivePath)}))`),'archive viewer')
  await new Promise(done=>recording.exitCode!==null?done():recording.once('exit',done))
  assert.equal(recording.exitCode,0,captureLog)
  await writeFile(join(output,'capture.log'),captureLog)
  report.ok = true
} catch (error) {
  report.ok = false; report.error = String(error.stack || error); process.exitCode = 1
} finally {
  if(recording&&recording.exitCode===null)recording.kill('SIGINT')
  await writeFile(join(output, 'result.json'), JSON.stringify(report, null, 2))
  socket.close()
}
