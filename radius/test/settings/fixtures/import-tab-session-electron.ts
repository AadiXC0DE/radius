import assert from 'node:assert/strict'
import { join } from 'node:path'
import { app, BrowserWindow, session } from 'electron'
import { importedTabsSnapshotToTabSessionSnapshot } from '../../../src/shared/profiles/imported-tabs-session'
import {
  TAB_SESSION_SAVE_CHANNEL,
  browserShellProfileTabSessionSnapshotForNativeRestore,
  normalizeBrowserShellProfileTabSessionSnapshot,
  type BrowserShellProfileTabSessionSnapshot,
} from '../../../src/shared/tabs/tab-session'
import { compareTabSessionSnapshots } from '../../../src/main/features/tabs/tab-session-equivalence'
import {
  assignTabSessionWindowId,
  readTabSessionProfile,
  registerTabSessionHandlers,
  writeTabSessionProfileSnapshot,
} from '../../../src/main/features/tabs/tab-session-store'
import { failures, fixtureProfile } from './import-tab-session-registry'

app.setPath('userData', join(process.env.RADIUS_IMPORT_SESSION_FIXTURE_DATA!, 'profile'))
app.on('window-all-closed', () => {})

app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  const imported = importedTabsSnapshotToTabSessionSnapshot({
    version: 1,
    tabs: [
      { url: 'data:text/html,<title>Pinned</title>', title: 'Pinned', pinned: true },
      { url: 'data:text/html,<title>Research</title>', title: 'Research', discarded: true },
      { url: 'data:text/html,<title>Protected</title>', title: 'Protected', autoDiscardable: false },
    ],
    groups: [{ id: 'research', name: 'Research', collapsed: false, createdAt: 1, tabIndexes: [1, 2] }],
    activeTabIndex: 0,
  })!
  assert(imported.tabs.every(tab => tab.restoreDisposition === undefined), 'Imported tabs start without restore metadata')
  const importedWindow = { ...imported, id: 'space:fixture:import', updatedAt: 1 }
  const siblingWindow = {
    id: 'space:sibling:import', updatedAt: 2,
    tabs: [{ id: 'existing', url: 'data:text/html,<title>Existing</title>', restoreDisposition: 'eager' as const }],
    groups: [], activeTabId: 'existing',
  }
  const snapshot: BrowserShellProfileTabSessionSnapshot = {
    version: 3, windows: [importedWindow, siblingWindow], lastActiveWindowId: importedWindow.id,
  }
  const fullWrite = writeTabSessionProfileSnapshot(fixtureProfile.id, snapshot)
  const expected = normalizeBrowserShellProfileTabSessionSnapshot(browserShellProfileTabSessionSnapshotForNativeRestore(snapshot))!
  const saved = readTabSessionProfile(fixtureProfile.id, true)!
  const comparison = compareTabSessionSnapshots(saved, expected)
  assert(comparison.equivalent, `The complete imported profile is actually saved: ${JSON.stringify(comparison.divergences)}`)
  assert.deepEqual(saved.windows[0].tabs.map(tab => tab.restoreDisposition), ['immediate', 'on-demand', 'eager'])

  // Seed a sibling with a distinct restore policy. A window update must not
  // re-prepare or rewrite windows outside the one submitted by the renderer.
  const nativeSession = session.fromPartition(fixtureProfile.partition)
  nativeSession.setBrowserTabSession({ ...saved, windows: [saved.windows[0], siblingWindow] })
  const siblingBefore = readTabSessionProfile(fixtureProfile.id, true)!.windows[1]
  registerTabSessionHandlers(() => fixtureProfile.id)
  const host = new BrowserWindow({
    show: false, width: 800, height: 600, profilePersistentTabs: false,
    browserTabSessionWindow: saved.windows[0],
    browserTabSessionOptions: { partition: fixtureProfile.partition, maxTabs: 3 },
    webPreferences: { partition: fixtureProfile.partition, contentviewTag: true, nodeIntegration: true, contextIsolation: false, sandbox: false },
  })
  assignTabSessionWindowId(host.id, importedWindow.id)
  await host.loadURL('data:text/html,<title>Isolated import restore</title>')
  assert.equal(host.isVisible(), false)
  assert.equal(host.getBrowserTabs().length, 3, 'The saved import restores all tabs in the engine')
  assert.equal(host.getBrowserTabs().filter(tab => tab.pinned).length, 1)
  assert.equal(host.getBrowserTabGroups().length, 1)
  const layout = await host.webContents.executeJavaScript('window.webContents.getCurrentWindowSnapshot().layout')
  assert.equal(layout.slots.length, imported.layout!.slots.length)
  const windowWrite = await host.webContents.executeJavaScript(
    `require('electron').ipcRenderer.invoke(${JSON.stringify(TAB_SESSION_SAVE_CHANNEL)}, ${JSON.stringify(imported)})`,
  )
  const updated = readTabSessionProfile(fixtureProfile.id, true)!
  assert.deepEqual(updated.windows.find(window => window.id === siblingWindow.id), siblingBefore, 'Window save leaves sibling metadata untouched')
  assert.deepEqual(updated.windows.find(window => window.id === importedWindow.id)!.tabs, expected.windows[0].tabs)
  assert.equal(updated.lastActiveWindowId, snapshot.lastActiveWindowId)
  assert.deepEqual({ fullWrite, windowWrite }, { fullWrite: true, windowWrite: true }, 'Native writes must acknowledge the exact prepared snapshot')
  assert.equal(failures.length, 0, 'Valid imports do not report persistence failures')
  const fidelity = importedTabsSnapshotToTabSessionSnapshot({
    version: 1,
    tabs: Array.from({ length: 17 }, (_, index) => ({
      url: `data:text/html,<title>Source ${index}</title>`, title: `Source ${index}`,
      sourceId: `source-${index}`, ...(index < 12 ? { pinned: true } : {}),
    })),
    groups: [
      { id: 'pinned-group', sourceId: 'source-group', name: 'Pinned group', pinned: true, collapsed: false, createdAt: 1, tabIndexes: [12, 13] },
      { id: 'empty-folder', sourceId: 'source-empty', name: 'Empty folder', pinned: true, collapsed: false, createdAt: 1, orderIndex: 14, tabIndexes: [] },
    ],
    splits: [{ id: 'source-split', axis: 'horizontal', tabIndexes: [15, 16], sizes: [0.6, 0.4] }],
    activeTabIndex: 14,
  })!
  const fidelityHost = new BrowserWindow({ show: false, profilePersistentTabs: false,
    browserTabSessionWindow: { ...fidelity, id: 'fidelity', updatedAt: 1 },
    browserTabSessionOptions: { partition: fixtureProfile.partition, maxTabs: 17 },
    webPreferences: { partition: fixtureProfile.partition, contentviewTag: true, nodeIntegration: true, contextIsolation: false, sandbox: false },
  })
  await fidelityHost.loadURL('data:text/html,<title>Fidelity audit</title>')
  const restored = await fidelityHost.webContents.executeJavaScript('({layout:window.webContents.getCurrentWindowSnapshot().layout})')
  assert.equal(fidelityHost.getBrowserTabs().length, 17)
  assert.equal(fidelityHost.getBrowserTabs().filter(tab => tab.pinned).length, 12)
  assert.deepEqual(fidelityHost.getBrowserTabs().map(tab => tab.url), fidelity.tabs.map(tab => tab.url))
  assert.equal(fidelityHost.getBrowserTabGroups().length, 2, 'An empty imported folder survives native restoration')
  assert.equal(restored.layout.slots.length, 16)
  assert.equal(restored.layout.slots.at(-1).root.kind, 'split', 'The split stays after the preceding ordinary tab')
  const large = importedTabsSnapshotToTabSessionSnapshot({version:1,
    tabs:Array.from({length:601},(_,index)=>({url:`https://synthetic.invalid/${index}`,discarded:true})), groups:[],activeTabIndex:0})!
  assert.equal(large.tabs.length,601,'Source mapping does not truncate large imports')
  const beforeLargeWrite = readTabSessionProfile(fixtureProfile.id,true)!
  const largeProfile = {version:3 as const,windows:[{...large,id:'large-import',updatedAt:1}],lastActiveWindowId:'large-import'}
  nativeSession.setBrowserTabSession(largeProfile)
  const nativeTabCapacityObserved = nativeSession.getBrowserTabSession().windows[0].tabs.length
  nativeSession.setBrowserTabSession(beforeLargeWrite)
  const acceptedLargeWrite = writeTabSessionProfileSnapshot(fixtureProfile.id,largeProfile)
  if (acceptedLargeWrite) assert.equal(readTabSessionProfile(fixtureProfile.id,true)?.windows[0].tabs.length,601)
  else assert.deepEqual(readTabSessionProfile(fixtureProfile.id,true),beforeLargeWrite,'A truncated import restores the previous complete session')
  console.log(JSON.stringify({requestedTabs:601,nativeStoredTabs:nativeTabCapacityObserved,acceptedLargeWrite,previousSessionPreserved:!acceptedLargeWrite}))
  console.log('Fidelity checks passed: 17 ordered tabs, 12 pins, pinned and empty groups, trailing split')
  console.log('Imported tab session checks passed: profile save, native pins/groups/layout restore, window save, sibling preservation')
}).then(() => app.exit(0), error => {
  console.error(error)
  app.exit(1)
})
