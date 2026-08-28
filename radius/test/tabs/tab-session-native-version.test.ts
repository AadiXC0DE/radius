import assert from 'node:assert/strict'
import test from 'node:test'

import {
  browserShellProfileTabSessionSnapshotForNativeRestore,
  normalizeBrowserShellProfileTabSessionSnapshot,
  type BrowserShellProfileTabSessionSnapshot,
} from '../../src/shared/tabs/tab-session.ts'

function internalSnapshot(): BrowserShellProfileTabSessionSnapshot {
  return {
    version: 3,
    windows: [{
      id: 'window-one',
      updatedAt: 10,
      tabs: [{
        id: 'tab-one',
        url: 'https://example.test/',
        favicons: ['https://example.test/favicon.png'],
      }],
      groups: [],
      activeTabId: 'tab-one',
    }],
    lastActiveWindowId: 'window-one',
  }
}

test('native tab-session adapter writes Electron schema v3', () => {
  const snapshot = internalSnapshot()
  assert.deepEqual(
    browserShellProfileTabSessionSnapshotForNativeRestore(snapshot),
    {
      ...snapshot,
      version: 3,
      windows: snapshot.windows.map((window) => ({
        ...window,
        tabs: window.tabs.map((tab) => ({ ...tab, restoreDisposition: 'immediate' as const })),
      })),
    },
  )
})

test('native Electron schema v3 normalizes back to Radius schema v3', () => {
  const snapshot = internalSnapshot()
  const nativeSnapshot = browserShellProfileTabSessionSnapshotForNativeRestore(snapshot)
  assert.deepEqual(
    normalizeBrowserShellProfileTabSessionSnapshot(nativeSnapshot),
    nativeSnapshot,
  )
})
