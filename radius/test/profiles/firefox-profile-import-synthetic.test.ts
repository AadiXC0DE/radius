import assert from 'node:assert/strict'
import test from 'node:test'
import type { BrowserShellProfileRecord } from '../../src/shared/profiles/contracts'
import { importFirefoxProfileToProfile, type FirefoxNativeImportSession } from '../../src/main/features/profiles/import/firefox-profile-import'
import type { FirefoxSqliteReader } from '../../../packages/profile-extractor/src/firefox-reader'

const profile = { partition: 'persist:synthetic-firefox-target' } as BrowserShellProfileRecord
const columns = ['id', 'type', 'parent', 'position', 'title', 'dateAdded', 'guid', 'fk', 'url', 'visit_count', 'last_visit_date', 'place_id', 'visit_date', 'visit_type', 'from_visit']
function database(visitCount = 2, extraBookmarks: Record<string, unknown>[] = []): FirefoxSqliteReader {
  return (_path, read) => read(sql => {
    if (sql.startsWith('PRAGMA')) return columns.map(name => ({ name }))
    if (sql.includes('FROM moz_bookmarks')) return [
      { id: 1, type: 2, parent: 0, position: 0, title: '', guid: 'root________' },
      { id: 2, type: 2, parent: 1, position: 0, title: 'Source toolbar', guid: 'toolbar_____' },
      { id: 3, type: 1, parent: 2, position: 0, title: 'Same', guid: 'a', url: 'https://same.invalid' },
      { id: 4, type: 1, parent: 2, position: 1, title: 'Same', guid: 'b', url: 'https://same.invalid' },
      ...extraBookmarks,
    ]
    if (sql.includes('SELECT * FROM moz_places')) return [{ id: 1, url: 'https://same.invalid', title: 'Same', visit_count: visitCount, last_visit_date: visitCount * 1000000 }]
    if (sql.includes('SELECT * FROM moz_historyvisits')) return Array.from({ length: visitCount }, (_, index) => ({ id: index + 1, place_id: 1, visit_date: (index + 1) * 1000000, visit_type: 1, from_visit: index }))
    throw new Error(`Unexpected synthetic query: ${sql}`)
  })
}

test('Firefox writer routes toolbar children to canonical root, preserves duplicate URLs and counts native acknowledgements', async () => {
  let flushes = 0
  const destination: FirefoxNativeImportSession = {
    async importBookmarks(tree, options) {
      assert.deepEqual(options, { parentId: '1' })
      assert.equal(tree.length, 2)
      assert.ok(tree.every(node => node.type === 'bookmark' && node.url === 'https://same.invalid'))
      assert.notEqual(tree[0]?.id, tree[1]?.id)
      assert.deepEqual(tree.map(node => node.metadata?.sourceGuid), ['a', 'b'])
      return { success: true, imported: ['bookmarks'], counts: { bookmarkUrls: 2 } }
    },
    async importHistory(entries) {
      assert.deepEqual(entries.map(row => row.url), ['https://same.invalid', 'https://same.invalid'])
      assert.deepEqual(entries.map(row => row.visitTime), [1000, 2000])
      return { success: true, counts: { history: 2 } }
    },
    async flushProfileStores() { flushes++ },
  }
  const out = await importFirefoxProfileToProfile({ sourceProfilePath: '/synthetic', profile, stores: { bookmarks: true, history: true } }, {
    sqliteReader: database(), getSession(partition) { assert.equal(partition, profile.partition); return destination },
  })
  assert.deepEqual(out.counts, { bookmarks: 2, history: 2 })
  assert.deepEqual(out.imported, ['bookmarks', 'history'])
  assert.equal(flushes, 1)
})

const additionalRoots: Record<string, unknown>[] = [
  { id: 5, type: 2, parent: 1, position: 1, title: 'Other', guid: 'unfiled_____' },
  { id: 6, type: 1, parent: 5, position: 0, title: 'Same', guid: 'other-link', url: 'https://same.invalid' },
  { id: 7, type: 2, parent: 1, position: 2, title: 'Mobile', guid: 'mobile______' },
  { id: 8, type: 1, parent: 7, position: 0, title: 'Same', guid: 'mobile-a', url: 'https://same.invalid' },
  { id: 9, type: 1, parent: 7, position: 1, title: 'Same', guid: 'mobile-b', url: 'https://same.invalid' },
  { id: 10, type: 2, parent: 1, position: 3, title: 'Menu', guid: 'menu________' },
  { id: 11, type: 1, parent: 10, position: 0, title: 'Same', guid: 'menu-link', url: 'https://same.invalid' },
  { id: 12, type: 2, parent: 1, position: 4, title: 'Source toolbar', guid: 'ordinary-folder' },
  { id: 13, type: 1, parent: 12, position: 0, title: 'Same', guid: 'ordinary-link', url: 'https://same.invalid' },
]

test('Firefox writer batches canonical roots, retains special/user folders and aggregates actual counts including zero', async () => {
  const calls: string[] = []
  const identities: string[] = []
  const out = await importFirefoxProfileToProfile({ sourceProfilePath: '/synthetic', profile, stores: { bookmarks: true } }, {
    sqliteReader: database(2, additionalRoots), getSession: () => ({
      async importBookmarks(nodes, options) {
        const parentId = options!.parentId!
        calls.push(parentId)
        if (parentId === '1') {
          assert.equal(nodes.length, 2)
          assert.ok(nodes.every(node => node.type === 'bookmark'))
        } else if (parentId === '2') {
          assert.deepEqual(nodes.map(node => node.type), ['bookmark', 'folder', 'folder'])
          assert.deepEqual(nodes.map(node => node.title), ['Same', 'Menu', 'Source toolbar'])
          assert.equal(nodes[1]?.role, 'menu')
          assert.equal(nodes[1]?.metadata?.sourceGuid, 'menu________')
          assert.equal(nodes[2]?.role, undefined)
        } else {
          assert.equal(parentId, '3')
          assert.equal(nodes.length, 2)
        }
        for (const node of nodes) {
          const leaves = node.type === 'folder' ? node.children : [node]
          for (const leaf of leaves) {
            assert.ok(leaf.type === 'bookmark' && leaf.url === 'https://same.invalid')
            identities.push(leaf.id!)
          }
        }
        return { success: true, imported: ['bookmarks'], counts: { bookmarkUrls: parentId === '1' ? 1 : parentId === '2' ? 2 : 0 } }
      },
      async flushProfileStores() {},
    }),
  })
  assert.deepEqual(calls, ['1', '2', '3'])
  assert.equal(identities.length, 7)
  assert.equal(new Set(identities).size, 7)
  assert.equal(out.counts.bookmarks, 3)
  assert.equal(out.skipped.bookmarks, 4)
  assert.deepEqual(out.imported, ['bookmarks'])
})

test('Firefox bookmark batch failure preserves earlier counts and continues other roots without default-root fallback', async () => {
  const calls: string[] = []
  const out = await importFirefoxProfileToProfile({ sourceProfilePath: '/synthetic', profile, stores: { bookmarks: true } }, {
    sqliteReader: database(2, additionalRoots), getSession: () => ({
      async importBookmarks(_nodes, options) {
        calls.push(options!.parentId!)
        if (options?.parentId === '2') throw new Error('synthetic write failure')
        return { counts: { bookmarkUrls: 2 } }
      },
      async flushProfileStores() {},
    }),
  })
  assert.deepEqual(calls, ['1', '2', '3'])
  assert.equal(out.counts.bookmarks, 4)
  assert.equal(out.skipped.bookmarks, 3)
  assert.deepEqual(out.imported, ['bookmarks'])
  assert.ok(out.warnings.some(message => message.includes('root 2 failed')))
})

test('Firefox writer opts in explicitly and does not initialize destination or read stores without consent', async () => {
  const out = await importFirefoxProfileToProfile({ sourceProfilePath: '/synthetic', profile, stores: { cookies: true, tabs: true } }, {
    sqliteReader: () => { throw new Error('unexpected SQLite access') }, getSession() { throw new Error('unexpected destination access') },
  })
  assert.deepEqual(out, { imported: [], counts: {}, skipped: {}, warnings: [] })
})

test('Firefox password-only request reports native gap without source or destination access', async () => {
  const out = await importFirefoxProfileToProfile({ sourceProfilePath: '/synthetic', profile, stores: { passwords: true } }, {
    sqliteReader: () => { throw new Error('unexpected SQLite access') }, getSession() { throw new Error('unexpected destination access') },
  })
  assert.equal(out.counts.passwords, 0)
  assert.match(out.warnings[0]!, /native NSS\/key4.db bridge/)
})

test('missing native APIs report skipped stores without fabricated imports', async () => {
  const out = await importFirefoxProfileToProfile({ sourceProfilePath: '/synthetic', profile, stores: { bookmarks: true, history: true, passwords: true } }, { sqliteReader: database(), getSession: () => ({}) })
  assert.deepEqual(out.counts, { passwords: 0, bookmarks: 0, history: 0 })
  assert.deepEqual(out.imported, [])
  assert.equal(out.skipped.bookmarks, 2)
  assert.equal(out.skipped.history, 2)
  assert.ok(out.warnings.some(w => w.includes('session.importBookmarks')))
  assert.ok(out.warnings.some(w => w.includes('session.importHistory')))
})

test('zero or absent native counts remain zero even when API reports success/imported', async () => {
  const out = await importFirefoxProfileToProfile({ sourceProfilePath: '/synthetic', profile, stores: { bookmarks: true, history: true } }, {
    sqliteReader: database(), getSession: () => ({
      importBookmarks: async () => ({ success: true, imported: ['bookmarks'], counts: { bookmarkUrls: 0 } }),
      importHistory: async () => ({ success: true, imported: ['history'] }),
    }),
  })
  assert.deepEqual(out.counts, { bookmarks: 0, history: 0 })
  assert.deepEqual(out.imported, [])
  assert.ok(out.warnings.some(w => w.includes('unconfirmed')))
})

test('bookmark failure does not prevent history; counts survive later durable flush failure', async () => {
  const out = await importFirefoxProfileToProfile({ sourceProfilePath: '/synthetic', profile, stores: { bookmarks: true, history: true } }, {
    sqliteReader: database(), getSession: () => ({
      importBookmarks: async () => { throw new Error('sensitive backend detail must not leak') },
      importHistory: async entries => ({ counts: { history: entries.length } }),
      flushProfileStores: async () => { throw new Error('sensitive backend detail must not leak') },
    }),
  })
  assert.deepEqual(out.counts, { bookmarks: 0, history: 2 })
  assert.deepEqual(out.imported, ['history'])
  assert.ok(out.warnings.some(w => w.includes('flush failed')))
  assert.ok(out.warnings.every(w => !w.includes('sensitive backend')))
})

test('history chunk failure preserves acknowledged earlier writes and stops subsequent chunks', async () => {
  let calls = 0
  const out = await importFirefoxProfileToProfile({ sourceProfilePath: '/synthetic', profile, stores: { history: true } }, {
    sqliteReader: database(600), getSession: () => ({
      importHistory: async entries => { calls++; if (calls === 2) throw new Error('synthetic failure'); return { counts: { history: entries.length } } },
      flushProfileStores: async () => {},
    }),
  })
  assert.equal(calls, 2)
  assert.equal(out.counts.history, 250)
  assert.equal(out.skipped.history, 350)
  assert.deepEqual(out.imported, ['history'])
})

test('native partial failure retains actual reported counts and reasons', async () => {
  const out = await importFirefoxProfileToProfile({ sourceProfilePath: '/synthetic', profile, stores: { history: true } }, {
    sqliteReader: database(), getSession: () => ({ importHistory: async () => ({ success: false, counts: { history: 1 }, skipped: [{ surface: 'history', reason: 'unsupported source URL', count: 1 }] }) }),
  })
  assert.equal(out.counts.history, 1)
  assert.equal(out.skipped.history, 1)
  assert.ok(out.warnings.some(w => w.includes('unsupported source URL')))
  assert.ok(out.warnings.some(w => w.includes('reported a failure')))
})

test('unacknowledged partial native writes still trigger a durable flush attempt', async () => {
  let flushes = 0
  const out = await importFirefoxProfileToProfile({ sourceProfilePath: '/synthetic', profile, stores: { bookmarks: true } }, {
    sqliteReader: database(), getSession: () => ({
      importBookmarks: async () => { throw new Error('failed after a possible partial write') },
      flushProfileStores: async () => { flushes++ },
    }),
  })
  assert.equal(out.counts.bookmarks, 0)
  assert.equal(flushes, 1)
  assert.ok(out.warnings.some(w => w.includes('unacknowledged partial writes')))
})

test('malformed source surfaces remain explicit failures independently', async () => {
  const out = await importFirefoxProfileToProfile({ sourceProfilePath: '/synthetic', profile, stores: { bookmarks: true, history: true } }, {
    sqliteReader: () => { throw new Error('malformed synthetic DB') }, getSession: () => ({ importHistory: async () => { throw new Error('must not write') } }),
  })
  assert.deepEqual(out.counts, { bookmarks: 0, history: 0 })
  assert.equal(out.warnings.filter(w => w.includes('source is missing, malformed')).length, 2)
})

test('destination failure is bounded and does not fallback to default partition', async () => {
  let sessions = 0
  const out = await importFirefoxProfileToProfile({ sourceProfilePath: '/synthetic', profile, stores: { history: true } }, {
    sqliteReader: database(), getSession: () => { sessions++; throw new Error('synthetic failure') },
  })
  assert.equal(sessions, 1)
  assert.equal(out.counts.history, 0)
  assert.match(out.warnings[0]!, /selected destination partition/)
})
