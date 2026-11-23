/* eslint-disable @typescript-eslint/no-require-imports */
/* global require, process */
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const dir = process.env.RADIUS_STARTER_TEST_DIR
const { ensureGettingStartedTabGroup } = require(join(dir, 'seed.cjs'))
app.setPath('userData', join(dir, 'fresh-profile'))
app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  app.setActivationPolicy('prohibited')
  const result = { cases: [], personalDataAccessed: false, windowsShown: false }
  for (const leased of [false, true]) {
    const host = new BrowserWindow({ show: false, webPreferences: { contentviewTag: true } })
    await host.loadURL('data:text/html,NUX host')
    const window = new BrowserWindow({ show: false,
      webPreferences: { contentviewTag: true, partition: `host-${leased}` },
      browserTabSessionOptions: { partition: `content-${leased}` },
      browserTabSessionWindow: { version: 3, tabs: [{ id: 'imported', url: 'about:blank', pinned: true }],
        groups: [], activeTabId: 'imported' },
    })
    if (leased) assert(window.setBrowserWindowPresentationHost(host))
    await window.loadURL('data:text/html,Owned synthetic Space')
    if (leased) assert(host.presentBrowserViewportSource(window))
    const imported = window.getBrowserTabs()[0]
    let creates = 0, nullReceipts = 0
    const group = window.groupBrowserTabs.bind(window)
    window.groupBrowserTabs = ids => { const receipt = group(ids); if (receipt === null) nullReceipts++; return receipt }
    const create = () => {
      creates++
      return window.createBrowserTab({ url: 'about:blank', active: false, highlighted: false,
        partition: `content-${leased}`, resultMode: 'details' })
    }
    assert.equal(ensureGettingStartedTabGroup(window, create), true)
    // Simulate repeating Open Radius after another handoff step failed.
    assert.equal(ensureGettingStartedTabGroup(window, create), true)
    assert.equal(creates, 4)
    const tabs = window.getBrowserTabs(), groups = window.getBrowserTabGroups()
    const original = tabs.find(tab => tab.id === imported.id)
    assert(original && original.pinned && original.groupId === -1)
    assert(groups[0].tabIds.every(id => id !== imported.id))
    assert.equal(groups[0].collapsed, false)
    assert(!host.isVisible() && !window.isVisible())
    result.cases.push({ leased, nullReceipts, tabCount: tabs.length, groupCount: groups.length,
      groupTitle: groups[0].title, selectedStarter: tabs.some(tab => tab.id === groups[0].tabIds[0] && tab.highlighted) })
    window.destroy();host.destroy()
  }
  writeFileSync(join(dir, 'result.json'), JSON.stringify(result, null, 2))
  app.exit(0)
}).catch(error => { process.stderr.write(String(error.stack)); app.exit(1) })
