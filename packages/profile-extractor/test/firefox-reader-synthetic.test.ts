import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  decodeFirefoxMozLz4, discoverFirefoxProfiles, firefoxBookmarksForDestination,
  firefoxPasswordCapability, parseFirefoxBookmarkRows, parseFirefoxContainers,
  parseFirefoxCookieRows, parseFirefoxHistoryRows, parseFirefoxOriginAttributes,
  parseFirefoxProfilesIni, parseFirefoxSession, readFirefoxBookmarks, readFirefoxCookies,
  readFirefoxHistory, readFirefoxProfile, readFirefoxSession, readFirefoxSqliteSnapshot,
} from '../src/firefox-reader.js'

function fixture(t: test.TestContext): string {
  const path = mkdtempSync(join(tmpdir(), 'radius-firefox-synthetic-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}
function mozlz4(value: unknown): Buffer {
  const bytes = Buffer.from(JSON.stringify(value))
  const header = Buffer.alloc(12)
  header.write('mozLz40\0')
  header.writeUInt32LE(bytes.length, 8)
  const extension: number[] = []
  if (bytes.length >= 15) {
    let remaining = bytes.length - 15
    while (remaining >= 255) { extension.push(255); remaining -= 255 }
    extension.push(remaining)
  }
  return Buffer.concat([header, Buffer.from([Math.min(bytes.length, 15) << 4, ...extension]), bytes])
}
const session = (title = 'fixture') => ({ windows: [{ selected: 1, tabs: [{ entries: [{ url: 'https://fixture.invalid', title }] }] }] })

test('INI handles BOM/comments/spaces/absolute/relative/install default while preserving source order and duplicates', () => {
  const out = parseFirefoxProfilesIni(`\uFEFF; comment
[Profile0]
Name = Work
IsRelative = 1
Path = Profiles/a
Default = 1
[Profile1]
Name=Work
IsRelative=0
Path=/synthetic/external
[Profile2]
Name=Work
Path=Profiles/a
[InstallABC]
Default=/synthetic/external`, '/synthetic/root')
  assert.equal(out.status, 'ok')
  assert.deepEqual(out.data.map(p => [p.name, p.path, p.isDefault]), [
    ['Work', '/synthetic/root/Profiles/a', false], ['Work', '/synthetic/external', true], ['Work', '/synthetic/root/Profiles/a', false],
  ])
  assert.equal(new Set(out.data.map(p => p.id)).size, 3)
})

test('INI resolves Windows roots without interpreting a Windows absolute profile as relative', () => {
  const out = parseFirefoxProfilesIni('[Profile0]\nPath=Profiles/a\n[Profile1]\nIsRelative=0\nPath=D:\\Fixtures\\Work', 'C:\\Firefox')
  assert.deepEqual(out.data.map(p => p.path), ['C:\\Firefox\\Profiles\\a', 'D:\\Fixtures\\Work'])
})

test('INI rejects traversal, malformed headings, invalid absolute declarations and ambiguous duplicate keys', () => {
  const out = parseFirefoxProfilesIni('[Profile0]\nPath=../escape\n[Profile1]\nIsRelative=0\nPath=relative\n[Profile2]\nPath=a\nPath=b\n[broken\nPath=x\n[Profile3]\nPath=/absolute', '/fixture')
  assert.equal(out.data.length, 0)
  assert.equal(out.skippedCount, 4)
  assert.equal(out.status, 'partial')
  assert.ok(out.warnings.some(w => w.code === 'firefox_ini_malformed'))
  assert.ok(out.warnings.some(w => w.code === 'firefox_ini_duplicate_key'))
})

test('discovery reads only supplied fixture root and reports missing or malformed source', t => {
  const root = fixture(t)
  assert.equal(discoverFirefoxProfiles(root).status, 'unavailable')
  writeFileSync(join(root, 'profiles.ini'), '[Profile0]\nPath=Profiles/test')
  assert.equal(discoverFirefoxProfiles(root).data[0]?.path, join(root, 'Profiles/test'))
  writeFileSync(join(root, 'profiles.ini'), 'broken')
  assert.equal(discoverFirefoxProfiles(root).status, 'partial')
})

test('mozlz4 decodes literal lengths and overlapping matches', () => {
  assert.deepEqual(JSON.parse(decodeFirefoxMozLz4(mozlz4(session('x'.repeat(800)))).toString()), session('x'.repeat(800)))
  const header = Buffer.alloc(12)
  header.write('mozLz40\0')
  header.writeUInt32LE(10, 8)
  // One literal a; four-byte overlapping match; five final literals.
  assert.equal(decodeFirefoxMozLz4(Buffer.concat([header, Buffer.from([0x10, 97, 1, 0, 0x50, 98, 99, 100, 101, 102])])).toString(), 'aaaaabcdef')
})

test('mozlz4 rejects malformed headers, truncated extensions, zero/backward offsets, size mismatches and bombs', () => {
  const valid = mozlz4(session())
  const size = (n: number, block: number[]) => { const h = Buffer.from(valid.subarray(0, 12)); h.writeUInt32LE(n, 8); return Buffer.concat([h, Buffer.from(block)]) }
  for (const value of [Buffer.alloc(0), Buffer.alloc(20), valid.subarray(0, -1), size(0, [0]), size(0xffffffff, [0]),
    size(5, [0x10, 97, 0, 0]), size(5, [0x10, 97, 2, 0]), size(20, [0xf0, 255]), size(1, [0x20, 1, 2]), size(10, [0])]) {
    assert.throws(() => decodeFirefoxMozLz4(value), /Malformed/)
  }
  assert.throws(() => decodeFirefoxMozLz4(valid, 10), /Malformed/)
  assert.throws(() => decodeFirefoxMozLz4(valid, Number.POSITIVE_INFINITY), /Malformed/)
})

test('mozlz4 truncation at every byte never returns partial output', () => {
  const valid = mozlz4(session())
  for (let n = 0; n < valid.length; n++) assert.throws(() => decodeFirefoxMozLz4(valid.subarray(0, n)))
})

test('session preserves identical URLs, windows, selected indices, pins, navigation and group identities', () => {
  const input = { selectedWindow: 2, windows: [0, 1].map(w => ({ selected: 2, groups: [{ id: 'g', name: 'same', color: 'blue', collapsed: true }], tabs: [
    { entries: [{ url: 'https://same.invalid/old' }, { url: 'https://same.invalid', title: 'Back' }], index: 1, pinned: true, groupId: 'g' },
    { entries: [{ url: 'https://same.invalid', title: String(w) }], groupId: 'g' },
  ] })) }
  const out = parseFirefoxSession(input, 'fixture')
  assert.equal(out.status, 'ok')
  assert.equal(out.data.tabs.length, 4)
  assert.equal(new Set(out.data.tabs.map(tab => tab.sourceId)).size, 4)
  assert.notEqual(out.data.groups[0]?.id, out.data.groups[1]?.id)
  assert.deepEqual(out.data.groups.map(g => g.tabIndexes), [[0, 1], [2, 3]])
  assert.deepEqual(out.data.tabs.map(tab => tab.active), [false, true, false, true])
  assert.equal(out.data.activeTabIndex, 3)
  assert.equal(out.data.tabs[0]?.navigationHistory?.activeIndex, 0)
  assert.equal(out.data.tabs[0]?.navigationHistory?.entries.length, 2)
  assert.equal(out.data.tabs[0]?.pinned, true)
  assert.equal(out.data.tabs[1]?.pinned, false)
})

test('scoped, private and hidden tabs retained with explicit warnings; unknown attrs never become default', () => {
  const containers = parseFirefoxContainers({ identities: [{ userContextId: 2, name: 'Work', icon: 'briefcase', color: 'red', public: true }] }).data
  const out = parseFirefoxSession({ windows: [{ tabs: [
    { userContextId: 2, entries: [{ url: 'https://same.invalid' }] },
    { isPrivate: true, entries: [{ url: 'https://same.invalid' }] },
    { hidden: true, originAttributes: '^partitionKey=%28https%2Cexample.invalid%29', entries: [{ url: 'https://same.invalid' }] },
    { originAttributes: { futureIsolationFlag: 0 }, entries: [{ url: 'https://same.invalid' }] },
  ] }, { isPrivate: true, tabs: [{ entries: [{ url: 'https://private.invalid' }] }] }] }, 'fixture', containers)
  assert.equal(out.data.tabs.length, 5)
  assert.ok(out.data.tabs.every(tab => tab.requiresIsolatedDestination))
  assert.equal(out.data.tabs[0]?.scope.userContextId, 2)
  assert.equal(out.data.tabs[4]?.scope.privateBrowsingId, 1)
  assert.equal(out.status, 'partial')
  assert.ok(out.warnings.some(w => w.code === 'firefox_hidden_tab'))
  assert.equal(out.data.containers[0]?.name, 'Work')
})

test('malformed scopes and private flags fail closed, without prototype pollution', () => {
  for (const raw of ['^broken', '^userContextId=-1', '^partitionKey=%QQ', '^userContextId=0&userContextId=0', 42, null, '^__proto__=x']) {
    assert.equal(parseFirefoxOriginAttributes(raw).requiresIsolatedDestination, true)
  }
  assert.equal(parseFirefoxOriginAttributes('^userContextId=0&privateBrowsingId=0').requiresIsolatedDestination, false)
  assert.equal(parseFirefoxOriginAttributes('^userContextId=4', { userContextId: 0 }).requiresIsolatedDestination, true)
  assert.equal(parseFirefoxSession({ windows: [{ isPrivate: 'false', tabs: [{ entries: [{ url: 'about:blank' }] }] }] }).data.tabs[0]?.requiresIsolatedDestination, true)
})

test('ambiguous duplicate group identities are not merged and malformed pin/hidden values are warned', () => {
  const out = parseFirefoxSession({ windows: [{ groups: [{ id: 'g', name: 'one' }, { id: 'g', name: 'two' }], tabs: [
    { groupId: 'g', pinned: 'true', hidden: 1, entries: [{ url: 'https://same.invalid' }] },
  ] }] })
  assert.equal(out.data.groups.length, 0)
  assert.equal(out.data.tabs[0]?.groupId, undefined)
  assert.ok(out.warnings.some(w => w.code === 'firefox_group_invalid'))
  assert.ok(out.warnings.some(w => w.code === 'firefox_tab_presentation_invalid'))
})

test('session malformed records preserve source positions and never change selected identity', () => {
  const out = parseFirefoxSession({ selectedWindow: 1, version: ['unknown', 8], windows: [null, { selected: 2, tabs: [
    null, { entries: [{ nope: true }] }, { index: 0, entries: [{ url: 'https://fixture.invalid' }, null], groupId: 'missing' },
  ] }] })
  assert.equal(out.data.tabs.length, 1)
  assert.match(out.data.tabs[0]!.sourceId, /window:1:tab:2$/)
  assert.equal(out.data.tabs[0]?.active, false)
  assert.equal(out.data.activeTabIndex, null)
  assert.equal(out.data.groups.length, 0)
  assert.equal(out.skippedCount, 3)
  for (const code of ['firefox_session_version_unknown', 'firefox_navigation_index_invalid', 'firefox_navigation_entry_invalid', 'firefox_group_missing']) assert.ok(out.warnings.some(w => w.code === code), code)
  assert.throws(() => parseFirefoxSession({}), /windows/)
})

test('containers retain localization/metadata and reject malformed/duplicate identities', () => {
  const out = parseFirefoxContainers({ identities: [{ userContextId: 1, l10nID: 'personal' }, { userContextId: 1 }, null, { userContextId: -1 }] })
  assert.equal(out.data[0]?.metadata.l10nID, 'personal')
  assert.equal(out.skippedCount, 3)
  assert.equal(parseFirefoxContainers({}).status, 'unavailable')
})

test('session selects newest usable backup and reports corrupt candidates; includes recovery.baklz4 and upgrade files', t => {
  const root = fixture(t)
  mkdirSync(join(root, 'sessionstore-backups'))
  const recovery = join(root, 'sessionstore-backups/recovery.jsonlz4')
  const backup = join(root, 'sessionstore-backups/recovery.baklz4')
  const upgrade = join(root, 'sessionstore-backups/upgrade.jsonlz4-build123')
  writeFileSync(recovery, 'malformed')
  writeFileSync(backup, mozlz4(session('backup')))
  writeFileSync(upgrade, mozlz4(session('upgrade')))
  utimesSync(recovery, 300, 300); utimesSync(backup, 200, 200); utimesSync(upgrade, 100, 100)
  writeFileSync(join(root, 'containers.json'), '{invalid')
  const out = readFirefoxSession(root)
  assert.equal(out.data.tabs[0]?.title, 'backup')
  assert.equal(out.data.sourceFile, backup)
  assert.ok(out.warnings.some(w => w.code === 'firefox_session_candidate_invalid'))
  assert.ok(out.warnings.some(w => w.code === 'firefox_containers_unreadable'))
  rmSync(backup)
  assert.equal(readFirefoxSession(root).data.tabs[0]?.title, 'upgrade')
})

const bookmarks = [
  { id: 1, type: 2, parent: 0, position: 0, title: '', guid: 'root________' },
  { id: 2, type: 2, parent: 1, position: 0, title: 'Toolbar', guid: 'toolbar_____' },
  { id: 3, type: 1, parent: 2, position: 1, title: 'Duplicate', url: 'https://same.invalid', guid: 'one', dateAdded: 1_700_000_000_000_000 },
  { id: 4, type: 1, parent: 2, position: 0, title: 'Duplicate', url: 'https://same.invalid', guid: 'two' },
]
test('bookmarks preserve nested source ordering/identities, duplicate URLs, root role and dates', () => {
  const out = parseFirefoxBookmarkRows(bookmarks)
  assert.equal(out.status, 'ok')
  assert.deepEqual(out.data[0]?.children?.map(node => node.guid), ['two', 'one'])
  assert.equal(out.data[0]?.role, 'toolbar')
  assert.equal(out.data[0]?.children?.[1]?.dateAdded, '2023-11-14T22:13:20.000Z')
  assert.equal(firefoxBookmarksForDestination(out.data).data[0]?.type, 'folder')
})

test('bookmark separators/smart queries/tags remain reader metadata but converter reports unsupported items', () => {
  const out = parseFirefoxBookmarkRows([...bookmarks,
    { id: 5, type: 3, parent: 2, position: 2, title: '', guid: 'sep' },
    { id: 6, type: 1, parent: 2, position: 3, title: 'query', url: 'place:sort=8', guid: 'query' },
    { id: 7, type: 2, parent: 1, position: 1, title: 'Tags', guid: 'tags________' },
  ])
  assert.equal(out.data[0]?.children?.length, 4)
  const converted = firefoxBookmarksForDestination(out.data)
  assert.equal(converted.skippedCount, 3)
  assert.equal(converted.data.length, 1)
  assert.equal(converted.data[0]?.type === 'folder' && converted.data[0].children.length, 2)
})

test('bookmark destination converter retains source root roles and metadata at every depth', () => {
  const source = parseFirefoxBookmarkRows(bookmarks).data
  const converted = firefoxBookmarksForDestination(source)
  const toolbar = converted.data[0]!
  assert.equal(toolbar.type, 'folder')
  assert.equal(toolbar.role, 'toolbar')
  assert.deepEqual(toolbar.metadata, source[0]?.metadata)
  assert.notEqual(toolbar.metadata, source[0]?.metadata)
  if (toolbar.type !== 'folder') throw new Error('expected source toolbar')
  assert.deepEqual(toolbar.children.map(node => node.metadata?.sourceGuid), ['two', 'one'])
  assert.deepEqual(toolbar.children.map(node => node.id), source[0]?.children?.map(node => node.sourceId))
  assert.ok(toolbar.children.every(node => node.type === 'bookmark' && node.url === 'https://same.invalid'))
})

test('bookmark missing root, orphan/cycle and malformed records are never empty success', () => {
  assert.throws(() => parseFirefoxBookmarkRows([]), /root/)
  const out = parseFirefoxBookmarkRows([...bookmarks, { id: 8, parent: 9, type: 2 }, { id: 9, parent: 8, type: 2 }, { id: 10, parent: 1, type: 99 }])
  assert.equal(out.status, 'partial')
  assert.equal(out.skippedCount, 3)
  assert.ok(out.warnings.some(w => w.code === 'firefox_bookmarks_unreachable'))
})

test('history preserves source place identity, every visit and microsecond timestamps', () => {
  const out = parseFirefoxHistoryRows([
    { id: 1, url: 'https://same.invalid', visit_count: 2, last_visit_date: 2000000 },
    { id: 2, url: 'https://same.invalid', visit_count: 1 },
  ], [
    { id: 1, place_id: 1, visit_date: 1000000, visit_type: 1, from_visit: 0 },
    { id: 2, place_id: 1, visit_date: 2000000, visit_type: 2, from_visit: 1 },
    { id: 3, place_id: 2, visit_date: 3000000, visit_type: 3, from_visit: 2 },
  ])
  assert.equal(out.status, 'ok')
  assert.equal(out.data.length, 2)
  assert.equal(out.data[0]?.visits?.length, 2)
  assert.equal(out.data[0]?.lastVisitTime, 2000)
  assert.equal(out.data[0]?.visits?.[1]?.fromVisitId, 'firefox-history:visit:1')
  assert.equal(out.data[1]?.visits?.[0]?.visitTime, 3000)
})

test('history malformed and orphan visits have explicit partial counts', () => {
  const out = parseFirefoxHistoryRows([{ id: 1, url: 'https://fixture.invalid' }, { id: 2 }], [{ id: 1, place_id: 1, visit_date: 'oops' }, { id: 2, place_id: 999, visit_date: 12 }])
  assert.equal(out.skippedCount, 3)
  assert.equal(out.status, 'partial')
})

const cookie = { id: 1, host: '.fixture.invalid', path: '/', name: 'sid', value: 'SYNTHETIC-NOT-A-REAL-SECRET', expiry: 2000000000, isSecure: 1, isHttpOnly: 1, sameSite: 0, rawSameSite: 0, originAttributes: '', creationTime: 1000000, lastAccessed: 2000000 }
test('cookies preserve account/partition identity without URL/name deduplication and normalize Firefox SameSite', () => {
  const out = parseFirefoxCookieRows([
    cookie, { ...cookie, id: 2, sameSite: 1, rawSameSite: 1, originAttributes: '^userContextId=2' },
    { ...cookie, id: 3, sameSite: 2, rawSameSite: 2, originAttributes: '^privateBrowsingId=1' },
    { ...cookie, id: 4, originAttributes: '^partitionKey=%28https%2Ctop.invalid%29' },
  ], 'fixture', 0)
  assert.equal(out.data.length, 4)
  assert.deepEqual(out.data.map(c => c.requiresIsolatedDestination), [false, true, true, true])
  assert.deepEqual(out.data.map(c => c.sameSite), ['no_restriction', 'lax', 'strict', 'no_restriction'])
  assert.equal(out.data[3]?.scope.partitionKey, '(https,top.invalid)')
  assert.equal(out.data[0]?.expiresAt, 2000000000000)
  assert.equal(out.data[0]?.createdAt, 1000)
  assert.equal(out.data[0]?.lastAccessedAt, 2000)
  assert.equal(new Set(out.data.map(c => c.sourceId)).size, 4)
})

test('cookies fail closed on absent attrs, preserve session lifetime, expire and reject malformed records', () => {
  const out = parseFirefoxCookieRows([
    { ...cookie, id: 2, expiry: 0, originAttributes: undefined },
    { ...cookie, id: 3, expiry: 10 }, { ...cookie, id: 4, value: 42 },
    { ...cookie, id: 5, rawSameSite: 1 }, { ...cookie, id: 6, isSecure: 'false' },
  ], 'fixture', 11000)
  assert.equal(out.data.length, 2)
  assert.equal(out.skippedCount, 3)
  assert.equal(out.data[0]?.requiresIsolatedDestination, true)
  assert.equal(out.data[0]?.persistent, false)
  assert.equal(out.data[0]?.expiresAt, undefined)
  assert.equal(out.data[1]?.sameSite, 'unspecified')
})

function createPlaces(root: string) {
  execFileSync('sqlite3', [join(root, 'places.sqlite'), `
    CREATE TABLE moz_places(id INTEGER PRIMARY KEY,url TEXT,title TEXT,visit_count INTEGER,last_visit_date INTEGER);
    CREATE TABLE moz_bookmarks(id INTEGER PRIMARY KEY,type INTEGER,parent INTEGER,position INTEGER,title TEXT,dateAdded INTEGER,guid TEXT,fk INTEGER);
    CREATE TABLE moz_historyvisits(id INTEGER PRIMARY KEY,place_id INTEGER,visit_date INTEGER,visit_type INTEGER,from_visit INTEGER);
    INSERT INTO moz_places VALUES(1,'https://same.invalid','Synthetic',2,2000000);
    INSERT INTO moz_bookmarks VALUES(1,2,0,0,'',0,'root________',NULL),(2,2,1,0,'Toolbar',0,'toolbar_____',NULL),(3,1,2,0,'Synthetic',1000000,'link',1),(4,1,2,1,'Synthetic',2000000,'duplicate',1);
    INSERT INTO moz_historyvisits VALUES(1,1,1000000,1,0),(2,1,2000000,2,1);`])
}
test('actual synthetic SQLite bookmarks/history reads preserve duplicates and leave source unchanged', t => {
  const root = fixture(t)
  createPlaces(root)
  const before = readFileSync(join(root, 'places.sqlite'))
  assert.equal(readFirefoxBookmarks(root).data[0]?.children?.length, 2)
  assert.equal(readFirefoxHistory(root).data[0]?.visits?.length, 2)
  assert.deepEqual(readFileSync(join(root, 'places.sqlite')), before)
})

test('actual synthetic SQLite cookies read with scope isolation; malformed/empty schemas are explicit failures', t => {
  const root = fixture(t)
  execFileSync('sqlite3', [join(root, 'cookies.sqlite'), `CREATE TABLE moz_cookies(id INTEGER,host TEXT,path TEXT,name TEXT,value TEXT,expiry INTEGER,isSecure INTEGER,isHttpOnly INTEGER,originAttributes TEXT,sameSite INTEGER);
    INSERT INTO moz_cookies VALUES(1,'fixture.invalid','/','sid','synthetic',2000000000,1,1,'^userContextId=1',1);`])
  const cookies = readFirefoxCookies(root, { now: 0 })
  assert.equal(cookies.data.length, 1)
  assert.equal(cookies.data[0]?.requiresIsolatedDestination, true)
  writeFileSync(join(root, 'places.sqlite'), 'not sqlite')
  assert.equal(readFirefoxBookmarks(root).status, 'unavailable')
  assert.equal(readFirefoxHistory(root).status, 'unavailable')
  rmSync(join(root, 'places.sqlite'))
  execFileSync('sqlite3', [join(root, 'places.sqlite'), 'CREATE TABLE moz_places(url TEXT); CREATE TABLE moz_historyvisits(id INTEGER);'])
  assert.equal(readFirefoxHistory(root).status, 'unavailable')
})

test('SQLite snapshot includes uncheckpointed WAL without opening or changing source SHM', async t => {
  const root = fixture(t)
  const db = join(root, 'wal.sqlite')
  const process = spawn('sqlite3', [db], { stdio: ['pipe', 'pipe', 'pipe'] })
  t.after(() => { if (!process.killed) process.kill() })
  const ready = new Promise<void>((resolve, reject) => {
    process.stdout.on('data', chunk => { if (String(chunk).includes('ready')) resolve() })
    process.on('error', reject)
  })
  process.stdin.write("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE fixture(value TEXT); INSERT INTO fixture VALUES('synthetic'); SELECT 'ready';\n")
  await ready
  const before = statSync(`${db}-shm`).mtimeMs
  const rows = readFirefoxSqliteSnapshot(db, query => query('SELECT * FROM fixture'))
  assert.deepEqual(rows, [{ value: 'synthetic' }])
  assert.equal(statSync(`${db}-shm`).mtimeMs, before)
  process.stdin.end()
  await once(process, 'exit')
})

test('explicit opt-in gates every read; NSS unavailable never blocks non-secret stores', t => {
  const root = fixture(t)
  let calls = 0
  const empty = readFirefoxProfile(root, { stores: {}, sqliteReader: () => { calls++; throw new Error('must not read') } })
  assert.equal(calls, 0)
  assert.ok(Object.values(empty).every(surface => surface.status === 'not-requested'))
  createPlaces(root)
  const read = readFirefoxProfile(root, { stores: { history: true, passwords: true } })
  assert.equal(read.history.status, 'ok')
  assert.equal(read.passwords.status, 'unavailable')
  assert.equal(read.cookies.status, 'not-requested')
  assert.equal(firefoxPasswordCapability().warnings[0]?.code, 'firefox_nss_native_unavailable')
})
