import assert from 'node:assert/strict'
import test from 'node:test'

import {
  migrateRetiredSolProfileTabSessionSnapshot,
  type BrowserShellProfileTabSessionSnapshot,
} from '../../src/shared/tabs/tab-session.ts'

function persistedSnapshot(): BrowserShellProfileTabSessionSnapshot {
  return {
    version: 3,
    windows: [{
      id: 'window-one',
      updatedAt: 10,
      tabs: [{
        id: 'chat-tab',
        url: 'sol://chat/?id=chat%3Alegacy&projectAttached=1#ready',
        title: 'Legacy chat',
        navigationHistory: {
          activeIndex: 1,
          entries: [
            { url: 'https://example.test/', title: 'Example' },
            { url: 'sol://chat/?id=chat%3Alegacy&projectAttached=1#ready', title: 'Legacy chat' },
            { url: 'sol://settings/security', title: 'Security' },
          ],
        },
        metadata: {
          radius: {
            chatRestore: {
              conversationId: 'chat:legacy',
            },
          },
        },
      }, {
        id: 'web-tab',
        url: 'https://example.test/',
      }],
      groups: [],
      activeTabId: 'chat-tab',
    }],
    lastActiveWindowId: 'window-one',
  }
}

test('persisted Sol tab URLs migrate to Radius without changing chat identity or layout', () => {
  const original = persistedSnapshot()
  const migration = migrateRetiredSolProfileTabSessionSnapshot(original)

  assert.equal(migration.migratedUrlCount, 3)
  assert.equal(
    migration.snapshot.windows[0]?.tabs[0]?.url,
    'radius://chat/?id=chat%3Alegacy&projectAttached=1#ready',
  )
  assert.deepEqual(
    migration.snapshot.windows[0]?.tabs[0]?.navigationHistory?.entries.map((entry) => entry.url),
    [
      'https://example.test/',
      'radius://chat/?id=chat%3Alegacy&projectAttached=1#ready',
      'radius://settings/security',
    ],
  )
  assert.deepEqual(migration.snapshot.windows[0]?.tabs[0]?.metadata, original.windows[0]?.tabs[0]?.metadata)
  assert.equal(migration.snapshot.windows[0]?.activeTabId, 'chat-tab')
  assert.equal(migration.snapshot.lastActiveWindowId, 'window-one')
  assert.equal(original.windows[0]?.tabs[0]?.url, 'sol://chat/?id=chat%3Alegacy&projectAttached=1#ready')
})

test('the Sol migration is idempotent and does not create a runtime compatibility alias', () => {
  const first = migrateRetiredSolProfileTabSessionSnapshot(persistedSnapshot())
  const second = migrateRetiredSolProfileTabSessionSnapshot(first.snapshot)

  assert.equal(second.migratedUrlCount, 0)
  assert.equal(second.snapshot, first.snapshot)
})

test('malformed and non-Sol URLs remain unchanged', () => {
  const snapshot = persistedSnapshot()
  snapshot.windows[0]!.tabs[0]!.url = 'not a url'
  snapshot.windows[0]!.tabs[0]!.navigationHistory = {
    activeIndex: 0,
    entries: [
      { url: 'browser-shell://chat/?id=chat%3Alegacy' },
      { url: 'https://example.test/sol://chat/' },
    ],
  }

  const migration = migrateRetiredSolProfileTabSessionSnapshot(snapshot)
  assert.equal(migration.migratedUrlCount, 0)
  assert.equal(migration.snapshot, snapshot)
})
