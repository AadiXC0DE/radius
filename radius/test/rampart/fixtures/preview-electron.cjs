/* eslint-disable @typescript-eslint/no-require-imports -- Isolated Electron runtime fixture. */
const { app, BrowserWindow, webContents } = require('electron')
const assert = require('node:assert/strict')
const http = require('node:http')
const { join } = require('node:path')
const { writeFileSync } = require('node:fs')
const dir = process.env.RAMPART_TEST_DIR
const workerPath = process.env.RAMPART_TEST_WORKER_PATH || join(dir, 'model.cjs')
const stage = name => writeFileSync(join(dir, 'stage.json'), JSON.stringify({ name, at: new Date().toISOString() }))
stage('boot')
const { RampartPreviewService, RampartModelService } = require(join(dir, 'controller.cjs'))
app.setPath('userData', join(dir, 'profile'))
app.on('window-all-closed', () => {})
let server, window, service
const result = { passed: false, electron: process.versions.electron, cases: [] }
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function evaluate(target, code) {
  let timer
  try {
    return await Promise.race([
      target.executeJavaScriptInIsolatedWorld(12346, [{ code }]),
      new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Fixture evaluation timed out')), 3000) }),
    ])
  } finally { clearTimeout(timer) }
}
async function until(check, label) {
  for (let n = 0; n < 200; n++) { if (await check()) return; await delay(25) }
  throw Error(`Timed out: ${label}`)
}
async function run() {
  stage('app-ready')
  app.setActivationPolicy('accessory')
  server = http.createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html' })
    response.end('<title>Owned Rampart fixture</title><p id="customer">Customer: Elena Marquez</p><p id="email">Email: elena.marquez@example.net</p><p id="public">Our engineering team shipped the new dashboard on Tuesday.</p><p id="new"></p><input id="field" value="fictional@example.net">')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}/`
  stage('creating-window')
  window = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    browserTabSessionWindow: { version: 3, tabs: [{ id: 'one', url }, { id: 'two', url }], groups: [], activeTabId: 'one' },
    browserTabSessionOptions: { maxTabs: 2 } })
  await window.loadURL('data:text/html,<title>Owned preview host</title>')
  const [first, second] = window.getBrowserTabs()
  assert(window.setBrowserTabViewports([first, second].map((tab, index) => ({
    webContentsHandleId: tab.webContentsHandleId, bounds: { x: index * 400, y: 0, width: 400, height: 600 }, visible: true,
  }))))
  first.webContents.setBackgroundThrottling(false)
  second.webContents.setBackgroundThrottling(false)
  stage('window-created')
  const contents = webContents.fromId(first.webContentsHandleId)
  assert.equal(contents.id, first.webContents.id, 'shortcut handle resolves the actual native page')
  await until(() => !contents.isLoading() && !second.webContents.isLoading(), 'fixture load')
  stage('fixtures-loaded')
  const text = selector => evaluate(contents, `document.querySelector(${JSON.stringify(selector)})?.textContent`)
  assert.equal(await text('#customer'), 'Customer: Elena Marquez', 'baseline original is readable')
  service = new RampartPreviewService(new RampartModelService({ workerPath, modelDirectory: process.env.RAMPART_MODEL_DIR }))
  await service.toggle(contents)
  stage('first-toggle-finished')
  assert.match(await text('#customer'), /\[Protected\]/)
  assert.doesNotMatch(await text('#email'), /elena\.marquez/)
  assert.equal(await text('#public'), 'Our engineering team shipped the new dashboard on Tuesday.')
  assert.match(await evaluate(second.webContents, 'document.body.textContent'), /Elena Marquez/)
  assert.equal(await evaluate(contents, 'getComputedStyle(document.querySelector("#field")).webkitTextSecurity'), 'disc')
  result.cases.push('real-model native-tab masking; other tab unchanged; public text retained; field visually masked')
  await evaluate(contents, 'document.querySelector("#new").textContent="Customer: Daniel Okafor. Email: daniel.okafor@example.net"')
  await until(async () => (await text('#new')).includes('[Protected]'), 'dynamic redaction')
  assert.doesNotMatch(await text('#new'), /daniel\.okafor/)
  await service.toggle(contents)
  assert.equal(await text('#customer'), 'Customer: Elena Marquez')
  assert.match(await text('#new'), /Daniel Okafor/)
  assert.equal(await evaluate(contents, 'document.querySelector("#field").value'), 'fictional@example.net')
  result.cases.push('live text reclassified; originals and form values restored')

  let resolveInference
  let inferenceStarted = false
  const delayed = new Promise(resolve => { resolveInference = resolve })
  service = new RampartPreviewService({ classify: () => { inferenceStarted = true; return delayed }, stop() {} })
  const activating = service.toggle(contents)
  await until(() => inferenceStarted, 'pending inference')
  await service.toggle(contents)
  resolveInference([{ spans: [{ start: 0, end: 10 }] }])
  await activating
  assert.equal(await text('#customer'), 'Customer: Elena Marquez')
  assert.equal(await text('[role=status]'), undefined)
  result.cases.push('late inference cannot reapply after toggle off')

  service = new RampartPreviewService({ classify: async () => { throw Error('Owned test failure') }, stop() {} })
  await service.toggle(contents)
  assert.equal(await evaluate(contents, 'getComputedStyle(document.querySelector("#customer")).visibility'), 'hidden')
  assert.match(await text('[role=status]'), /Could not classify/)
  await service.toggle(contents)
  assert.equal(await text('#customer'), 'Customer: Elena Marquez')
  result.cases.push('inference failure stays concealed; shortcut restores')

  service = new RampartPreviewService(new RampartModelService({ workerPath, modelDirectory: process.env.RAMPART_MODEL_DIR }))
  await service.toggle(contents)
  await contents.loadURL(url + '?new-document')
  assert.equal(await text('#customer'), 'Customer: Elena Marquez')
  assert.equal(await text('[role=status]'), undefined)
  result.cases.push('navigation ends only that document preview')
  result.passed = true
}
app.whenReady().then(run).catch(error => { result.error = error.stack }).finally(async () => {
  stage('cleanup')
  service?.stop()
  window?.destroy()
  if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
  writeFileSync(join(dir, 'result.json'), JSON.stringify(result, null, 2))
  app.exit(result.passed ? 0 : 1)
})
