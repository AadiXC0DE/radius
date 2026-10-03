/* global require, process */
/* eslint-disable @typescript-eslint/no-require-imports -- Isolated Electron fixture. */
const { app, BrowserWindow, session } = require('electron')
const { join } = require('node:path')
const { writeFileSync } = require('node:fs')
const { createServer } = require('node:http')
const assert = require('node:assert/strict')
const dir = process.env.RADIUS_OMNIBOX_PLACEMENT_RUN
app.setPath('userData', join(dir, 'profile'))
app.on('window-all-closed', () => {})
const report = { cases: [], failures: [], hiddenWindowsOnly: true, personalDataAccessed: false }
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  const requests = []
  const server = createServer((req, res) => {
    requests.push({ method: req.method, url: req.url })
    res.setHeader('Content-Type', 'text/html')
    res.end(req.url === '/source'
      ? '<title>Source</title><a id="child" href="/child" target="_blank">Child</a>'
      : '<title>Result</title>')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: /^https?:/.test(details.url) && !details.url.startsWith(origin + '/') })
  })
  const configs = []
  for (const kind of ['normal', 'pinned-tab', 'normal-group', 'pinned-group', 'collapsed-pinned-group', 'pinned-group-split']) {
    for (const nativeMatch of [false, true]) for (const opensNewTab of [false, true]) {
      configs.push({ kind, nativeMatch, opensNewTab })
    }
  }
  for (const control of ['page-link', 'explicit-group', 'native-background']) {
    configs.push({ kind: 'pinned-group', nativeMatch: true, opensNewTab: true, control })
  }
  try {
    for (const config of configs) {
      const window = new BrowserWindow({ show: false,
        webPreferences: { contentviewTag: true, nodeIntegration: true, contextIsolation: false, sandbox: false } })
      try {
        await window.loadURL('data:text/html,<title>Owned search placement fixture</title>')
        const c = await window.webContents.executeJavaScript(`require(${JSON.stringify(join(dir, 'payload.cjs'))}).run(${JSON.stringify({ ...config, origin })})`)
        report.cases.push(c)
        assert.equal(window.isVisible(), false)
        assert.equal(c.parity.valid, true, JSON.stringify(c.parity))
        const creates = c.opensNewTab || Boolean(c.control)
        const groupedControl = ['page-link', 'explicit-group'].includes(c.control)
        const destination = c.after.states.find(x => x.id === c.destinationId)
        for (const projection of c.popupProjections) assert.deepEqual(projection, c.after.ids,
          'Radius popup adoption must publish native order, not an inferred after-source position')
        assert.equal(c.after.ids.length - c.before.ids.length, creates ? 1 : 0)
        assert.equal(destination.groupId, groupedControl || !creates ? c.sourceGroupId : -1, 'new searches must be ungrouped')
        assert.equal(destination.pinned, c.kind === 'pinned-tab' && !creates)
        assert.equal(c.after.activeTabId, c.control === 'native-background' ? c.sourceId : c.destinationId)
        if (creates) {
          assert.equal(c.sourceUrl, `${origin}/source`, 'the source must not navigate')
          for (const before of c.before.states) assert.deepEqual(c.after.states.find(x => x.id === before.id), before)
          if (!groupedControl) {
            assert.equal(c.after.ids.at(-1), c.destinationId, 'new search matches ordinary append placement')
            assert.equal(destination.openerTabId, -1, 'a search is not a page-created child')
            for (const snapshot of c.topology) assert.equal(snapshot.states.find(x => x.id === c.destinationId)?.groupId, -1,
              'must be born ungrouped, not repaired after publication')
          } else if (c.control === 'page-link') {
            assert.equal(destination.openerTabId, c.sourceId)
            assert.equal(c.after.ids.indexOf(c.destinationId), c.after.ids.indexOf(c.sourceId) + 1)
          }
        } else assert.equal(c.destinationId, c.sourceId)
      } catch (error) { report.failures.push({ config, error: error.stack }) }
      finally { window.destroy() }
    }
  } finally { server.close() }
  report.requests = requests
  report.passed = report.failures.length === 0 && report.cases.length === configs.length
  finish(report.passed ? 0 : 1)
}).catch(error => { report.failures.push({ error: error.stack }); finish(1) })
function finish(code) {
  writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2))
  app.exit(code)
}
