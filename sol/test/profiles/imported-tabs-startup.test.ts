import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_IMPORTED_TABS_PINNED_CAP,
  DEFAULT_IMPORTED_TABS_STARTUP_CAP,
  IMPORTED_STARTUP_GROUP_ID,
  planImportedTabsForStartup,
} from '../../src/shared/profiles/imported-tabs-startup.ts'
import type { BrowserShellImportedTabsSnapshot } from '../../src/shared/profiles/contracts.ts'

function importedTabsSnapshot(tabCount: number): BrowserShellImportedTabsSnapshot {
  return {
    version: 1,
    tabs: Array.from({ length: tabCount }, (_, index) => ({
      url: `https://example.com/${index}`,
      title: `Tab ${index}`,
      ...(index < 11 ? { pinned: true } : {}),
      ...(index >= 12 && index <= 15 ? { groupId: 'source-group' } : {}),
    })),
    groups: [{
      id: 'source-group',
      name: 'Source Group',
      collapsed: true,
      createdAt: 123,
      tabIndexes: [12, 13, 14, 15],
    }],
    activeTabIndex: 13,
  }
}

test('imported tabs startup plan caps live restore tabs and groups non-pinned tabs', () => {
  const plan = planImportedTabsForStartup(importedTabsSnapshot(20), {
    createdAtMs: 456,
    sourceLabel: 'Dia',
  })

  assert.equal(plan.archiveSnapshot?.tabs.length, 20)
  assert.deepEqual(plan.archiveSnapshot?.groups[0], {
    id: 'source-group',
    name: 'Source Group',
    collapsed: true,
    createdAt: 123,
    tabIndexes: [12, 13, 14, 15],
  })

  const startup = plan.startupSnapshot
  assert.ok(startup)
  assert.equal(startup.tabs.length, DEFAULT_IMPORTED_TABS_STARTUP_CAP)
  assert.equal(
    startup.tabs.filter((tab) => tab.pinned === true).length,
    DEFAULT_IMPORTED_TABS_PINNED_CAP,
  )
  assert.deepEqual(
    startup.tabs.map((tab) => tab.url),
    [
      'https://example.com/0',
      'https://example.com/1',
      'https://example.com/2',
      'https://example.com/3',
      'https://example.com/4',
      'https://example.com/5',
      'https://example.com/6',
      'https://example.com/7',
      'https://example.com/8',
      'https://example.com/12',
      'https://example.com/13',
      'https://example.com/14',
      'https://example.com/15',
    ],
  )
  assert.equal(startup.activeTabIndex, 10)
  assert.deepEqual(startup.groups, [{
    id: IMPORTED_STARTUP_GROUP_ID,
    name: 'Imported from Dia',
    collapsed: true,
    createdAt: 456,
    tabIndexes: [9, 10, 11, 12],
  }])

  for (const [index, tab] of startup.tabs.entries()) {
    if (index === startup.activeTabIndex) {
      assert.equal(tab.frozen, undefined, 'active imported startup tab should stay warm')
      assert.equal(tab.discarded, undefined, 'active imported startup tab should stay loaded')
      assert.equal(tab.autoDiscardable, undefined, 'active imported startup tab should not carry cold defaults')
    } else {
      assert.equal(tab.frozen, true, `background imported startup tab ${index} should be frozen`)
      assert.equal(tab.discarded, true, `background imported startup tab ${index} should be discarded`)
      assert.equal(tab.autoDiscardable, true, `background imported startup tab ${index} should be auto-discardable`)
    }

    if (tab.pinned === true) {
      assert.equal(tab.groupId, undefined, `pinned tab ${index} should not be grouped`)
    } else {
      assert.equal(tab.groupId, IMPORTED_STARTUP_GROUP_ID)
    }
  }
})

test('imported tabs startup plan omits the import group when only pinned tabs are live', () => {
  const snapshot = importedTabsSnapshot(12)
  snapshot.tabs.forEach((tab) => {
    tab.pinned = true
    delete tab.groupId
  })
  snapshot.groups = []
  snapshot.activeTabIndex = 10

  const plan = planImportedTabsForStartup(snapshot, {
    maxTabs: 5,
    maxPinnedTabs: 5,
    sourceLabel: 'Chrome',
  })

  assert.deepEqual(plan.startupSnapshot?.tabs.map((tab) => tab.url), [
    'https://example.com/0',
    'https://example.com/1',
    'https://example.com/2',
    'https://example.com/3',
    'https://example.com/10',
  ])
  assert.equal(plan.startupSnapshot?.activeTabIndex, 4)
  assert.deepEqual(plan.startupSnapshot?.groups, [])
})

test('imported tabs startup plan uses Browser as the fallback import group label', () => {
  const plan = planImportedTabsForStartup({
    version: 1,
    tabs: [{ url: 'https://example.com/unpinned' }],
    groups: [],
    activeTabIndex: 0,
  })

  assert.equal(plan.startupSnapshot?.groups[0]?.name, 'Imported from Browser')
})
