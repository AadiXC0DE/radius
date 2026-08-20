import assert from 'node:assert/strict'
import test from 'node:test'

import { browserImportWindowRestore } from '../../src/main/features/profiles/import/browser-import-window-restore.ts'
import { IMPORTED_STARTUP_WINDOW_ID } from '../../src/shared/profiles/imported-tabs-session.ts'
import type { BrowserShellProfileRecord } from '../../src/shared/profiles/contracts.ts'
import type { BrowserShellProfileWindowSession } from '../../src/shared/tabs/tab-session.ts'

function profileWithPendingTabs(): BrowserShellProfileRecord {
  return {
    id: 'imported-profile',
    name: 'Imported Profile',
    avatar: '',
    partition: 'persist:profile-imported-profile',
    createdAtMs: 1,
    pendingImportedTabsSnapshot: {
      version: 1,
      tabs: [
        { url: 'https://example.com/one' },
        { url: 'https://example.com/two' },
      ],
      groups: [],
      activeTabIndex: 1,
    },
  }
}

function importedWindow(): BrowserShellProfileWindowSession {
  return {
    id: IMPORTED_STARTUP_WINDOW_ID,
    updatedAt: 2,
    tabs: [
      { id: 'imported-tab-0', url: 'https://example.com/one' },
      { id: 'imported-tab-1', url: 'https://example.com/two' },
    ],
    groups: [],
    activeTabId: 'imported-tab-1',
  }
}

test('imported profile windows receive the seeded native startup snapshot', () => {
  assert.deepEqual(browserImportWindowRestore(profileWithPendingTabs(), [importedWindow()]), {
    browserTabSessionWindow: {
      version: 3,
      tabs: [
        { id: 'imported-tab-0', url: 'https://example.com/one' },
        { id: 'imported-tab-1', url: 'https://example.com/two' },
      ],
      groups: [],
      activeTabId: 'imported-tab-1',
    },
    tabSessionWindowId: IMPORTED_STARTUP_WINDOW_ID,
  })
})

test('ordinary profiles do not adopt an imported startup window', () => {
  const profile = profileWithPendingTabs()
  delete profile.pendingImportedTabsSnapshot

  assert.equal(browserImportWindowRestore(profile, [importedWindow()]), null)
})

test('an unrelated saved window cannot substitute for the seeded import window', () => {
  const window = importedWindow()
  window.id = 'ordinary-window'

  assert.equal(browserImportWindowRestore(profileWithPendingTabs(), [window]), null)
})
