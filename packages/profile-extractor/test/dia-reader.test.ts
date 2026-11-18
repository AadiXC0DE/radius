import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { parseDiaProfileContainers, readDiaSession } from '../src/dia-reader.js'
import { discoverBrowserProfiles, extractProfile } from '../src/profile-extractor.js'
import { marker, session, tab } from './chromium-reader-fixtures.js'

const page = (url: string, title = url) => ({ contents: [{ variant: { webContent: { _0: { url, title } } } }] })
const container = (owner: string, window: string, tabs: unknown[]) => ({ id: { profileID: owner, container: { window: { _0: window } } }, tabs })
const source = (...containers: unknown[]) => ({ version: 1, containers })
function disk(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'dia-reader-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const root = join(home, 'Library/Application Support/Dia'), userDataPath = join(root, 'User Data')
  for (const owner of ['Default', 'Profile 1']) {
    mkdirSync(join(userDataPath, owner, 'Sessions'), { recursive: true })
    writeFileSync(join(userDataPath, owner, 'Preferences'), '{}')
    writeFileSync(join(userDataPath, owner, 'Sessions/Session_1'), session([...tab(1, 1, 0, `https://${owner === 'Default' ? 'personal' : 'work'}.test/old`), marker()]))
  }
  writeFileSync(join(userDataPath, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Same' }, 'Profile 1': { name: 'Same' } } } }))
  return { home, userDataPath, path: join(root, 'StorableProfileContainers.json'), profile: join(userDataPath, 'Default') }
}

test('Dia v1 preserves duplicate tab identities, source window order and exact account ownership', () => {
  const raw = source(container('Profile 1', 'other', [page('https://private.test/')]),
    container('Default', 'second', [page('https://same.test/', 'first'), page('https://same.test/', 'second')]),
    container('Default', 'first', [page('https://last.test/')]))
  const before = structuredClone(raw), read = parseDiaProfileContainers(raw, 'Default')
  assert.equal(read.status, 'complete')
  assert.deepEqual(read.value?.tabs.map(t => [t.url, t.title]), [['https://same.test/', 'first'], ['https://same.test/', 'second'], ['https://last.test/', 'https://last.test/']])
  assert.equal(new Set(read.value?.tabs.map(t => t.sourceId)).size, 3)
  assert.equal(new Set(read.value?.tabs.map(t => t.windowId)).size, 2)
  assert.deepEqual(parseDiaProfileContainers(raw, 'Profile 1').value?.tabs.map(t => t.url), ['https://private.test/'])
  assert.deepEqual(raw, before)
})

test('Dia missing/conflicting owners never default to Default or leak another profile’s pins', () => {
  const raw = source({ tabs: [page('https://unowned.test/')] },
    { ...container('Default', 'conflict', [page('https://conflict.test/')]), profileID: 'Profile 1' },
    { id: { profileID: 'Profile 1', container: { favorites: {} } }, tabs: [page('https://work-pin.test/')] },
    container('Default', 'safe', [page('https://safe.test/')]))
  const read = parseDiaProfileContainers(raw, 'Default')
  assert.deepEqual(read.value?.tabs.map(t => t.url), ['https://safe.test/'])
  assert.ok(read.warnings.some(w => w.code === 'dia_container_owner_invalid'))
})

test('Dia favorites and pinned roles stay distinct; multiple content panes are retained with a layout warning', () => {
  const raw = source(...['favorites', 'pinned', 'topApp'].map(kind => ({ id: { profileID: 'Default', container: { [kind]: {} } }, tabs: [page(`https://${kind}.test/`)] })),
    container('Default', 'panes', [{ contents: [page('https://left.test/'), page('https://right.test/')] }]))
  const read = parseDiaProfileContainers(raw, 'Default')
  assert.deepEqual(read.value?.tabs.map(t => t.sourceRole), ['favorite', 'pinned', 'favorite', 'tab', 'tab'])
  assert.deepEqual(read.value?.tabs.map(t => t.pinned), [true, true, true, false, false])
  assert.ok(read.warnings.some(w => w.code === 'dia_panes_flattened'))
})

test('Dia unknown kinds do not harvest unrelated URLs; unsupported schemes are quarantined', () => {
  const raw = source(container('Default', 'w', [{ variant: { tool: { url: 'https://not-web-content.test/' } } }, page('containers+abc:https://container.test/')]),
    { id: { profileID: 'Default', container: { unknown: {} } }, tabs: [page('https://unknown.test/')] })
  const read = parseDiaProfileContainers(raw, 'Default')
  assert.deepEqual(read.value?.tabs, [])
  for (const code of ['dia_tab_kind_unsupported', 'dia_container_kind_unsupported', 'chromium_destination_url_unsupported']) assert.ok(read.warnings.some(w => w.code === code))
})

test('Dia current containers override old sessions without changing the source', t => {
  const { path, profile } = disk(t)
  const bytes = JSON.stringify(source(container('Default', 'now', [page('https://current.test/')]), container('Profile 1', 'work', [page('https://private.test/')])) )
  writeFileSync(path, bytes)
  assert.deepEqual(readDiaSession(profile).value?.tabs.map(t => t.url), ['https://current.test/'])
  assert.equal(readFileSync(path, 'utf8'), bytes)
})

for (const raw of [source(), source(container('Profile 1', 'other', [page('https://other.test/')]))]) {
  test('Dia authoritative empty selected account never resurrects older sessions', t => {
    const { path, profile, home } = disk(t)
    writeFileSync(path, JSON.stringify(raw))
    assert.deepEqual(readDiaSession(profile).value?.tabs, [])
    const selected = discoverBrowserProfiles({ homeDir: home, browsers: ['dia'] }).profiles.find(p => p.profilePath === profile)!
    assert.deepEqual(selected.pendingTabsSnapshot?.tabs, [])
    assert.deepEqual(extractProfile(selected, { allowKeychainAccess: false, includeLiveTabs: false, includeBookmarks: false,
      includeHistory: false, includePreferences: false, includeDownloadHistory: false, includeAutofill: false, includeFavicons: false, includeSiteStorage: false }).tabs?.tabs, [])
  })
}

for (const data of [undefined, '{', JSON.stringify({ version: 2, containers: [] })]) {
  test(`Dia ${data ?? 'absent'} containers fall back only to selected account Sessions`, t => {
    const { path, profile } = disk(t)
    if (data !== undefined) writeFileSync(path, data)
    const read = readDiaSession(profile)
    assert.deepEqual(read.value?.tabs.map(t => t.url), ['https://personal.test/old'])
    if (data !== undefined) assert.ok(read.warnings.some(w => w.code === 'dia_containers_session_fallback'))
  })
}

test('Dia does not follow a linked containers file or mismatched user-data root', t => {
  const { path, profile, userDataPath } = disk(t)
  const outside = join(userDataPath, 'outside.json')
  writeFileSync(outside, JSON.stringify(source(container('Default', 'foreign', [page('https://foreign.test/')]))))
  symlinkSync(outside, path)
  const read = readDiaSession(profile)
  assert.ok(read.warnings.some(w => w.code === 'dia_containers_unreadable'))
  assert.deepEqual(read.value?.tabs.map(t => t.url), ['https://personal.test/old'])
  assert.equal(readDiaSession(profile, join(userDataPath, 'other')).value, null)
})

test('Dia discovery offers both accounts with their own current tabs, regardless of equal display names', t => {
  const { path, home } = disk(t)
  writeFileSync(path, JSON.stringify(source(container('Default', 'personal', [page('https://personal.test/current')]), container('Profile 1', 'work', [page('https://work.test/current')]))))
  const found = discoverBrowserProfiles({ homeDir: home, browsers: ['dia'] })
  assert.deepEqual(found.profiles.map(p => p.pendingTabsSnapshot?.tabs.map(t => t.url)), [['https://personal.test/current'], ['https://work.test/current']])
})
