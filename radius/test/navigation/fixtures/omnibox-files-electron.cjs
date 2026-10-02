/* global require, process */
/* eslint-disable @typescript-eslint/no-require-imports -- Isolated Electron fixture. */
const { app, BrowserWindow, session, ipcMain } = require('electron')
const { join, resolve } = require('node:path')
const { writeFileSync } = require('node:fs')
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const dir = process.env.RADIUS_OMNIBOX_FILES_RUN
const { searchWorkspaceFiles } = require(join(dir, 'search.cjs'))
app.setPath('userData', join(dir, 'profile'))
app.on('window-all-closed', () => {})
const report = { cases: [], failures: [], hiddenWindowsOnly: true, personalDataAccessed: false }
let server
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  server = createServer((_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<title>Owned Files test</title>') })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: /^https?:/.test(details.url) && !details.url.startsWith(origin + '/') }))
  ipcMain.handle('browser-shell:files:list-workspace-files', (_event, request) => {
    assert([join(dir, 'project'), join(dir, 'worktree')].includes(resolve(request.rootPath)))
    return searchWorkspaceFiles(request)
  })
  ipcMain.handle('owned-files:stage', (_event, stage) => {
    writeFileSync(join(dir, 'last-stage.json'), JSON.stringify(stage, null, 2))
  })
  for (const pinned of [false, true]) for (const selectedWorktree of [false, true]) for (const singleWorkspace of [false, true]) {
    const config = { projectPath: join(dir, 'project'), worktreePath: join(dir, 'worktree'), pinned, selectedWorktree, singleWorkspace }
    const window = new BrowserWindow({ show: false,
      webPreferences: { contentviewTag: true, nodeIntegration: true, contextIsolation: false, sandbox: false } })
    try {
      await window.loadURL(origin + '/')
      const result = await window.webContents.executeJavaScript(`Promise.resolve().then(() => require(${JSON.stringify(join(dir, 'payload.cjs'))}).run(${JSON.stringify(config)})).catch(error => ({ failure: error.stack }))`)
      if (result.failure) throw new Error(result.failure)
      report.cases.push({ config, ...result })
      writeFileSync(join(dir, 'progress.json'), JSON.stringify(report, null, 2))
      const root = selectedWorktree ? config.worktreePath : config.projectPath
      assert.equal(window.isVisible(), false)
      assert.equal(result.parity.valid, true)
      assert.equal(result.directSearch, singleWorkspace)
      if (singleWorkspace) {
        assert(result.rootTitles.includes('app.ts'))
        assert(!result.rootTitles.some(title => title.startsWith('Open ')))
        assert.equal(result.entryPlaceholder, `Search files in ${root}…`)
      } else assert.deepEqual(result.rootTitles, [`Open ${config.projectPath}`, `Open ${config.worktreePath}`])
      assert.equal(result.first.ids.length, 3)
      assert.equal(result.final.ids.length, 4, 'Reopening app.ts must not create another tab')
      assert.equal(result.first.state.groupId, result.expectedGroupId)
      assert.equal(result.extras.projectPath, root)
      assert.equal(result.first.activeTabId, result.opened[0].id)
      assert.equal(result.final.activeTabId, result.opened[1].id)
      assert.deepEqual(result.parsed[0], { filePath: join(root, 'src/app.ts'), workspacePath: root, line: 3, column: 2 })
      assert.equal(result.parsed[1].filePath, join(root, 'src/a b#ü.ts'))
    } catch (error) { report.failures.push({ config, error: error.stack }) }
    finally { window.destroy() }
  }
  report.passed = report.failures.length === 0 && report.cases.length === 8
  finish(report.passed ? 0 : 1)
}).catch(error => { report.failures.push({ error: error.stack }); finish(1) })
function finish(code) {
  server?.close()
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(code)
}
