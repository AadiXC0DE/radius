import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test, { after } from 'node:test'
import { parseArcPresentation, selectArcPresentationSnapshot } from '../../../packages/profile-extractor/src/arc-presentation'
import { readChromiumBookmarks } from '../../../packages/profile-extractor/src/chromium-reader'
import { extractProfile } from '../../../packages/profile-extractor/src/profile-extractor'
import type { ExtractedBookmarkNode } from '../../../packages/profile-extractor/src/types'
import { discoverFirefoxProfiles, firefoxBookmarksForDestination, readFirefoxBookmarks, readFirefoxHistory } from '../../../packages/profile-extractor/src/firefox-reader'
import { prepareBrowserImportSource } from '../../src/main/features/profiles/import/browser-import-source-read'
import { planBrowserImport } from '../../src/main/features/profiles/import/browser-import-plan'
import { planImportedTabsForStartup } from '../../src/shared/profiles/imported-tabs-startup'
import { readSafariExport } from '../../src/main/features/profiles/import/safari-import-export'
import { bookmarkUrls, hashTree, scratch, verifyCorpus } from './fixtures/import-corpus'
import { makeYabArc, makeYabChromium, makeYabDia, makeYabFirefox, makeYabSafari, yabArcSidebar } from './fixtures/yab-import-generator'

test('Yab reference sources and attribution match the pinned manifest', verifyCorpus)
after(verifyCorpus)

for (const owner of ['Default', 'Profile 1']) {
  test(`Yab Arc #1106: ${owner} retains all 12 favorites + 59 tabs through Radius startup`, t => {
    const root = scratch(t), profile = makeYabArc(root, owner)
    const before = hashTree(root)
    const parsed = parseArcPresentation(readFileSync(join(root, 'Arc/StorableSidebar.json'), 'utf8'))
    assert.deepEqual(parsed.spaces.map(space => space.name), owner === 'Default' ? ['UNIVERSE', 'Home', 'Notes'] : ['Home', 'UNIVERSE', 'Notes'])
    const universe = parsed.spaces.find(space => space.name === 'UNIVERSE')!
    assert.equal(universe.profileDirectoryName, owner)
    assert.equal(universe.snapshot.tabs.length, 59)
    assert.deepEqual(universe.snapshot.tabs.map(tab => tab.url), Array.from({ length: 59 }, (_, i) => `https://fixture-universe.test/page/${i + 1}`))
    assert.deepEqual(universe.snapshot.groups.map(group => [group.name, group.tabIndexes.length]), [['Research', 29], ['Tools', 8]])
    assert.ok(universe.warnings.some(w => /flatten/.test(w.code)))
    assert.deepEqual(universe.snapshot.splits?.map(split => split.tabIndexes), [[49, 50]])
    const input = prepareBrowserImportSource({ sourceBrowser: 'arc', sourceProfilePath: profile, sourceUserDataPath: dirname(profile), sourceWorkspaceId: 'fixture-universe' })
    assert.equal(input.pendingImportedTabsSnapshot?.tabs.length, 71)
    const startup = planImportedTabsForStartup(input.pendingImportedTabsSnapshot!).startupSnapshot!
    assert.equal(startup.tabs.length, 71)
    assert.equal(new Set(startup.tabs.map(tab => tab.sourceId)).size, 71)
    assert.equal(startup.tabs.filter(tab => tab.sourceRole === 'favorite').length, 12)
    assert.ok(startup.tabs.every(tab => !tab.url.includes('home.test') && !tab.url.includes('notes.test')))
    assert.deepEqual(startup.splits?.map(split => split.tabIndexes), [[61, 62]])
    const inputs = parsed.spaces.map(space => ({ sourceBrowser: 'arc' as const,
      sourceProfilePath: join(root, 'Arc/User Data', space.profileDirectoryName!),
      sourceWorkspaceId: space.id, sourceWorkspaceName: space.name,
    }))
    const accounts = planBrowserImport({ profiles: inputs })
    assert.deepEqual(accounts.map(account => account.members.length), owner === 'Default' ? [3] : [2, 1])
    assert.deepEqual(hashTree(root), before)
  })
}

test('Yab Arc: selecting another account cannot borrow UNIVERSE or its favorites', () => {
  const parsed = parseArcPresentation(yabArcSidebar('Profile 1'))
  const wrong = selectArcPresentationSnapshot(parsed, { spaceId: 'fixture-universe', profileDirectoryName: 'Default', includeFavorites: true })
  assert.equal(wrong.status, 'failed')
  assert.equal(wrong.snapshot, null)
  const home = selectArcPresentationSnapshot(parsed, { spaceId: 'fixture-home', profileDirectoryName: 'Default', includeFavorites: true })
  assert.deepEqual(home.snapshot?.tabs.map(tab => tab.url), ['https://fixture-home.test/fav', 'https://fixture-home.test/kept'])
})

for (const browser of ['Chrome', 'Brave'] as const) {
  test(`Yab ${browser}: local/account duplicate links and same-name folders stay distinct in Radius`, t => {
    const root = scratch(t), profile = makeYabChromium(root, browser), before = hashTree(root)
    const result = readChromiumBookmarks(profile)
    const urls = bookmarkUrls(result.value)
    // Unlike Yab's merge-by-folder expectations, Radius preserves source identities.
    assert.equal(urls.filter(url => url === 'https://mail.test/').length, 2)
    assert.equal(urls.filter(url => url === 'https://docs.test/').length, 2)
    assert.equal(urls.length, 8)
    assert.deepEqual(bookmarkUrls(readChromiumBookmarks(join(root, browser, 'Profile 2')).value), ['https://solo.test/'])
    const allIds: string[] = []
    function ids(nodes: ExtractedBookmarkNode[]): void { for (const node of nodes) { if (node.id) allIds.push(node.id); if (node.type === 'folder') ids(node.children) } }
    ids(result.value)
    assert.equal(new Set(allIds).size, allIds.length)
    assert.deepEqual(hashTree(root), before)
  })
}

test('Yab Firefox: synthetic Places retains root roles and diagnoses unsupported separator/query semantics', t => {
  const root = scratch(t), profile = makeYabFirefox(root), before = hashTree(root)
  const discovery = discoverFirefoxProfiles(join(root, 'Firefox'))
  assert.equal(discovery.data.find(p => p.isDefault)?.path, profile)
  const read = readFirefoxBookmarks(profile)
  assert.notEqual(read.status, 'unavailable')
  const mapped = firefoxBookmarksForDestination(read.data)
  assert.deepEqual(bookmarkUrls(mapped.data), ['https://docs.test/', 'https://news.test/'])
  assert.ok(mapped.warnings.length > 0)
  assert.deepEqual(hashTree(root), before)
})

test('Yab Firefox: complete visit schema preserves repeated visits, timestamps and referrer identity', t => {
  const root = scratch(t), profile = makeYabFirefox(root), before = hashTree(root)
  const result = readFirefoxHistory(profile)
  assert.equal(result.status, 'ok')
  assert.deepEqual(result.data.map(row => row.url), ['https://docs.test/', 'https://news.test/'])
  const visits = result.data[0].visits!
  assert.equal(visits.length, 2)
  assert.equal(visits[1].visitTime, 1700000000001)
  assert.equal(visits[1].transition, 2)
  assert.equal(visits[1].fromVisitId, visits[0].id)
  assert.deepEqual(hashTree(root), before)
})

test('Yab Safari: localized HTML/CSV entries survive; passwords remain opt-in', t => {
  const root = scratch(t), path = makeYabSafari(root), before = hashTree(root)
  const data = readSafariExport({ sourcePath: path, stores: { bookmarks: true, history: true, passwords: true, creditCards: true } })
  assert.deepEqual(bookmarkUrls(data.bookmarks), ['https://apple.test/'])
  assert.deepEqual(data.passwords.map(entry => [entry.username, entry.password]), [['fixture', 'synthetic-only']])
  assert.equal(readSafariExport({ sourcePath: path, stores: { bookmarks: true } }).passwords.length, 0)
  assert.deepEqual(hashTree(root), before)
})

test('Yab Safari localized JSON filenames are recognized by metadata.data_type', t => {
  const path = makeYabSafari(scratch(t))
  const data = readSafariExport({ sourcePath: path, stores: { history: true, creditCards: true } })
  assert.deepEqual(data.profiles.flatMap(profile => profile.history.map(row => row.url)), ['https://apple.test/'])
  assert.ok(data.warnings.some(w => w.kind === 'creditCards' && w.code === 'unsupported'))
})

test('Yab Safari: unrelated ZIP produces no imported data', t => {
  const path = makeYabSafari(scratch(t), true)
  assert.throws(() => readSafariExport({ sourcePath: path, stores: { bookmarks: true, history: true, passwords: true } }), /No recognized Safari export data/)
})

test('Yab Dia window-container profiles retain account-scoped tabs through extraction and preflight', t => {
  const root = scratch(t), userDataPath = makeYabDia(root)
  for (const [owner, expected] of [['Default', 'https://home.test/'], ['Profile 1', 'https://work.test/']]) {
    const read = extractProfile({ id: `dia:${owner}`, browser: 'dia', browserName: 'Dia', profileName: owner,
      profilePath: join(userDataPath, owner), userDataPath, supportedSurfaces: ['tabs'], availability: [], warnings: [],
    }, { allowKeychainAccess: false, includeLiveTabs: false, includeBookmarks: false, includeHistory: false,
      includePreferences: false, includeDownloadHistory: false, includeCookies: false, includePasswords: false,
      includeCreditCards: false, includeAutofill: false, includeFavicons: false, includeSiteStorage: false })
    assert.deepEqual(read.tabs?.tabs.map(tab => tab.url), [expected])
    const prepared = prepareBrowserImportSource({ sourceBrowser: 'dia', sourceProfilePath: join(userDataPath, owner), sourceUserDataPath: userDataPath })
    assert.deepEqual(prepared.pendingImportedTabsSnapshot?.tabs.map(tab => tab.url), [expected])
  }
})
