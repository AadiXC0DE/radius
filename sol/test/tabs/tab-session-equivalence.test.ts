import assert from 'node:assert/strict'
import test from 'node:test'

import {
  compareTabSessionSnapshots,
  resolveTabSessionReadMode,
  selectTabSessionRead,
} from '../../src/main/features/tabs/tab-session-equivalence.ts'
import type { BrowserShellProfileTabSessionSnapshot } from '../../src/shared/tabs/tab-session.ts'

function snapshot(overrides: Partial<BrowserShellProfileTabSessionSnapshot> = {}): BrowserShellProfileTabSessionSnapshot {
  return {
    version: 2,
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
            url: 'sol://chat/?id=chat%3Arestore-regression',
            metadata: {
              sol: {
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

test('bridge reads require equivalence and fall back to the legacy snapshot on divergence', () => {
  const legacy = snapshot()
  const native = snapshot({ lastActiveWindowId: null })
  const selection = selectTabSessionRead({ mode: 'bridge', nativeSnapshot: native, legacySnapshot: legacy })
  assert.equal(selection.source, 'legacy')
  assert.equal(selection.fallback, true)
  assert.equal(selection.trigger, 'snapshot-divergence')
})

test('shadow reads compare native state without giving it startup authority', () => {
  const legacy = snapshot()
  const native = snapshot()
  const selection = selectTabSessionRead({ mode: 'shadow', nativeSnapshot: native, legacySnapshot: legacy })
  assert.equal(selection.source, 'legacy')
  assert.equal(selection.fallback, false)
  assert.equal(selection.comparison?.equivalent, true)
})

test('read mode defaults to the Electron bridge and supports rollback', () => {
  assert.equal(resolveTabSessionReadMode(undefined), 'bridge')
  assert.equal(resolveTabSessionReadMode('legacy'), 'legacy')
  assert.equal(resolveTabSessionReadMode('shadow'), 'shadow')
})
