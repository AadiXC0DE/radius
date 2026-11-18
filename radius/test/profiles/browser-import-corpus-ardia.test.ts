import assert from 'node:assert/strict'
import { pbkdf2Sync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { after } from 'node:test'
import { parseArcPresentation, selectArcPresentationSnapshot } from '../../../packages/profile-extractor/src/arc-presentation'
import { readChromiumBookmarks, readChromiumSession } from '../../../packages/profile-extractor/src/chromium-reader'
import { chromiumSessionForImport } from '../../../packages/profile-extractor/src/chromium-import-policy'
import { discoverBraveProfiles } from '../../../packages/profile-extractor/src/brave-reader'
import { discoverFirefoxProfiles, readFirefoxBookmarks, readFirefoxCookies, readFirefoxHistory, readFirefoxSession, firefoxPasswordCapability } from '../../../packages/profile-extractor/src/firefox-reader'
import { prepareBrowserImportSource, browserImportFidelityWarnings } from '../../src/main/features/profiles/import/browser-import-source-read'
import { decryptChromiumSessionRecord } from '../../src/main/features/profiles/import/chromium-session-unlock'
import { importChromiumBookmarksToProfile } from '../../src/main/features/profiles/import/chromium-bookmark-import'
import { readSafariDirectProfile } from '../../src/main/features/profiles/import/safari-reader'
import { readSafariExport } from '../../src/main/features/profiles/import/safari-import-export'
import { planImportedTabsForStartup } from '../../src/shared/profiles/imported-tabs-startup'
import { toRadiusImportedTabsSnapshot } from '../../src/main/features/profiles/import/lib/profile-extractor-radius-adapter'
import { ardiaFixture, bookmarkUrls, verifyCorpus } from './fixtures/import-corpus'

// Golden expectations below come from the pinned generator/reference tests, not
// snapshots of Radius output. Deliberate Radius differences are asserted explicitly.
test('Ardia/Yab corpus: pinned synthetic assets match their manifest', verifyCorpus)
after(verifyCorpus)

test('Ardia Arc: ordered Spaces, every pinned/open split pane and account favorites survive', t => {
  const { root } = ardiaFixture(t)
  const parsed = parseArcPresentation(readFileSync(join(root, 'arc-sidebar/StorableSidebar.json'), 'utf8'))
  assert.deepEqual(parsed.spaces.map(space => space.name), ['Home', 'Work'])
  const home = parsed.spaces[0]
  assert.equal(home.snapshot.tabs.filter(tab => tab.sourceRole === 'pinned').length, 8)
  assert.equal(home.snapshot.tabs.length, 12)
  assert.deepEqual(home.snapshot.tabs.filter(tab => tab.sourceRole === 'tab').map(tab => tab.url), [
    'https://news.example/', 'https://one.example/', 'https://two.example/', 'https://three.example/',
  ])
  assert.ok(home.snapshot.tabs.some(tab => tab.customTitle === 'Cal' && tab.title === 'Calendar'))
  assert.equal(home.snapshot.splits?.length, 3)
  assert.deepEqual(parsed.favorites.find(f => f.profileDirectoryName === 'Default')?.snapshot.tabs.map(tab => tab.url), [
    'https://music.example/', 'https://chat.example/', 'https://video.example/',
  ])
  const selected = selectArcPresentationSnapshot(parsed, { spaceId: home.id, profileDirectoryName: 'Default', includeFavorites: true })
  assert.equal(selected.snapshot?.tabs.length, 15)
  const startup = planImportedTabsForStartup(toRadiusImportedTabsSnapshot(selected.snapshot!)!).startupSnapshot!
  assert.equal(startup.tabs.length, selected.snapshot!.tabs.length)
  assert.equal(new Set(startup.tabs.map(tab => tab.sourceId)).size, startup.tabs.length)
  assert.ok(selected.warnings.some(w => w.code === 'arc_pinned_row_presentation_unsupported'))
  assert.equal(selectArcPresentationSnapshot(parsed, { spaceId: home.id, profileDirectoryName: 'Wrong profile' }).status, 'failed')
})

test('Ardia Arc archived sibling is not restored through parentID recovery', t => {
  const { root } = ardiaFixture(t)
  const parsed = parseArcPresentation(readFileSync(join(root, 'arc-sidebar/StorableSidebar.json'), 'utf8'))
  assert.ok(!parsed.spaces.flatMap(space => space.snapshot.tabs).some(tab => tab.url === 'https://archived.example/'))
})

test('Ardia Chrome: session order, selected history, groups, pins and window identities reach startup', t => {
  const { support } = ardiaFixture(t)
  const sourceProfilePath = join(support, 'Google/Chrome/Default')
  const read = readChromiumSession(sourceProfilePath)
  assert.ok(read.sourcePath?.endsWith('Session_13432694400000000'))
  assert.deepEqual(read.value?.tabs.map(tab => tab.url), [
    'https://mail.example.com/', 'https://c.example.com/', 'https://news.example.com/',
    'https://docs.example.com/', 'https://popup.example.com/', 'https://second.example.com/',
  ])
  assert.equal(read.value?.tabs[0].pinned, true)
  assert.equal(read.value?.groups[0].name, 'Research')
  assert.ok(read.warnings.length > 0, 'truncated tail/unsupported commands must not claim perfect fidelity')
  const prepared = prepareBrowserImportSource({ sourceBrowser: 'chrome', sourceProfilePath })
  const startup = planImportedTabsForStartup(prepared.pendingImportedTabsSnapshot!).startupSnapshot!
  assert.equal(startup.tabs.length, 6, 'Radius preserves popup-window tabs, unlike upstream normal-window-only expectations')
  assert.deepEqual(startup.tabs[2].navigationHistory?.entries.map(entry => entry.url), ['https://news.example.com/', 'https://news.example.com/story'])
  assert.equal(startup.tabs[2].navigationHistory?.activeIndex, 0)
  assert.equal(new Set(startup.tabs.map(tab => tab.windowId)).size, 3)
  assert.ok(browserImportFidelityWarnings(prepared).some(w => w.includes('source windows')))
})

test('Ardia Chrome: local/account root roles reach the destination writer without collapsing stores', async t => {
  const { support } = ardiaFixture(t)
  const profile = join(support, 'Google/Chrome/Default')
  const read = readChromiumBookmarks(profile)
  assert.ok(bookmarkUrls(read.value).includes('https://account.example/'))
  assert.ok(bookmarkUrls(read.value).includes('https://phone.example/'))
  const calls: Array<{ root?: string; urls: string[] }> = []
  const result = await importChromiumBookmarksToProfile(profile, {
    importBookmarks: async (tree, options) => {
      const urls = bookmarkUrls(tree)
      calls.push({ root: options?.parentId, urls })
      return { success: true, counts: { bookmarks: urls.length, bookmarkUrls: urls.length } }
    },
  })
  assert.deepEqual(calls.map(call => call.root), ['1', '2', '3'])
  assert.deepEqual(calls[0].urls, ['https://ardia.example/', 'https://forums.swift.example/', 'https://sqlite.example/docs.html', 'javascript:alert(1)', 'https://account.example/'])
  assert.deepEqual(calls[1].urls, ['https://cafe.example/menu?a=1&b=2'])
  assert.deepEqual(calls[2].urls, ['https://phone.example/'])
  assert.equal(result.count, 7, 'Radius preserves bookmarklets as bookmarks; it does not navigate to them during import')
})

test('Ardia Brave: stable/Beta profiles are discovered only under the supplied fake home', t => {
  const { home, support } = ardiaFixture(t)
  const found = discoverBraveProfiles({ homeDir: home, platform: 'darwin' })
  assert.deepEqual(found.profiles.map(profile => profile.profilePath), [
    join(support, 'BraveSoftware/Brave-Browser/Default'),
    join(support, 'BraveSoftware/Brave-Browser-Beta/Default'),
    join(support, 'BraveSoftware/Brave-Browser-Beta/Profile 1'),
  ])
  assert.deepEqual(bookmarkUrls(readChromiumBookmarks(found.profiles[0].profilePath).value), ['https://search.brave.example/'])
})

test('Ardia Brave: encrypted v5 sessions use fixture keys, never Keychain; locked states stay explicit', t => {
  const { support } = ardiaFixture(t)
  const profile = join(support, 'BraveSoftware/Brave-Browser-Beta/Default')
  const key = pbkdf2Sync('ardia-fixture-secret', 'saltysalt', 1003, 16, 'sha1')
  const unlocked = readChromiumSession(profile, { decryptRecord: bytes => decryptChromiumSessionRecord(bytes, key) })
  const containerUrl = 'containers+6f1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e5f:https://work.brave.example/'
  assert.deepEqual(unlocked.value?.tabs.map(tab => tab.url), ['https://search.brave.example/', containerUrl, 'https://later.brave.example/'])
  const admitted = chromiumSessionForImport(unlocked.value)
  assert.deepEqual(admitted.snapshot?.tabs.map(tab => tab.url), ['https://search.brave.example/', 'https://later.brave.example/'])
  assert.ok(admitted.warnings.some(w => w.code === 'chromium_destination_url_unsupported'), 'Do not strip the container identity into the default account')
  const clear = readChromiumSession(profile)
  assert.deepEqual(clear.value?.tabs.map(tab => tab.url), ['https://search.brave.example/', containerUrl])
  assert.ok(clear.warnings.length > 0)
  const encryptedOnly = join(support, 'BraveSoftware/Brave-Browser-Beta/Profile 1')
  assert.equal(readChromiumSession(encryptedOnly).status, 'locked')
  assert.equal(readChromiumSession(encryptedOnly, { decryptRecord: bytes => decryptChromiumSessionRecord(bytes, key) }).value?.tabs.length, 2)
  assert.equal(readChromiumSession(encryptedOnly, { decryptRecord: bytes => decryptChromiumSessionRecord(bytes, Buffer.alloc(16)) }).value, null)
})

test('Ardia Firefox: discovery retains external identities without opening external profiles', t => {
  const { support } = ardiaFixture(t)
  const result = discoverFirefoxProfiles(join(support, 'Firefox'))
  assert.deepEqual(result.data.map(profile => profile.name), ['Work', 'default-release', 'elsewhere'])
  assert.equal(result.data.find(profile => profile.isDefault)?.name, 'default-release')
  assert.equal(result.data[2].path, '/Volumes/External/firefox-profile') // Metadata only; never read this path.
})

test('Ardia Firefox: WAL-only bookmarks survive; incomplete upstream history schema is explicit', t => {
  const { support } = ardiaFixture(t)
  const path = join(support, 'Firefox/Profiles/abcd1234.default-release')
  const marks = readFirefoxBookmarks(path), history = readFirefoxHistory(path)
  assert.notEqual(marks.status, 'unavailable')
  assert.ok(bookmarkUrls(marks.data).includes('https://in-wal.example/'))
  // Ardia's synthetic Places DB omits moz_historyvisits entirely. Radius needs
  // actual visits: do not invent them or silently pass an empty history result.
  assert.equal(history.status, 'unavailable')
  assert.ok(history.warnings.length > 0)
})

test('Ardia Firefox: selected navigation and hidden tabs retained, closed windows not resurrected', t => {
  const { support } = ardiaFixture(t)
  const sourceProfilePath = join(support, 'Firefox/Profiles/abcd1234.default-release')
  const read = readFirefoxSession(sourceProfilePath)
  // Radius retains hidden source tabs rather than applying Ardia's hidden-tab filtering.
  assert.deepEqual(read.data.tabs.map(tab => tab.url), ['https://www.mozilla.example/', 'https://a.example/', 'https://hidden-tab.example/', 'https://second.example/'])
  assert.equal(read.data.tabs[0].pinned, true)
  assert.equal(read.data.tabs[1].navigationHistory?.activeIndex, 0)
  assert.equal(prepareBrowserImportSource({ sourceBrowser: 'firefox', sourceProfilePath }).pendingImportedTabsSnapshot?.tabs.length, 4)
})

test('Ardia Firefox: cookie scope metadata survives; password fixtures do not imply password support', t => {
  const { support } = ardiaFixture(t)
  const path = join(support, 'Firefox/Profiles/abcd1234.default-release')
  const cookies = readFirefoxCookies(path, { now: 1788220800000 }) // Fixed fixture clock, not wall time.
  assert.notEqual(cookies.status, 'unavailable')
  assert.ok(cookies.data.some(cookie => cookie.requiresIsolatedDestination))
  assert.ok(cookies.data.some(cookie => !cookie.requiresIsolatedDestination))
  assert.equal(firefoxPasswordCapability().status, 'unavailable')
  assert.equal(firefoxPasswordCapability().data.length, 0)
})

test('Ardia Safari: binary plists and history reach the direct reader with unsupported kinds explicit', { skip: process.platform !== 'darwin' ? 'Production binary plist reader requires macOS plutil' : false }, t => {
  const { home } = ardiaFixture(t)
  const data = readSafariDirectProfile({ sourceProfilePath: join(home, 'Library/Safari'), stores: { bookmarks: true, history: true, tabs: true, passwords: true, creditCards: true } })
  const profile = data.profiles[0]
  assert.deepEqual(profile.tabs.map(tab => tab.url), ['https://apple.example/', 'https://news.example/'])
  assert.equal(profile.tabs[1].active, true)
  assert.deepEqual(bookmarkUrls(profile.bookmarks), ['https://apple.example/', 'https://kyoto.example/', 'https://longread.example/article'])
  assert.deepEqual(profile.history.map(visit => visit.url), ['https://apple.example/', 'https://news.example/'])
  assert.deepEqual(data.warnings.filter(w => w.code === 'unsupported').map(w => w.kind), ['passwords', 'creditCards'])
  assert.equal(data.passwords.length, 0)
})

test('Ardia Safari: ZIP and directory exports agree and preserve named profile separation', t => {
  const { root } = ardiaFixture(t)
  const stores = { bookmarks: true, history: true, passwords: true, extensions: true, creditCards: true }
  const zip = readSafariExport({ sourcePath: join(root, 'safari/Safari Export.zip'), stores })
  const folder = readSafariExport({ sourcePath: join(root, 'safari/Safari Export'), stores })
  // ZIP entry order and directory enumeration differ; compare named contents,
  // retaining the order of records *inside* each source file.
  const contents = (data: typeof zip) => ({ bookmarks: bookmarkUrls(data.bookmarks), passwords: data.passwords, profiles: data.profiles.map(p => ({ name: p.name, urls: p.history.map(v => v.url), extensions: p.extensions })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) })
  assert.deepEqual(contents(zip), contents(folder))
  assert.ok(zip.passwords.length > 0)
  assert.ok(zip.profiles.length >= 2)
  assert.ok(zip.warnings.some(w => w.kind === 'creditCards' && w.code === 'unsupported'))
  // This export contains History files, not Tabs files. Tabs-only preflight must
  // not infer tab ownership by reading deselected history/credential payloads.
  const prepared = prepareBrowserImportSource({ sourceBrowser: 'safari', sourceFormat: 'safari-export', sourceProfilePath: join(root, 'safari/Safari Export.zip') })
  assert.equal(prepared.pendingImportedTabsSnapshot?.tabs.length, 0)
  assert.ok(prepared.sourceWarnings?.some(w => /tabs/.test(w)))
})

test('Ardia Dia: shared Chromium bookmark reads keep the two source accounts separate', t => {
  const { support } = ardiaFixture(t)
  const personal = bookmarkUrls(readChromiumBookmarks(join(support, 'Dia/User Data/Default')).value)
  const work = bookmarkUrls(readChromiumBookmarks(join(support, 'Dia/User Data/Profile 2')).value)
  assert.ok(personal.length > 0 && work.length > 0)
  assert.ok(personal.every(url => !work.includes(url)))
  // No claim of Dia SQLCipher/sidebar-tree coverage: upstream uses scripted window fixtures.
})
