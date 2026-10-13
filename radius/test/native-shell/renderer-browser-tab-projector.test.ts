import assert from 'node:assert/strict'
import test from 'node:test'

import {
  observedStateWithNativeSnapshotSeed,
  tabFromNativeSnapshotState,
  tabFromWebContents,
} from '../../src/renderer/features/tabs/runtime/renderer-browser-tab-projector.ts'
import type {
  WebContentsHandle,
  WebContentsObservedState,
} from '../../src/renderer/features/tabs/runtime/tab-manager.ts'
import { fileIconDataUri } from '../../src/shared/icons/file-icon.ts'
import { getChatPageDoneFaviconDataUri } from '../../src/renderer/features/tabs/lib/chat-page-favicon.ts'

test('browser tab projector keeps newer handle observations over the native seed', () => {
  const merged = observedStateWithNativeSnapshotSeed(
    { title: 'observed', loading: false },
    { title: 'snapshot', loading: true, pinned: true },
  )

  assert.equal(merged?.title, 'observed')
  assert.equal(merged?.loading, false)
  assert.equal(merged?.pinned, true)
})

test('browser tab projector materializes snapshot-only tabs without native handle reads', () => {
  const tab = tabFromNativeSnapshotState({
    id: 41,
    browserTabId: 410,
    browserWindowId: 7,
    openerTabId: 11,
    url: 'https://example.test/page',
    title: 'Snapshot tab',
    highlighted: true,
    pinned: true,
    groupId: 9,
    materialized: false,
    discarded: true,
    loading: false,
    loadProgress: 1,
    canGoBack: true,
    canGoForward: false,
    devToolsOpened: false,
    favicons: [],
  } as WebContentsObservedState & { id: number }, 41, false)

  assert.equal(tab.tabId, 41)
  assert.equal(tab.browserTabId, 410)
  assert.equal(tab.browserWindowId, 7)
  assert.equal(tab.active, true)
  assert.equal(tab.pinned, true)
  assert.equal(tab.materialized, false)
  assert.equal(tab.discarded, true)
  assert.equal(tab.title, 'Snapshot tab')
})

test('browser tab projector can render a live handle entirely from observed state', () => {
  let nativeReads = 0
  const handle = {
    id: 52,
    isDestroyed: false,
    get url() {
      nativeReads += 1
      throw new Error('native URL read was not allowed')
    },
    get title() {
      nativeReads += 1
      throw new Error('native title read was not allowed')
    },
  } as unknown as WebContentsHandle
  const observed = {
    browserTabId: 520,
    browserWindowId: 8,
    openerTabId: -1,
    url: 'https://observed.example.test/',
    title: 'Observed tab',
    highlighted: true,
    pinned: false,
    groupId: -1,
    materialized: true,
    discarded: false,
    loading: false,
    loadProgress: 1,
    canGoBack: false,
    canGoForward: true,
    devToolsOpened: false,
    favicons: [],
  } as WebContentsObservedState

  const tab = tabFromWebContents(handle, 52, observed, false, undefined, {
    allowNativeFallback: false,
  })

  assert.equal(nativeReads, 0)
  assert.equal(tab.tabId, 52)
  assert.equal(tab.browserTabId, 520)
  assert.equal(tab.active, true)
  assert.equal(tab.canGoForward, true)
  assert.equal(tab.url, 'https://observed.example.test/')
})

test('snapshot projection keeps favicon fallback, status, override, and theme in their own slots', () => {
  const observed = { id: 41, url: 'radius://files/?path=%2Fowned%2Fconfig.toml' }
  for (const theme of ['light', 'dark'] as const) {
    const metadata = { faviconTheme: theme }
    assert.deepEqual(tabFromNativeSnapshotState(observed, 41, false, metadata).favicons,
      [fileIconDataUri('config.toml', theme)])
    assert.deepEqual(tabFromNativeSnapshotState({ ...observed, favicon: fileIconDataUri('main.py') },
      41, false, metadata).favicons, [fileIconDataUri('main.py', theme)])
    assert.deepEqual(tabFromNativeSnapshotState({ ...observed, url: 'radius://chat/' }, 41, false,
      { ...metadata, faviconStatus: 'done', faviconBadgeColor: '#88aaff' }).favicons,
    [getChatPageDoneFaviconDataUri('#88aaff', theme)])
    assert.deepEqual(tabFromNativeSnapshotState(observed, 41, false,
      { ...metadata, faviconOverride: 'owned-override' }).favicons, ['owned-override'])
  }
  assert.deepEqual(tabFromNativeSnapshotState({ ...observed, url: 'https://example.test', favicon: 'site-icon' },
    41, false).favicons, ['site-icon'])
})
