import test from 'node:test'
import assert from 'node:assert/strict'

import {
  createBrowserTabSessionState,
  type BrowserTabSessionTab,
} from '../../src/renderer/features/tabs/state/browser-tab-session-store.ts'

function tab(tabId: number, active = false): BrowserTabSessionTab {
  return {
    tabId,
    webContentsId: tabId + 100,
    url: `https://example-${tabId}.test`,
    title: `Tab ${tabId}`,
    active,
    loading: false,
    canGoBack: false,
    canGoForward: false,
    favicons: [],
  }
}

test('createBrowserTabSessionState preserves existing tab order and appends new tabs', () => {
  const state = createBrowserTabSessionState([tab(1), tab(2, true), tab(3)], [2, 1])

  assert.deepEqual(state.tabOrder, [2, 1, 3])
  assert.deepEqual(state.tabs.map((candidate) => candidate.tabId), [2, 1, 3])
  assert.equal(state.activeTabId, 2)
})

test('createBrowserTabSessionState prunes closed tabs from stored order', () => {
  const state = createBrowserTabSessionState([tab(3, true)], [2, 1, 3])

  assert.deepEqual(state.tabOrder, [3])
  assert.deepEqual(state.tabs.map((candidate) => candidate.tabId), [3])
  assert.equal(state.activeTabId, 3)
})
