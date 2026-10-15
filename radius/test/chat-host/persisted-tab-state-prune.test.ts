import assert from 'node:assert/strict'
import test from 'node:test'

import {
  getPersistedTabStatePrunes,
  planPersistedTabStatePrune,
  recordPersistedTabStatePrune,
  resetPersistedTabStatePrunes,
} from '../../src/renderer/features/chat/host/persisted-tab-state-prune'
import { collectLiveBrowserTabIds, createLiveBrowserTabIdsQuery } from '../../src/main/windows/live-browser-tab-ids'
import { requirePersistedBrowserTabIds } from '../../src/shared/tabs/live-browser-tab-ids'
import { normalizeBrowserShellProfileTabSessionSnapshot } from '../../src/shared/tabs/tab-session'

test('prune plan drops only keys no live tab owns and reports why', () => {
  const plan = planPersistedTabStatePrune({
    extrasTabIds: [1289607531, 1289607540, 7],
    activeConversationTabIds: [1289607540, 9],
    liveTabIds: [1289607531, 1289607540, 1289607550],
    windowCount: 2,
  })
  assert.deepEqual(plan.kept, [1289607531, 1289607540])
  assert.deepEqual(plan.drop, [
    { browserTabId: 7, reason: 'not-live', hadExtras: true, hadActiveConversation: false },
    { browserTabId: 9, reason: 'not-live', hadExtras: false, hadActiveConversation: true },
  ])
  assert.equal(plan.liveCount, 3)
  assert.equal(plan.windowCount, 2)
})

test('prune plan with every key live drops nothing', () => {
  const plan = planPersistedTabStatePrune({
    extrasTabIds: [3, 4],
    activeConversationTabIds: [4],
    liveTabIds: [3, 4, 5],
    windowCount: 1,
  })
  assert.deepEqual(plan.drop, [])
  assert.deepEqual(plan.kept, [3, 4])
})

test('prune records are exposed for probes', () => {
  resetPersistedTabStatePrunes()
  recordPersistedTabStatePrune({
    drop: [],
    kept: [3],
    liveCount: 1,
    windowCount: 1,
    at: 1,
    liveWithoutState: [],
  })
  assert.equal(getPersistedTabStatePrunes().length, 1)
  resetPersistedTabStatePrunes()
})

test('live tab ids are collected across every window and both id fields', () => {
  const windows = [
    {
      isDestroyed: () => false,
      getBrowserTabs: () => [{ id: 10, webContentsHandleId: 10 }, { id: 11, webContentsHandleId: 12 }],
      getBrowserSurfaceTabs: () => [{ id: 20 }],
    },
    { isDestroyed: () => true, getBrowserTabs: () => [{ id: 99 }] },
    { isDestroyed: () => false }, // not a browser-shell window
  ] as unknown as Electron.BrowserWindow[]
  const response = collectLiveBrowserTabIds(windows, [90, 90, -1])
  assert.deepEqual(response, { ids: [10, 11, 12, 20], persistedIds: [90], windowCount: 1 })
})

test('a failed native read cannot authorize pruning from a partial window list', () => {
  const windows = [{
    isDestroyed: () => false,
    getBrowserTabs: () => { throw new Error('native snapshot unavailable') },
  }] as unknown as Electron.BrowserWindow[]
  assert.throws(() => collectLiveBrowserTabIds(windows), /native snapshot unavailable/)
})

test('reconciliation waits for every startup window and queries the finished model', async () => {
  const ids = [10]
  let reads = 0
  const query = createLiveBrowserTabIdsQuery(() => {
    reads++
    return { ids: [...ids], persistedIds: [90], windowCount: 2 }
  })
  const pending = query.query()
  await Promise.resolve()
  assert.equal(reads, 0)
  ids.push(20)
  query.completeStartupRestore(true)
  assert.deepEqual(await pending, { ids: [10, 20], persistedIds: [90], windowCount: 2 })
  assert.equal(reads, 1)
})

test('failed startup restoration does not expose a partial live tab set', async () => {
  const query = createLiveBrowserTabIdsQuery(() => { throw new Error('must not collect') })
  const pending = query.query()
  query.completeStartupRestore(false)
  await assert.rejects(pending, /Initial browser window restore failed/)
})

test('an unreadable saved profile rejects reconciliation despite healthy live windows', async () => {
  const saved = normalizeBrowserShellProfileTabSessionSnapshot({
    version: 3, windows: [{
      id: 'saved-window', updatedAt: 1, activeTabId: 'saved-tab', groups: [],
      tabs: [{ id: 'saved-tab', browserTabId: 90, url: 'https://saved.test', title: 'Saved' }],
    }], lastActiveWindowId: 'saved-window',
  })
  assert.deepEqual(requirePersistedBrowserTabIds(saved), [90])
  const windows = [{ isDestroyed: () => false, getBrowserTabs: () => [{ id: 10 }] }] as unknown as Electron.BrowserWindow[]
  const query = createLiveBrowserTabIdsQuery(() => collectLiveBrowserTabIds(
    windows, [saved, null].flatMap(requirePersistedBrowserTabIds),
  ))
  query.completeStartupRestore(true)
  await assert.rejects(query.query(), /Saved browser tab session is unavailable/)
})

test('saved tabs in inactive Spaces retain their per-tab state', () => {
  const plan = planPersistedTabStatePrune({
    extrasTabIds: [10, 90, 99], activeConversationTabIds: [90],
    liveTabIds: [10], persistedTabIds: [90], windowCount: 1,
  })
  assert.deepEqual(plan.kept, [10, 90])
  assert.deepEqual(plan.drop, [{ browserTabId: 99, reason: 'not-live', hadExtras: true, hadActiveConversation: false }])
  assert.equal(plan.liveCount, 1)
})
