import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { HistoryImportCursors } from '../../src/main/features/settings/import-data/history-cursors'
import { importedProfileForSource } from '../../src/main/features/settings/import-data/import-identity'
import { appendMissingImportedTabs, savedSpaceWindows } from '../../src/main/features/settings/import-data/space-tab-merge'
import { existingOtherBookmarks, planBookmarkMerge } from '../../src/main/features/settings/import-data/bookmark-merge'
import { queueProfileStorageRemoval, removeQueuedProfileStorage } from '../../src/main/features/profiles/profile-storage-removal'

function temporary(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'radius-reimport-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

test('one source profile resolves to one destination, however many older copies exist', () => {
  const copy = (id: string, extra: object = {}) => ({ id, createdAtMs: 1, importedFromBrowser: 'chrome' as const, importedFrom: '/source/Default', ...extra })
  const profiles = [
    copy('oldest', { createdAtMs: 1 }),
    copy('in-use', { createdAtMs: 2, lastOpenedAtMs: 50 }),
    copy('newest', { createdAtMs: 3 }),
    copy('private', { lastOpenedAtMs: 99, offTheRecord: true }),
    copy('other-source', { importedFrom: '/source/Profile 1', lastOpenedAtMs: 99 }),
    copy('other-browser', { importedFromBrowser: 'dia' as const, lastOpenedAtMs: 99 }),
  ]
  assert.equal(importedProfileForSource(profiles, 'chrome', '/source/Default')?.id, 'in-use')
  assert.equal(importedProfileForSource(profiles.filter(p => p.id !== 'in-use'), 'chrome', '/source/Default')?.id, 'oldest',
    'never-opened copies resolve to the same one every time')
  assert.equal(importedProfileForSource(profiles, 'chrome', '/source/Profile 9'), undefined)
  assert.equal(importedProfileForSource(profiles, 'chrome', ''), undefined, 'a file import has no source identity')
})

test('history resumes after the last imported visit, per source and destination', t => {
  const path = join(temporary(t), 'history-import-cursors.json')
  const key = { source: 'chrome', profilePath: '/source/Default', destination: 'michael' }
  const cursors = new HistoryImportCursors(path)
  assert.equal(cursors.get(key), 0)
  cursors.advance(key, 500)
  cursors.advance(key, 46411)
  cursors.advance(key, 1000)
  assert.equal(new HistoryImportCursors(path).get(key), 46411, 'progress survives a restart and never moves backwards')
  assert.equal(cursors.get({ ...key, destination: 'another-profile' }), 0)
  assert.equal(cursors.get({ ...key, profilePath: '/source/Profile 1' }), 0)
  cursors.advance({ ...key, destination: 'another-profile' }, 7)
  cursors.forgetDestination('michael')
  assert.equal(cursors.get(key), 0, 'a deleted destination starts over')
  assert.equal(cursors.get({ ...key, destination: 'another-profile' }), 7)
  cursors.reset({ ...key, destination: 'another-profile' })
  assert.equal(cursors.get({ ...key, destination: 'another-profile' }), 0)
  writeFileSync(path, '{ not json')
  assert.equal(cursors.get(key), 0, 'an unreadable file costs deduplication, not the import')
})

test('new tabs join an existing Space at the end, into the folder they came from', () => {
  const window = { id: 'space:s1:import', updatedAt: 1, activeTabId: 'tab-0',
    tabs: [{ id: 'tab-0', url: 'https://kept.invalid/', title: 'Renamed by the user' }, { id: 'tab-1', url: 'https://docs.invalid/', groupId: 'g-user' }],
    groups: [{ id: 'g-user', name: 'Docs', collapsed: false, createdAt: 1, tabIds: ['tab-1'] }] }
  const incoming = { version: 3 as const, activeTabId: 'imported-tab-0', tabs: [
    { id: 'imported-tab-0', url: 'https://kept.invalid/', title: 'Source title' },
    { id: 'imported-tab-1', url: 'https://new-doc.invalid/', groupId: 'g-source', discarded: true },
    { id: 'imported-tab-2', url: 'https://new.invalid/', discarded: true },
    { id: 'imported-tab-3', url: 'https://new.invalid/', discarded: true },
    { id: 'imported-tab-4', url: 'https://elsewhere.invalid/' },
    { id: 'imported-tab-5', url: 'https://notes.invalid/', groupId: 'g-notes' },
  ], groups: [
    { id: 'g-source', name: 'Docs', collapsed: false, createdAt: 2, tabIds: ['imported-tab-1'] },
    { id: 'g-notes', name: 'Notes', collapsed: true, createdAt: 2, tabIds: ['imported-tab-5'] },
  ] }
  const known = new Set(['https://kept.invalid/', 'https://docs.invalid/', 'https://elsewhere.invalid/'])
  const { window: merged, added } = appendMissingImportedTabs(window, incoming, known, 1000)
  assert.equal(added, 3)
  assert.deepEqual(merged.tabs.slice(0, 2), window.tabs, 'existing tabs are untouched and stay first')
  assert.deepEqual(merged.tabs.slice(2).map(tab => tab.url), ['https://new-doc.invalid/', 'https://new.invalid/', 'https://notes.invalid/'])
  assert.equal(new Set(merged.tabs.map(tab => tab.id)).size, merged.tabs.length)
  assert.equal(merged.activeTabId, 'tab-0')
  const docs = merged.groups.find(group => group.id === 'g-user')!
  assert.deepEqual(docs.tabIds, ['tab-1', merged.tabs[2].id], 'a folder of the same name is joined, not duplicated')
  assert.equal(merged.tabs[2].groupId, 'g-user')
  assert.deepEqual(merged.groups.find(group => group.id === 'g-notes')?.tabIds, [merged.tabs[4].id])
  assert.deepEqual(window.groups[0].tabIds, ['tab-1'], 'the input is not mutated')
  assert.equal(appendMissingImportedTabs(window, incoming, new Set(incoming.tabs.map(tab => tab.url)), 1000).window, window)
  assert.deepEqual(savedSpaceWindows([window, { ...window, id: 'space:s10:import' }, { ...window, id: 'space:s1:abc' }], 's1').map(w => w.id),
    ['space:s1:import', 'space:s1:abc'])
})

test('an unreadable bookmark file means a plain first import', () => {
  const entries = [{ title: 'Research', children: [{ title: 'Example', url: 'https://example.invalid' }] }]
  for (const text of ['', '{', '{"roots":{}}', '{"roots":{"other":{"id":"x","children":[]}}}']) {
    assert.equal(existingOtherBookmarks(text), undefined)
  }
  assert.deepEqual(planBookmarkMerge(entries, undefined), { batches: [{ nodes: entries }], alreadyPresent: 0 })
  const empty = existingOtherBookmarks('{"roots":{"other":{"id":"2","name":"Other bookmarks","children":[]}}}')
  assert.deepEqual(planBookmarkMerge(entries, empty), { batches: [{ nodes: entries }], alreadyPresent: 0 })
})

test('a deleted profile’s data is removed at the next launch, and only its own', async t => {
  const userData = temporary(t)
  const partitions = join(userData, 'Partitions')
  const make = (name: string) => { mkdirSync(join(partitions, name), { recursive: true }); writeFileSync(join(partitions, name, 'Cookies'), 'x'); return join(partitions, name) }
  const deleted = make('profile-import-1'), recreated = make('profile-michael'), shared = make('profile-shared')
  const host = make('browser-shell-host-import-1'), outside = join(userData, 'elsewhere')
  mkdirSync(outside); symlinkSync(outside, join(partitions, 'profile-link'))
  assert.equal(queueProfileStorageRemoval(userData, { id: 'import-1', storagePath: deleted }), true)
  assert.equal(queueProfileStorageRemoval(userData, { id: 'import-1', storagePath: deleted }), true, 'queued once')
  queueProfileStorageRemoval(userData, { id: 'michael', storagePath: recreated })
  queueProfileStorageRemoval(userData, { id: 'old', storagePath: shared })
  queueProfileStorageRemoval(userData, { id: 'host', storagePath: host })
  queueProfileStorageRemoval(userData, { id: 'escape', storagePath: join(partitions, '..', 'elsewhere') })
  queueProfileStorageRemoval(userData, { id: 'link', storagePath: join(partitions, 'profile-link') })
  queueProfileStorageRemoval(userData, { id: 'root', storagePath: partitions })
  assert.equal(queueProfileStorageRemoval(userData, { id: 'none' }), false)
  assert.equal(queueProfileStorageRemoval(userData, { id: 'relative', storagePath: 'Partitions/profile-x' }), false)
  const live = [{ id: 'default' }, { id: 'michael', storagePath: recreated }, { id: 'renamed', storagePath: shared }]
  assert.deepEqual(await removeQueuedProfileStorage(userData, []), [], 'an empty registry removes nothing')
  assert.equal(existsSync(deleted), true)
  assert.deepEqual(await removeQueuedProfileStorage(userData, live), [deleted])
  assert.equal(existsSync(deleted), false)
  for (const kept of [recreated, shared, host, outside, partitions]) assert.equal(existsSync(kept), true, kept)
  assert.deepEqual(await removeQueuedProfileStorage(userData, live), [], 'rejected entries are dropped, not retried')
  const again = make('profile-import-2')
  queueProfileStorageRemoval(userData, { id: 'import-2', storagePath: again })
  assert.deepEqual(await removeQueuedProfileStorage(userData, live, async () => { throw new Error('busy') }), [])
  assert.deepEqual(await removeQueuedProfileStorage(userData, live), [again], 'a failed removal is retried next launch')

  // A Profile deleted while a large directory is being removed is not lost.
  const slow = make('profile-import-3'), during = make('profile-import-4')
  queueProfileStorageRemoval(userData, { id: 'import-3', storagePath: slow })
  await removeQueuedProfileStorage(userData, live, async path => {
    queueProfileStorageRemoval(userData, { id: 'import-4', storagePath: during })
    rmSync(path, { recursive: true, force: true })
  })
  assert.equal(existsSync(during), true)
  assert.deepEqual(await removeQueuedProfileStorage(userData, live), [during], 'still queued for the next launch')
})

test('a receipt naming several Profiles is cleared once the last of them is deleted', () => {
  const live = ['default', 'work']
  let gone: (id: string) => boolean = () => assert.fail('not asked')
  const output = ts.transpileModule(readFileSync(new URL('../../src/main/features/settings/import-data/profile-import-cleanup.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const dependencies: Record<string, unknown> = {
    electron: { app: { getPath: () => '/synthetic' } },
    '@main/features/profiles/import/browser-import-receipts-runtime': { getBrowserImportReceiptStore: () => ({
      forgetDestinations(deleted: (id: string) => boolean) { gone = deleted; return 0 },
    }) },
    '@main/features/profiles/profile-storage-removal': { queueProfileStorageRemoval() {} },
    '@main/features/profiles/registry/profile-registry': { getProfileRegistry: () => ({ listProfiles: () => live.map(id => ({ id })) }) },
    './history-runtime': { getHistoryImportService: () => ({ forgetDestination() {} }), settingsHistoryImportCursors: () => ({ forgetDestination() {} }) },
    './space-import-recovery': { forgetSpaceImportDestination() {} },
  }
  const module = { exports: {} as typeof import('../../src/main/features/settings/import-data/profile-import-cleanup') }
  runInNewContext(output, { module, exports: module.exports, console, require: (id: string) => dependencies[id] })
  // The receipt names import-a and import-b. import-a was deleted earlier.
  module.exports.forgetDeletedProfileImports({ id: 'import-b' })
  assert.equal(['import-a', 'import-b'].every(gone), true, 'both destinations are gone, so the receipt is')
  assert.equal(gone('work'), false, 'a receipt that still names a live Profile is kept')
  live.length = 0
  module.exports.forgetDeletedProfileImports({ id: 'import-b' })
  assert.equal(gone('import-a'), false, 'an empty registry is a load failure, not proof of deletion')
  assert.equal(gone('import-b'), true)
})

test('tabs added to an open Space are only the ones its window does not already show', async () => {
  const { addMissingTabsToLiveWindow } = await import('../../src/main/features/settings/import-data/space-live-tabs')
  const created: Array<{ url: string; title?: string; pinned?: boolean }> = []
  const added = addMissingTabsToLiveWindow(['https://open.invalid/', undefined, ''], [
    { id: 'a', url: 'https://open.invalid/' },
    { id: 'b', url: 'https://new.invalid/', title: 'New', pinned: true },
    { id: 'c', url: 'https://new.invalid/' },
    { id: 'd', url: 'https://refused.invalid/' },
    { id: 'e', url: 'https://other.invalid/' },
  ], tab => { created.push(tab); return tab.url !== 'https://refused.invalid/' })
  assert.deepEqual(created, [
    { url: 'https://new.invalid/', title: 'New', pinned: true },
    { url: 'https://refused.invalid/' },
    { url: 'https://other.invalid/' },
  ], 'a URL that is open, or listed twice in the source, is opened once at most')
  assert.equal(added, 2, 'a tab the window refused is not counted')
})
