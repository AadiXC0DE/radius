/* eslint-disable @typescript-eslint/no-require-imports -- Owned Electron test process. */
/* global require, process */
const { app, BrowserWindow, session, nativeImage } = require('electron')
const assert = require('node:assert/strict')
const { Buffer } = require('node:buffer')
const console = require('node:console')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const dir = process.env.RADIUS_FAVICON_RESTORE_RUN_DIR
const phase = process.env.RADIUS_FAVICON_RESTORE_PHASE
app.setPath('userData', join(dir, 'user-data'))
app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  const partition = 'persist:restored-pin-icons'
  const ps = session.fromPartition(partition)
  let networkRequests = 0, windowsShown = 0
  const requests = []
  ps.webRequest.onBeforeRequest((request, callback) => {
    const remote = /^https?:/.test(request.url)
    if (remote) { networkRequests++; requests.push({url:request.url, resourceType:request.resourceType}) }
    callback({ cancel: remote })
  })
  if (phase === 'seed') {
    const icon = (color) => nativeImage.createFromBitmap(Buffer.from(Array(16 * 16).fill(color).flat()),
      { width: 16, height: 16 }).toPNG()
    const imported = await ps.importFavicons([
      { pageUrl: 'https://pinned.test/one', iconUrl: 'https://pinned.test/one.png', pngData: icon([0, 0, 255, 255]) },
      { pageUrl: 'https://pinned.test/two', iconUrl: 'https://pinned.test/two.png', pngData: icon([255, 0, 0, 255]) },
    ])
    assert.equal(imported.success, true)
    ps.setBrowserTabSession({ version: 3, lastActiveWindowId: 'test', windows: [{
      id: 'test', version: 3, groups: [], activeTabId: 'active', tabs: [
        { id: 'one', url: 'https://pinned.test/one', pinned: true, favicons: ['https://pinned.test/one.png'], restoreDisposition: 'on-demand' },
        { id: 'two', url: 'https://pinned.test/two', pinned: true, restoreDisposition: 'on-demand' },
        { id: 'missing', url: 'https://missing.test/', pinned: true, restoreDisposition: 'on-demand' },
        { id: 'active', url: 'about:blank' },
      ],
    }] })
    writeFileSync(join(dir, 'seed.json'), JSON.stringify({ imported, networkRequests }))
  } else {
    const persisted = ps.getBrowserTabSession()?.windows[0]
    assert.equal(persisted.tabs.length, 4, 'read the session from the previous process')
    const w = new BrowserWindow({ show: false, browserTabSessionWindow: persisted,
      browserTabSessionOptions: { partition, maxTabs: 4 },
      webPreferences: { partition, contentviewTag: true, nodeIntegration: true, contextIsolation: false, sandbox: false } })
    w.on('show', () => { windowsShown++ })
    await w.loadURL('about:blank')
    await w.webContents.executeJavaScript(readFileSync(join(dir, 'renderer.js'), 'utf8'))
    // The native model briefly selects its first inserted tab during initial
    // construction. Record that setup traffic separately; image hydration
    // must add no requests and must not materialize any remaining dormant pin.
    const setupNetworkRequests = networkRequests
    const runs = []
    for (const input of [null, persisted]) {
      runs.push(await w.webContents.executeJavaScript(`faviconRestore.verify(${JSON.stringify(input)})`))
    }
    const hydrationNetworkRequests = networkRequests - setupNetworkRequests
    writeFileSync(join(dir, 'restore.json'), JSON.stringify({ runs, setupNetworkRequests,
      hydrationNetworkRequests, windowsShown, requests }, null, 2))
    assert.equal(hydrationNetworkRequests, 0, 'favicon restoration must not load pinned pages or fetch remote icons')
    w.destroy()
  }
  app.quit()
}).catch(error => { console.error(error); app.exit(1) })
