import assert from 'node:assert/strict'
import test from 'node:test'

import {
  compareTabSessionSnapshots,
} from '../../src/main/features/tabs/tab-session-equivalence.ts'
import type { BrowserShellProfileTabSessionSnapshot } from '../../src/shared/tabs/tab-session.ts'

function snapshot(overrides: Partial<BrowserShellProfileTabSessionSnapshot> = {}): BrowserShellProfileTabSessionSnapshot {
  return {
    version: 3,
    windows: [
      {
        id: 'window-1',
        updatedAt: 10,
        activeTabId: 'tab-2',
        tabs: [
          {
            id: 'tab-1',
            url: 'https://one.test/',
            pinned: true,
            navigationHistory: {
              activeIndex: 1,
              entries: [{ url: 'https://start.test/' }, { url: 'https://one.test/' }],
            },
          },
          { id: 'tab-2', url: 'https://two.test/', groupId: 'group-1' },
        ],
        groups: [
          {
            id: 'group-1',
            name: 'Group',
            collapsed: false,
            createdAt: 1,
            tabIds: ['tab-2'],
          },
        ],
        layout: {
          slots: [
            {
              id: 'slot-1',
              root: {
                kind: 'split',
                id: 'split-1',
                axis: 'horizontal',
                children: [
                  { kind: 'leaf', id: 'leaf-1', tabId: 'tab-1' },
                  { kind: 'leaf', id: 'leaf-2', tabId: 'tab-2' },
                ],
              },
            },
          ],
          activeSlotId: 'slot-1',
          focusedCellId: 'leaf-2',
        },
      },
    ],
    lastActiveWindowId: 'window-1',
    ...overrides,
  }
}

test('session equivalence detects a changed restore policy', () => {
  const expected = snapshot()
  expected.windows[0].tabs[0].restoreDisposition = 'on-demand'
  const actual = structuredClone(expected)
  actual.windows[0].tabs[0].restoreDisposition = 'eager'
  const result = compareTabSessionSnapshots(actual, expected)
  assert.equal(result.equivalent, false)
  assert.deepEqual(result.divergences.map(item => item.path), ['$.windows[0].tabs[0].restoreDisposition'])
})

test('session equivalence ignores timestamps and bridge-only empty-group policy fields', () => {
  const legacy = snapshot()
  const native = snapshot({
    windows: [
      {
        ...legacy.windows[0],
        updatedAt: 20,
        groups: legacy.windows[0].groups.map((group) => ({
          ...group,
          preserveWhenEmpty: true,
          emptyGroupOrderIndex: 0,
        })),
      },
    ],
  })
  assert.equal(compareTabSessionSnapshots(native, legacy).equivalent, true)
})

test('session equivalence identifies order, history, group, split, pin, and active divergences', () => {
  const legacy = snapshot()
  const changed = snapshot({
    windows: [
      {
        ...legacy.windows[0],
        activeTabId: 'tab-1',
        tabs: [
          { ...legacy.windows[0].tabs[1] },
          { ...legacy.windows[0].tabs[0], pinned: false, navigationHistory: undefined },
        ],
        groups: [],
        layout: undefined,
      },
    ],
  })
  const comparison = compareTabSessionSnapshots(changed, legacy)
  assert.equal(comparison.equivalent, false)
  assert.ok(comparison.divergences.some((entry) => entry.path.includes('activeTabId')))
  assert.ok(comparison.divergences.some((entry) => entry.path.includes('tabs[0].id')))
  assert.ok(comparison.divergences.some((entry) => entry.path.includes('groups.length')))
  assert.ok(comparison.divergences.some((entry) => entry.path.includes('layout')))
})

test('session equivalence rejects native snapshots that drop chat restore metadata', () => {
  const legacy = snapshot({
    windows: [{
      ...snapshot().windows[0],
      tabs: snapshot().windows[0].tabs.map((tab, index) => index === 1
        ? {
            ...tab,
            url: 'radius://chat/?id=chat%3Arestore-regression',
            metadata: {
              radius: {
                chat: {
                  conversationId: 'chat:restore-regression',
                  profileId: 'default',
                },
              },
            },
          }
        : tab),
    }],
  })
  const native = snapshot({
    windows: [{
      ...legacy.windows[0],
      tabs: legacy.windows[0].tabs.map((tab) => {
        const { metadata: _metadata, ...withoutMetadata } = tab
        return withoutMetadata
      }),
    }],
  })

  const comparison = compareTabSessionSnapshots(native, legacy)
  assert.equal(comparison.equivalent, false)
  assert.ok(comparison.divergences.some((entry) => entry.path.includes('metadata')))
})
