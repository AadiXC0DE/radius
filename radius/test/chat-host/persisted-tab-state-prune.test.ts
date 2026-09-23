import assert from 'node:assert/strict'
import test from 'node:test'

import {
  getPersistedTabStatePrunes,
  planPersistedTabStatePrune,
  recordPersistedTabStatePrune,
  resetPersistedTabStatePrunes,
} from '../../src/renderer/features/chat/host/persisted-tab-state-prune'
import { collectLiveBrowserTabIds } from '../../src/main/windows/live-browser-tab-ids'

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
    {
      isDestroyed: () => false,
      getBrowserTabs: () => { throw new Error('window closing') },
      getBrowserSurfaceTabs: () => [{ id: 30 }],
    },
  ] as unknown as Electron.BrowserWindow[]
  const response = collectLiveBrowserTabIds(windows)
  assert.deepEqual(response, { ids: [10, 11, 12, 20, 30], windowCount: 2 })
})
