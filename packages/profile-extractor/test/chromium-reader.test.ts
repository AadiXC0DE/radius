import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCipheriv, createDecipheriv } from 'node:crypto'
import {
  chromiumChromeChannelRoots, discoverChromiumDataFiles, discoverChromiumSessionFiles,
  parseChromiumBookmarks, parseChromiumSession, readChromiumBookmarks, readChromiumSession,
} from '../src/chromium-reader.ts'
import { bookmarkFile, double, i32, marker, navigation, pickle, record, session, string, tab, token } from './chromium-reader-fixtures.ts'

function temporary(run: (path: string) => void): void {
  const path = mkdtempSync(join(tmpdir(), 'chromium-reader-synthetic-'))
  try { run(path) } finally { rmSync(path, { recursive: true, force: true }) }
}

test('session preserves duplicate source identities, source window/order, current navigation, pins and groups', () => {
  const data = session([
    ...tab(20, 90, 3), ...tab(10, 90, 1), ...tab(30, 2, 0),
    navigation(20, 1, 'https://current.example/', 'Current'), navigation(20, 2, 'https://future.example/'),
    record(7, i32(20, 1)), record(8, i32(90, 3)), record(20, i32(90)),
    record(12, Buffer.concat([i32(20), Buffer.from([1])])),
    record(25, Buffer.concat([i32(20, 0), token(), Buffer.from([1])])),
    record(27, pickle(token(), string('Source group', true), i32(4, 1))), marker(),
  ])
  const result = parseChromiumSession(data, { sourceIdentity: 'account-A' })
  assert.equal(result.status, 'complete')
  const snapshot = result.value!
  assert.deepEqual(snapshot.windows.map(w => w.sourceId), [90, 2])
  assert.deepEqual(snapshot.tabs.map(t => t.sourceId), ['account-A:tab:10', 'account-A:tab:20', 'account-A:tab:30'])
  assert.equal(snapshot.tabs[0].url, snapshot.tabs[2].url)
  assert.equal(snapshot.tabs[1].url, 'https://current.example/')
  assert.equal(snapshot.tabs[1].pinned, true)
  assert.equal(snapshot.tabs[1].active, true)
  assert.equal(snapshot.activeTabIndex, 1)
  assert.deepEqual(snapshot.tabs[1].navigationHistory, { activeIndex: 1, entries: [
    { url: 'https://duplicate.example/', title: 'Tab 20' }, { url: 'https://current.example/', title: 'Current' }, { url: 'https://future.example/', title: '' },
  ] })
  assert.equal(snapshot.groups[0].name, 'Source group')
  assert.equal(snapshot.groups[0].color, 'green')
  assert.equal(snapshot.groups[0].collapsed, true)
  assert.deepEqual(snapshot.groups[0].tabIndexes, [1])
  assert.notEqual(parseChromiumSession(data, { sourceIdentity: 'account-B' }).value!.tabs[0].sourceId, snapshot.tabs[0].sourceId)
})

test('navigation pruning renumbers front/interior entries and selected index, and honors back pruning', () => {
  const initial = [...tab(1), ...[1, 2, 3, 4].map(i => navigation(1, i, `https://history.example/${i}`)), record(7, i32(1, 3))]
  const parsed = parseChromiumSession(session([...initial, record(11, i32(1, 1)), record(24, i32(1, 1, 1)), record(5, i32(1, 2)), marker()]))
  assert.equal(parsed.status, 'complete')
  assert.equal(parsed.value!.tabs[0].url, 'https://history.example/3')
  assert.deepEqual(parsed.value!.tabs[0].metadata?.navigationIndexes, [0, 1])
  assert.deepEqual(parsed.value!.tabs[0].navigationHistory?.entries.map(n => n.url), ['https://history.example/1', 'https://history.example/3'])
  assert.equal(parsed.value!.tabs[0].navigationHistory?.activeIndex, 1)
})

test('selected internal page is never replaced with an older web URL', () => {
  const parsed = parseChromiumSession(session([...tab(1), navigation(1, 1, 'chrome://settings/'), record(7, i32(1, 1)), marker()]))
  assert.equal(parsed.status, 'complete')
  assert.equal(parsed.value!.tabs[0].url, 'chrome://settings/')
})

test('closed windows remove owned tabs; complete empty state is distinct from missing/corrupt state', () => {
  const result = parseChromiumSession(session([...tab(1), record(17, i32(10)), marker()]))
  assert.equal(result.status, 'complete')
  assert.deepEqual(result.value!.tabs, [])
  assert.equal(parseChromiumSession(session([], 1)).status, 'error')
})

test('malformed records and truncated tails are explicit partial results, even after completion marker', () => {
  const good = session([...tab(1), marker(), record(7, Buffer.from([1]))])
  const parsed = parseChromiumSession(Buffer.concat([good, Buffer.from([4])]))
  assert.equal(parsed.status, 'partial')
  assert.equal(parsed.value!.tabs.length, 1)
  assert.ok(parsed.warnings.some(w => w.code === 'chromium-session-command-corrupt'))
  assert.ok(parsed.warnings.some(w => w.code === 'chromium-session-truncated'))
  const incomplete = parseChromiumSession(session(tab(2)))
  assert.equal(incomplete.status, 'partial')
  assert.ok(incomplete.warnings.some(w => w.code === 'chromium-session-incomplete'))
})

test('unsupported versions, commands and missing window/navigation metadata never silently succeed', () => {
  assert.equal(parseChromiumSession(session([marker()], 2)).status, 'unsupported')
  assert.equal(parseChromiumSession(Buffer.from('no')).status, 'error')
  const unknown = parseChromiumSession(session([...tab(1), record(254), marker()]))
  assert.equal(unknown.status, 'partial')
  assert.ok(unknown.warnings.some(w => w.code === 'chromium-session-command-unsupported'))
  assert.equal(parseChromiumSession(session([navigation(1, 0, 'https://orphan.example/'), marker()])).status, 'error')
  assert.equal(parseChromiumSession(session([record(0, i32(10, 1)), marker()])).status, 'error')
})

test('extended navigation data is retained as URL/title history with an explicit fidelity warning', () => {
  const extended = record(6, pickle(i32(1, 0), string('https://extended.example/'), string('Page', true), string('serialized page state'), i32(0)))
  const parsed = parseChromiumSession(session([...tab(1), extended, marker()]))
  assert.equal(parsed.status, 'partial')
  assert.equal(parsed.value!.tabs[0].url, 'https://extended.example/')
  assert.ok(parsed.warnings.some(w => w.code === 'chromium-session-navigation-metadata-unsupported'))
})

test('Chrome split commands preserve source pane order, divider ratio/axis, membership and active pane', () => {
  for (const [orientation, axis] of [['Vertical', 'horizontal'], ['Horizontal', 'vertical']] as const) {
    const parsed = parseChromiumSession(session([
      ...tab(202, 10, 1), ...tab(101, 10, 0), ...tab(303, 10, 2),
      record(36, Buffer.concat([i32(101, 0), token(11n, 22n)])),
      record(36, Buffer.concat([i32(202, 0), token(11n, 22n)])),
      record(37, pickle(token(11n, 22n), double(0.35), string(orientation))),
      record(8, i32(10, 1)), record(20, i32(10)), marker(),
    ]), { sourceIdentity: 'split-profile' })
    assert.equal(parsed.status, 'complete')
    assert.deepEqual(parsed.value!.tabs.map(t => t.metadata?.chromiumTabId), [101, 202, 303])
    assert.deepEqual(parsed.value!.splits, [{
      id: 'split-profile:split:000000000000000B0000000000000016',
      axis, tabIndexes: [0, 1], sizes: [0.35, 0.65], activeTabIndex: 1,
    }])
  }
})

test('split clear commands remove membership rather than creating zero-token or invented splits', () => {
  const parsed = parseChromiumSession(session([
    ...tab(1, 10, 0), ...tab(2, 10, 1),
    record(36, Buffer.concat([i32(1, 0), token()])), record(36, Buffer.concat([i32(2, 0), token()])),
    record(36, Buffer.concat([i32(1, 0), token(0n, 0n)])), record(36, Buffer.concat([i32(2, 0), token(0n, 0n)])), marker(),
  ]))
  assert.equal(parsed.status, 'complete')
  assert.equal(parsed.value!.tabs.length, 2)
  assert.equal(parsed.value!.splits, undefined)
  assert.ok(parsed.value!.tabs.every(t => t.metadata?.chromiumSplitToken === undefined))
})

test('missing/corrupt split metadata keeps recoverable membership with explicit partial diagnostics', () => {
  const members = [...tab(1, 10, 0), ...tab(2, 10, 1), record(36, Buffer.concat([i32(1, 0), token()])), record(36, Buffer.concat([i32(2, 0), token()]))]
  const missing = parseChromiumSession(session([...members, marker()]))
  assert.equal(missing.status, 'partial')
  assert.deepEqual(missing.value!.splits?.[0].tabIndexes, [0, 1])
  assert.ok(missing.warnings.some(w => w.code === 'chromium-session-split-metadata-missing'))
  const malformed = parseChromiumSession(session([...members, record(37, Buffer.from([1])), marker()]))
  assert.equal(malformed.status, 'partial')
  assert.equal(malformed.value!.splits?.length, 1)
  assert.ok(malformed.warnings.some(w => w.code === 'chromium-session-command-corrupt'))
  const invalid = parseChromiumSession(session([...members, record(37, pickle(token(), double(Number.NaN), string('Unknown'))), marker()]))
  assert.equal(invalid.status, 'partial')
  assert.equal(invalid.value!.splits?.[0].sizes, undefined)
  assert.ok(invalid.warnings.some(w => w.code === 'chromium-session-split-ratio-invalid'))
  assert.ok(invalid.warnings.some(w => w.code === 'chromium-session-split-orientation-unsupported'))
})

test('closed split members do not acquire invented replacements', () => {
  const parsed = parseChromiumSession(session([
    ...tab(1, 10, 0), ...tab(2, 10, 1), record(36, Buffer.concat([i32(1, 0), token()])), record(36, Buffer.concat([i32(2, 0), token()])),
    record(37, pickle(token(), double(0.5), string('Vertical'))), record(16, i32(2)), marker(),
  ]))
  assert.equal(parsed.status, 'partial')
  assert.equal(parsed.value!.tabs.length, 1)
  assert.equal(parsed.value!.splits, undefined)
  assert.ok(parsed.warnings.some(w => w.code === 'chromium-session-split-member-missing'))
})

test('Session_20 with a new-tab page never imports the recently closed Tabs_20 web URL', () => temporary(path => {
  mkdirSync(join(path, 'Sessions'))
  writeFileSync(join(path, 'Sessions', 'Session_20'), session([...tab(10, 1, 0, 'chrome://newtab/'), marker()]))
  // TabRestoreService IDs 4/1 intentionally differ from SessionService IDs 7/6.
  writeFileSync(join(path, 'Sessions', 'Tabs_20'), session([
    record(4, i32(11, 0)), record(1, pickle(i32(10, 0), string('https://split.example/'), string('Recently closed', true))),
  ]))
  const result = readChromiumSession(path)
  assert.equal(result.status, 'complete')
  assert.equal(result.sourcePath, join(path, 'Sessions', 'Session_20'))
  assert.deepEqual(result.value!.tabs.map(t => t.url), ['chrome://newtab/'])
  assert.ok(!JSON.stringify(result.value).includes('https://split.example/'))
  // Production adapters must exclude unsupported current URLs AFTER selection,
  // returning null here; filtering navigation history first would revive old pages.
}))

test('v5 uses only injected CBC decryption, validates marker and reports failure without logging ciphertext', () => {
  const key = Buffer.alloc(16, 7), iv = Buffer.alloc(16, 32)
  const encrypt = (body: Buffer): Buffer => {
    const cipher = createCipheriv('aes-128-cbc', key, iv)
    return Buffer.concat([Buffer.from('v10'), cipher.update(body), cipher.final()])
  }
  const commands = [...tab(1), marker()]
  const bytes = session(commands.map(encrypt), 5)
  assert.equal(parseChromiumSession(bytes).status, 'locked')
  const seen: number[] = []
  const decrypted = parseChromiumSession(bytes, { decryptRecord: (blob, context) => {
    seen.push(context.recordIndex)
    assert.equal(blob.toString('ascii', 0, 3), 'v10')
    const decipher = createDecipheriv('aes-128-cbc', key, iv)
    return Buffer.concat([decipher.update(blob.subarray(3)), decipher.final()])
  } })
  assert.equal(decrypted.status, 'complete')
  assert.deepEqual(seen, commands.map((_, i) => i))
  assert.equal(parseChromiumSession(bytes, { decryptRecord: () => { throw new Error('SECRET'); } }).status, 'locked')
  const broken = parseChromiumSession(bytes, { decryptRecord: (_, { recordIndex }) => recordIndex === commands.length - 1 ? null : commands[recordIndex] })
  assert.equal(broken.status, 'partial')
  assert.equal(broken.value!.tabs.length, 1)
  assert.ok(broken.warnings.some(w => w.code === 'chromium-session-decrypt-failed'))
  assert.ok(!JSON.stringify(broken.warnings).includes('SECRET'))
})

test('discovery sorts 64-bit session timestamps, includes encrypted and legacy candidates, avoids Tabs dialect', () => temporary(path => {
  mkdirSync(join(path, 'Sessions')); mkdirSync(join(path, 'Sessions_Encrypted'))
  writeFileSync(join(path, 'Sessions', 'Session_9007199254740992'), session([...tab(1), marker()]))
  writeFileSync(join(path, 'Sessions_Encrypted', 'Session_9007199254740993'), session([Buffer.from('encrypted')], 5))
  writeFileSync(join(path, 'Current Session'), session([...tab(2), marker()], 1))
  writeFileSync(join(path, 'Last Tabs'), session([...tab(999), marker()]))
  const files = discoverChromiumSessionFiles(path)
  assert.equal(files.status, 'complete')
  assert.deepEqual(files.value.map(f => f.timestamp ?? f.kind), ['9007199254740993', '9007199254740992', 'legacy-current'])
  const fallback = readChromiumSession(path)
  assert.equal(fallback.status, 'partial')
  assert.equal(fallback.value!.tabs[0].metadata?.chromiumTabId, 1)
  assert.ok(fallback.warnings.some(w => w.code === 'chromium-session-locked'))
  assert.ok(fallback.warnings.some(w => w.code === 'chromium-session-older-fallback'))
}))

test('newer recoverable partial session wins over older complete; corrupt modern files fall back to legacy', () => temporary(path => {
  mkdirSync(join(path, 'Sessions'))
  const newest = join(path, 'Sessions', 'Session_200')
  writeFileSync(newest, session(tab(200)))
  writeFileSync(join(path, 'Current Session'), session([...tab(100), marker()], 1))
  const newer = readChromiumSession(path)
  assert.equal(newer.status, 'partial')
  assert.equal(newer.value!.tabs[0].metadata?.chromiumTabId, 200)
  writeFileSync(newest, 'bad header')
  const legacy = readChromiumSession(path)
  assert.equal(legacy.status, 'partial')
  assert.equal(legacy.value!.tabs[0].metadata?.chromiumTabId, 100)
  writeFileSync(newest, session([...tab(1), record(16, i32(1)), marker()]))
  const empty = readChromiumSession(path)
  assert.equal(empty.status, 'complete')
  assert.equal(empty.value!.tabs.length, 0)
}))

test('missing, Tabs-only, oversized and symlink sources report distinct non-success outcomes', () => temporary(path => {
  assert.equal(readChromiumSession(path).status, 'missing')
  writeFileSync(join(path, 'Current Tabs'), session([...tab(1), marker()]))
  assert.ok(readChromiumSession(path).warnings.some(w => w.code === 'chromium-tab-restore-unsupported'))
  writeFileSync(join(path, 'Last Session'), session([...tab(1), marker()]))
  assert.equal(readChromiumSession(path, { maxBytes: 8 }).status, 'error')
  symlinkSync(join(path, 'Last Session'), join(path, 'Current Session'))
  assert.equal(readChromiumSession(path).status, 'partial')
}))

test('local/account bookmark roots retain source order, empty folders and duplicate URLs/IDs/names', () => temporary(path => {
  writeFileSync(join(path, 'Bookmarks'), JSON.stringify(bookmarkFile()))
  writeFileSync(join(path, 'AccountBookmarks'), JSON.stringify(bookmarkFile()))
  const result = readChromiumBookmarks(path)
  assert.equal(result.status, 'complete')
  assert.equal(result.value.length, 4)
  assert.deepEqual(result.value.map(n => n.role), ['toolbar', 'other', 'toolbar', 'other'])
  assert.notEqual(result.value[0].id, result.value[2].id)
  const local = result.value[0], account = result.value[2]
  assert.equal(local.type, 'folder'); assert.equal(account.type, 'folder')
  if (local.type !== 'folder' || account.type !== 'folder') return
  assert.equal(local.children.length, 2)
  assert.notEqual(local.children[0].id, local.children[1].id)
  assert.notEqual(local.children[0].id, account.children[0].id)
  assert.equal(readChromiumBookmarks(path, { sourceIdentity: 'other-account' }).value[0].id?.startsWith('other-account:'), true)
}))

test('account bookmarks recover independently of malformed local file and corruption remains visible', () => temporary(path => {
  writeFileSync(join(path, 'Bookmarks'), '{broken')
  writeFileSync(join(path, 'AccountBookmarks'), JSON.stringify(bookmarkFile()))
  const account = readChromiumBookmarks(path)
  assert.equal(account.status, 'partial')
  assert.equal(account.value.length, 2)
  assert.ok(account.warnings.some(w => w.path?.endsWith('/Bookmarks')))
  writeFileSync(join(path, 'AccountBookmarks'), '{broken')
  assert.equal(readChromiumBookmarks(path).status, 'error')
}))

test('bookmark schema/version and unknown nodes/roots emit explicit diagnostics', () => {
  assert.equal(parseChromiumBookmarks({}).status, 'error')
  assert.equal(parseChromiumBookmarks({ roots: {} }).status, 'error')
  assert.equal(parseChromiumBookmarks({ version: 99, roots: {} }).status, 'unsupported')
  const partial = parseChromiumBookmarks({ roots: { custom: { type: 'folder', children: [{ type: 'unknown' }, { type: 'url', url: 'https://keep.example/' }] } } })
  assert.equal(partial.status, 'partial')
  assert.equal(partial.value[0].role, 'custom')
  assert.equal(partial.warnings.length, 2)
})

test('bookmark identity prefers stable source GUID/ID and never collapses corrupt repeated identities', () => {
  const one = { type: 'url', id: '11', guid: 'source-guid', name: 'One', url: 'https://same.example/' }
  const two = { type: 'url', id: '12', name: 'Two', url: 'https://same.example/' }
  const json = (children: unknown[]) => ({ roots: { bookmark_bar: { type: 'folder', id: '1', children } } })
  const first = parseChromiumBookmarks(json([one, two])).value[0]
  const reordered = parseChromiumBookmarks(json([two, one])).value[0]
  assert.equal(first.type, 'folder'); assert.equal(reordered.type, 'folder')
  if (first.type !== 'folder' || reordered.type !== 'folder') return
  assert.equal(first.children[0].id, reordered.children[1].id)
  const duplicate = parseChromiumBookmarks(json([one, one]))
  assert.equal(duplicate.status, 'partial')
  const root = duplicate.value[0]
  if (root.type !== 'folder') return
  assert.equal(root.children.length, 2)
  assert.notEqual(root.children[0].id, root.children[1].id)
})

test('modern Tabs-only sources are explicitly unsupported, not silently absent', () => temporary(path => {
  mkdirSync(join(path, 'Sessions'))
  writeFileSync(join(path, 'Sessions', 'Tabs_100'), session([marker()]))
  const result = readChromiumSession(path)
  assert.equal(result.status, 'error')
  assert.ok(result.warnings.some(w => w.code === 'chromium-tab-restore-unsupported'))
}))

test('database discovery lists account/legacy/WAL sources without reading or copying database contents', () => temporary(path => {
  mkdirSync(join(path, 'Network'))
  for (const name of ['History', 'Archived History', 'History-wal', 'Login Data', 'Login Data For Account', 'Login Data For Account-wal', 'Cookies', 'Network/Cookies', 'Web Data']) writeFileSync(join(path, name), 'not-a-database')
  const result = discoverChromiumDataFiles(path)
  assert.equal(result.status, 'complete')
  assert.equal(result.value.length, 7)
  const account = result.value.find(f => f.store === 'account')!
  assert.equal(account.kind, 'passwords')
  assert.deepEqual(account.companionPaths, [join(path, 'Login Data For Account-wal')])
  assert.deepEqual(result.value.filter(f => f.kind === 'history').map(f => f.store), ['profile', 'legacy'])
}))

test('Chrome channel root construction is pure and uses caller-supplied platform bases', () => {
  assert.deepEqual(chromiumChromeChannelRoots({ platform: 'darwin', basePath: '/fixture/Application Support' }).map(r => r.path), [
    '/fixture/Application Support/Google/Chrome', '/fixture/Application Support/Google/Chrome Beta',
    '/fixture/Application Support/Google/Chrome Dev', '/fixture/Application Support/Google/Chrome Canary',
  ])
  assert.equal(chromiumChromeChannelRoots({ platform: 'win32', basePath: 'C:\\fixture' }).at(-1)?.path, 'C:\\fixture\\Google\\Chrome SxS\\User Data')
  assert.deepEqual(chromiumChromeChannelRoots({ platform: 'linux', basePath: '/fixture' }).map(r => r.channel), ['stable', 'beta', 'dev'])
})
