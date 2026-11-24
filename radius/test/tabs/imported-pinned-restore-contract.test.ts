import assert from 'node:assert/strict'
import test from 'node:test'

import { importedTabsSnapshotToTabSessionSnapshot } from '../../src/shared/profiles/imported-tabs-session.ts'
import type {
  BrowserImportSource,
  BrowserShellImportedTabsSnapshot,
} from '../../src/shared/profiles/contracts.ts'

const browserImportSources = ['arc', 'dia', 'chrome', 'brave', 'safari', 'firefox'] satisfies BrowserImportSource[]

test('imported browser tab snapshots are converted to persisted restore snapshots', () => {
  const importedSnapshot: BrowserShellImportedTabsSnapshot = {
    version: 1,
    tabs: [
      {
        url: 'https://example.com/pinned',
        title: 'Pinned',
        pinned: true,
        favicons: ['https://example.com/favicon.ico'],
      },
      {
        url: 'https://example.com/a',
        title: 'A',
        frozen: true,
        discarded: true,
      },
      {
        url: 'https://example.com/b',
        title: 'B',
      },
    ],
    groups: [{
      id: 'group-work',
      name: 'Work',
      collapsed: true,
      createdAt: 123,
      tabIndexes: [1, 2],
    }],
    activeTabIndex: 2,
  }

  const restoredSnapshot = importedTabsSnapshotToTabSessionSnapshot(importedSnapshot)

  assert.deepEqual(restoredSnapshot, {
    version: 3,
    tabs: [
      {
        id: 'imported-tab-0',
        restoreDisposition: 'on-demand',
        url: 'https://example.com/pinned',
        title: 'Pinned',
        favicons: ['https://example.com/favicon.ico'],
        pinned: true,
      },
      {
        id: 'imported-tab-1',
        restoreDisposition: 'on-demand',
        url: 'https://example.com/a',
        title: 'A',
        groupId: 'group-work',
        frozen: true,
        discarded: true,
      },
      {
        id: 'imported-tab-2',
        restoreDisposition: 'immediate',
        url: 'https://example.com/b',
        title: 'B',
        groupId: 'group-work',
      },
    ],
    groups: [{
      id: 'group-work',
      name: 'Work',
      collapsed: true,
      createdAt: 123,
      tabIds: ['imported-tab-1', 'imported-tab-2'],
    }],
    activeTabId: 'imported-tab-2',
    layout: {
      slots: [
        {
          id: 'slot-imported-tab-0',
          root: {
            kind: 'leaf',
            id: 'cell-imported-tab-0',
            tabId: 'imported-tab-0',
          },
        },
        {
          id: 'slot-imported-tab-1',
          root: {
            kind: 'leaf',
            id: 'cell-imported-tab-1',
            tabId: 'imported-tab-1',
          },
        },
        {
          id: 'slot-imported-tab-2',
          root: {
            kind: 'leaf',
            id: 'cell-imported-tab-2',
            tabId: 'imported-tab-2',
          },
        },
      ],
      activeSlotId: 'slot-imported-tab-2',
      focusedCellId: 'cell-imported-tab-2',
    },
  })
})

test('all browser providers with pending tab snapshots convert through the same restore shape', () => {
  for (const sourceBrowser of browserImportSources) {
    const restoredSnapshot = importedTabsSnapshotToTabSessionSnapshot({
      version: 1,
      tabs: [{
        url: `https://${sourceBrowser}.example.com/restore`,
        title: `${sourceBrowser} tab`,
        pinned: sourceBrowser === 'arc' || sourceBrowser === 'dia',
      }],
      groups: [],
      activeTabIndex: 0,
    })

    assert.equal(restoredSnapshot?.version, 3)
    assert.equal(restoredSnapshot?.tabs.length, 1)
    assert.equal(restoredSnapshot?.tabs[0]?.url, `https://${sourceBrowser}.example.com/restore`)
    assert.equal(restoredSnapshot?.tabs[0]?.pinned === true, sourceBrowser === 'arc' || sourceBrowser === 'dia')
    assert.equal(restoredSnapshot?.activeTabId, 'imported-tab-0')
  }
})
