import assert from 'node:assert/strict'
import test from 'node:test'

import {
  GETTING_STARTED_TAB_GROUP_NAME,
  GETTING_STARTED_TAB_URLS,
  withGettingStartedTabGroup,
} from '../../src/shared/tabs/getting-started-tabs.ts'
import type { BrowserShellTabSessionSnapshot } from '../../src/shared/tabs/tab-session.ts'

test('Getting Started tabs restore as one expanded native tab group', () => {
  const snapshot = withGettingStartedTabGroup(null, 123)

  assert.deepEqual(snapshot.tabs.map((tab) => tab.url), GETTING_STARTED_TAB_URLS)
  assert.equal(snapshot.activeTabId, snapshot.tabs[0]?.id)
  assert.equal(snapshot.groups.length, 1)
  assert.deepEqual(snapshot.groups[0], {
    id: 'radius-getting-started',
    name: GETTING_STARTED_TAB_GROUP_NAME,
    collapsed: false,
    createdAt: 123,
    tabIds: snapshot.tabs.map((tab) => tab.id),
    metadata: {
      radius: {
        group: {
          id: 'radius-getting-started',
          name: GETTING_STARTED_TAB_GROUP_NAME,
          pinned: false,
          createdAt: 123,
        },
      },
    },
  })
  assert.ok(snapshot.tabs.every((tab) => tab.groupId === snapshot.groups[0]?.id))
})

test('Getting Started tabs append to imported startup tabs without disturbing their group', () => {
  const imported: BrowserShellTabSessionSnapshot = {
    version: 3,
    tabs: [
      { id: 'imported-pinned', url: 'https://example.com/pinned', pinned: true },
      { id: 'imported-tab', url: 'https://example.com/tab', groupId: 'imported-group' },
    ],
    groups: [{
      id: 'imported-group',
      name: 'Imported from Browser',
      collapsed: true,
      createdAt: 1,
      tabIds: ['imported-tab'],
    }],
    activeTabId: 'imported-tab',
    layout: {
      slots: [
        {
          id: 'slot-imported-pinned',
          root: { kind: 'leaf', id: 'cell-imported-pinned', tabId: 'imported-pinned' },
        },
        {
          id: 'slot-imported-tab',
          root: { kind: 'leaf', id: 'cell-imported-tab', tabId: 'imported-tab' },
        },
      ],
      activeSlotId: 'slot-imported-tab',
      focusedCellId: 'cell-imported-tab',
    },
  }

  const snapshot = withGettingStartedTabGroup(imported, 456)

  assert.deepEqual(snapshot.tabs.slice(0, 2), imported.tabs)
  assert.deepEqual(snapshot.groups[0], imported.groups[0])
  assert.deepEqual(snapshot.tabs.slice(2).map((tab) => tab.url), GETTING_STARTED_TAB_URLS)
  assert.equal(snapshot.groups[1]?.name, GETTING_STARTED_TAB_GROUP_NAME)
  assert.equal(snapshot.activeTabId, snapshot.tabs[2]?.id)
  assert.equal(snapshot.layout?.activeSlotId, `slot-${snapshot.activeTabId}`)
  assert.equal(snapshot.layout?.focusedCellId, `cell-${snapshot.activeTabId}`)
})

test('Getting Started tab and group ids avoid existing session collisions', () => {
  const existing: BrowserShellTabSessionSnapshot = {
    version: 3,
    tabs: [{
      id: 'radius-getting-started-tab-1',
      url: 'https://example.com',
      groupId: 'radius-getting-started',
    }],
    groups: [{
      id: 'radius-getting-started',
      name: 'Existing',
      collapsed: false,
      createdAt: 1,
      tabIds: ['radius-getting-started-tab-1'],
    }],
    activeTabId: 'radius-getting-started-tab-1',
  }

  const snapshot = withGettingStartedTabGroup(existing, 789)
  const gettingStartedGroup = snapshot.groups.at(-1)

  assert.equal(gettingStartedGroup?.id, 'radius-getting-started-2')
  assert.equal(snapshot.tabs[1]?.id, 'radius-getting-started-tab-1-2')
  assert.ok(snapshot.tabs.slice(1).every((tab) => tab.groupId === gettingStartedGroup?.id))
})
