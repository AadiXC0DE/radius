/* global process, require, console, performance */
/* eslint-disable @typescript-eslint/no-require-imports -- Electron smoke entrypoint must be CommonJS. */
const { app, session } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const dir = process.env.RADIUS_COOKIE_IMPORT_EVIDENCE
if (!dir) throw new Error('RADIUS_COOKIE_IMPORT_EVIDENCE is required')
if (!app.commandLine.hasSwitch('use-mock-keychain')) throw new Error('Synthetic cookie tests require --use-mock-keychain')
app.setName('Radius Cookie Import Test')
app.setPath('userData', path.join(dir, 'destination'))
const crashes = []
app.on('child-process-gone', (_event, details) => {
  if (details.reason === 'crashed' || details.reason === 'abnormal-exit') crashes.push(details)
})
app.whenReady().then(async () => {
  app.dock?.hide()
  const listenersBefore = app.listenerCount('child-process-gone')
  const { importCookiesToProfile } = require(path.join(dir, 'importer.cjs'))
  const sourceProfilePath = path.join(dir, 'Chrome', 'Default')
  const partition = 'persist:synthetic-cookie-import'
  const started = performance.now()
  const result = await importCookiesToProfile({
    sourceBrowser: 'chrome', sourceProfilePath,
    cookieDbPath: path.join(sourceProfilePath, 'Network', 'Cookies'), profile: { partition },
  })
  const stored = await session.fromPartition(partition).cookies.get({})
  const report = { ...result, storedCount: stored.length, elapsedMs: performance.now() - started,
    crashes, listenersBefore, listenersAfter: app.listenerCount('child-process-gone'), electron: process.versions.electron }
  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report))
  app.exit(crashes.length ? 1 : 0)
}).catch(error => { console.error(error); app.exit(1) })
