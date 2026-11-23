const { app, BrowserWindow, session } = require('electron')
const { readFileSync, writeFileSync } = require('node:fs')
const config = JSON.parse(readFileSync(process.env.RADIUS_PIN_FIXTURE_CONFIG, 'utf8'))
app.setPath('userData', config.profile)
app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  const native = session.fromPartition('persist:profile-default')
  const report = { electron: process.versions.electron, phase: config.phase }
  if (config.phase === 'seed') {
    report.accepted = native.setBrowserTabSession({ version: 3, windows: [config.snapshot], lastActiveWindowId: config.snapshot.id })
    report.roundtrip = native.getBrowserTabSession()
  } else {
    const w = new BrowserWindow({ show: false, profilePersistentTabs: false,
      browserTabSessionWindow: config.snapshot,
      browserTabSessionOptions: { partition: 'persist:profile-default', maxTabs: config.snapshot.tabs.length },
      webPreferences: { partition: 'persist:profile-default', contentviewTag: true },
    })
    // Give the hidden host a real document, as full Radius does. A never-loaded
    // host can retain pending native close work in the large-session fixture.
    await w.loadURL('data:text/html,<title>Native restore reference</title>')
    report.native = { tabs: w.getBrowserTabs(), groups: w.getBrowserTabGroups(), diagnostics: w.getBrowserTabSessionRestoreDiagnostics() }
  }
  await native.cookies.flushStore()
  writeFileSync(config.report, JSON.stringify(report, null, 2))
  app.quit()
}).catch(error => {
  writeFileSync(config.report, JSON.stringify({ passed: false, error: error.stack }, null, 2))
  app.exit(1)
})
