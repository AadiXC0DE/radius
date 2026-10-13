/* global require, process */
/* eslint-disable @typescript-eslint/no-require-imports -- Isolated Electron fixture. */
const { app, BrowserWindow, session } = require('electron')
const { join } = require('node:path')
const { writeFileSync } = require('node:fs')
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const dir = process.env.RADIUS_OMNIBOX_GROUP_SPLIT_RUN
app.setPath('userData', join(dir, 'profile'))
app.on('window-all-closed', () => {})
const report = { cases: [], failures: [], hiddenWindowsOnly: true, personalDataAccessed: false }
let server
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  server = createServer((_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<title>Owned group split test</title>') })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: /^https?:/.test(details.url) && !details.url.startsWith(origin + '/') }))
  for (const action of ['new-chat-in-group', 'new-terminal-in-group']) {
    for (const pinned of [false, true]) for (const nested of [false, true]) for (const project of [false, true]) {
      const config = { action, pinned, nested, project, opensNewTab: nested }
      const window = new BrowserWindow({ show: false,
        webPreferences: { contentviewTag: true, nodeIntegration: true, contextIsolation: false, sandbox: false } })
      try {
        await window.loadURL(origin + '/')
        const result = await window.webContents.executeJavaScript(`Promise.resolve().then(() => require(${JSON.stringify(join(dir, 'payload.cjs'))}).run(${JSON.stringify(config)})).catch(error => ({ failure: error.stack }))`)
        if (result.failure) throw new Error(result.failure)
        report.cases.push({ config, ...result })
        assert.equal(window.isVisible(), false)
        assert.equal(result.parity.valid, true)
        assert.equal(result.afterIds.length, result.beforeIds.length + 1)
        assert.equal(result.createdGroupId, result.groupId)
        assert.equal(result.activeTabId, result.id)
        assert(result.leafIds.includes(result.sourceId))
        assert(result.leafIds.includes(result.id))
        assert.equal(result.leafIds.length, nested ? 3 : 2)
        assert.equal(result.sourceUrl, 'about:blank')
        assert.equal(result.commits.length, 1)
        assert.deepEqual(result.metadata, result.expectedProject)
        assert.equal(result.metadata?.activeConversationId, undefined)
        assert.equal(result.attached.length, project ? 1 : 0)
        if (action === 'new-terminal-in-group') {
          assert.equal(result.terminal?.projectPath, project ? '/tmp/owned-worktree' : null)
          assert.equal(result.terminal?.allowHomeDirectory, !project)
        }
        for (const snapshot of result.creationSnapshots) {
          assert.equal(snapshot.groupId, result.groupId)
          assert.deepEqual(snapshot.metadata, result.expectedProject)
        }
      } catch (error) { report.failures.push({ config, error: error.stack }) }
      finally { window.destroy() }
    }
  }
  report.passed = report.failures.length === 0 && report.cases.length === 16
  finish(report.passed ? 0 : 1)
}).catch(error => { report.failures.push({ error: error.stack }); finish(1) })
function finish(code) {
  server?.close()
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(code)
}
