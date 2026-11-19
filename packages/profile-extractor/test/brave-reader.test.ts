import assert from 'node:assert/strict'
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import test, { type TestContext } from 'node:test'

import {
  braveSafeStorageItems,
  discoverBraveProfiles,
  readBraveBookmarks,
  readBraveSession,
  resolveBraveUserDataRoots,
  validateBraveProfileSelection,
  type BraveDiscoveryFileSystem,
  type BraveRootOptions,
} from '../src/brave-reader.js'
import { marker, record, session, tab } from './chromium-reader-fixtures.js'

function fixture(t: TestContext) {
  const homeDir = mkdtempSync(join(tmpdir(), 'brave-reader-synthetic-'))
  t.after(() => rmSync(homeDir, { recursive: true, force: true }))
  const options: BraveRootOptions = { homeDir, platform: 'darwin' }
  const roots = resolveBraveUserDataRoots(options)
  const root = roots[0]!.userDataPath
  function file(path: string, content: string | Buffer = '{}') {
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, content)
  }
  function profile(name: string, userDataPath = root, marker = 'Preferences') {
    const path = join(userDataPath, name)
    file(join(path, marker))
    return path
  }
  function state(value: unknown, userDataPath = root) {
    file(join(userDataPath, 'Local State'), JSON.stringify(value))
  }
  return { homeDir, options, roots, root, file, profile, state }
}

test('Brave roots separate Stable, Beta, Nightly on macOS, Windows and Linux', () => {
  const mac = resolveBraveUserDataRoots({ platform: 'darwin', homeDir: '/synthetic/home' })
  assert.deepEqual(mac.map((root) => root.userDataPath), [
    '/synthetic/home/Library/Application Support/BraveSoftware/Brave-Browser',
    '/synthetic/home/Library/Application Support/BraveSoftware/Brave-Browser-Beta',
    '/synthetic/home/Library/Application Support/BraveSoftware/Brave-Browser-Nightly',
  ])
  assert.deepEqual(mac.map((root) => root.bundleId), ['com.brave.Browser', 'com.brave.Browser.beta', 'com.brave.Browser.nightly'])
  const windows = resolveBraveUserDataRoots({ platform: 'win32', homeDir: 'C:\\Fixture' })
  assert.deepEqual(windows.map((root) => root.userDataPath), ['Brave-Browser', 'Brave-Browser-Beta', 'Brave-Browser-Nightly']
    .map((name) => win32.join('C:\\Fixture', 'AppData', 'Local', 'BraveSoftware', name, 'User Data')))
  assert.equal(resolveBraveUserDataRoots({ platform: 'win32', localAppData: 'D:\\Fixture', channels: ['nightly'] })[0]?.userDataPath,
    'D:\\Fixture\\BraveSoftware\\Brave-Browser-Nightly\\User Data')
  assert.equal(resolveBraveUserDataRoots({ platform: 'linux', homeDir: '/fixture' })[1]?.userDataPath,
    '/fixture/.config/BraveSoftware/Brave-Browser-Beta')
  assert.equal(resolveBraveUserDataRoots({ platform: 'linux', homeDir: '/fixture', xdgConfigHome: '/config' })[0]?.userDataPath,
    '/config/BraveSoftware/Brave-Browser')
  assert.deepEqual(resolveBraveUserDataRoots({ platform: 'aix', homeDir: '/fixture' }), [])
})

test('Safe Storage metadata is vendor-first and never falls back to another channel or browser', () => {
  assert.deepEqual(braveSafeStorageItems('stable'), [{ service: 'Brave Safe Storage', account: 'Brave' }])
  assert.deepEqual(braveSafeStorageItems('beta'), [
    { service: 'Brave Safe Storage', account: 'Brave' },
    { service: 'Brave Beta Safe Storage', account: 'Brave Beta' },
  ])
  assert.deepEqual(braveSafeStorageItems('nightly')[1], { service: 'Brave Nightly Safe Storage', account: 'Brave Nightly' })
  const items = braveSafeStorageItems('stable')
  items[0]!.account = 'modified'
  assert.equal(braveSafeStorageItems('stable')[0]?.account, 'Brave')
})

test('Local State order is preserved; last_used annotates rather than reorders profiles', (t) => {
  const f = fixture(t)
  for (const name of ['Default', 'Profile 2', 'Profile 10', 'Named Account', 'Profile Work']) f.profile(name)
  f.state({ profile: {
    profiles_order: ['Profile 10', 'Default', 'Profile 10'], last_used: 'Profile 2',
    info_cache: {
      'Profile 2': { name: 'Same', user_name: 'one@example.test' },
      'Default': { name: 'Same', user_name: 'two@example.test' },
      'Named Account': { name: 'Custom' },
      'Profile 10': { name: 'Ten' },
    },
  } })
  const result = discoverBraveProfiles(f.options)
  assert.deepEqual(result.profiles.map((profile) => profile.sourceProfileId), ['Profile 10', 'Default', 'Named Account', 'Profile 2', 'Profile Work'])
  assert.deepEqual(result.profiles.filter((profile) => profile.isDefault).map((profile) => profile.sourceProfileId), ['Profile 2'])
  assert.equal(new Set(result.profiles.map((profile) => profile.id)).size, 5)
  assert.deepEqual(result.profiles.filter((profile) => profile.profileName === 'Same').map((profile) => profile.profileDetail), ['two@example.test', 'one@example.test'])
  assert.deepEqual(result.warnings, [])
})

test('all installed channels retain equal profile names and account names as distinct sources', (t) => {
  const f = fixture(t)
  for (const root of f.roots) {
    f.profile('Default', root.userDataPath)
    f.state({ profile: { info_cache: { Default: { name: 'Same', user_name: 'same@example.test' } } } }, root.userDataPath)
  }
  const result = discoverBraveProfiles(f.options)
  assert.deepEqual(result.profiles.map((profile) => profile.channel), ['stable', 'beta', 'nightly'])
  assert.equal(new Set(result.profiles.map((profile) => profile.id)).size, 3)
  assert.deepEqual(result.profiles.map((profile) => profile.browserName), ['Brave', 'Brave Beta', 'Brave Nightly'])
  assert.deepEqual(result.profiles.map(validateBraveProfileSelection), ['stable', 'beta', 'nightly'])
})

test('missing Local State uses only valid on-disk profiles, never empty Default or arbitrary folders', (t) => {
  const f = fixture(t)
  f.profile('Profile 2', f.root, 'AccountBookmarks')
  f.profile('Profile 10', f.root, 'Login Data For Account')
  f.profile('Unlisted Account')
  mkdirSync(join(f.root, 'Default'), { recursive: true })
  mkdirSync(join(f.root, 'Profile 99', 'Sessions'), { recursive: true })
  f.file(join(f.root, 'Profile 3', 'Sessions', 'Session_123'), Buffer.from('SNSS'))
  const result = discoverBraveProfiles(f.options)
  assert.deepEqual(result.profiles.map((profile) => profile.sourceProfileId), ['Profile 10', 'Profile 2', 'Profile 3'])
  assert.deepEqual(result.warnings, [])
})

for (const badState of ['{invalid', '[]', 'null', '{"profile":[]}', '{"profile":{"info_cache":[]}}']) {
  test(`malformed Local State ${badState} preserves valid fallback and diagnostics`, (t) => {
    const f = fixture(t)
    f.profile('Default')
    f.file(join(f.root, 'Local State'), badState)
    const result = discoverBraveProfiles(f.options)
    assert.equal(result.profiles.length, 1)
    assert.ok(result.warnings.some((warning) => warning.code === 'brave_local_state_unreadable'))
    assert.ok(result.profiles[0]?.warnings.some((warning) => warning.code === 'brave_local_state_unreadable'))
  })
}

test('invalid profile order and metadata are reported without dropping valid profiles', (t) => {
  const f = fixture(t)
  f.profile('Default')
  f.state({ profile: { profiles_order: [3, 'Default', null], info_cache: { Default: [] } } })
  const result = discoverBraveProfiles(f.options)
  assert.equal(result.profiles[0]?.sourceProfileId, 'Default')
  assert.ok(result.warnings.some((warning) => warning.code === 'brave_invalid_profile_order'))
  assert.ok(result.warnings.some((warning) => warning.code === 'brave_invalid_profile_metadata'))
})

test('stale indexed profiles report unavailable rather than substituting Default', (t) => {
  const f = fixture(t)
  f.profile('Default')
  f.state({ profile: { profiles_order: ['Profile 404'], last_used: 'Profile 404', info_cache: { 'Profile 404': { name: 'Missing account' } } } })
  const result = discoverBraveProfiles(f.options)
  assert.equal(result.profiles.length, 1)
  assert.equal(result.profiles[0]?.sourceProfileId, 'Default')
  assert.equal(result.profiles[0]?.isDefault, false)
  assert.ok(result.warnings.some((warning) => warning.code === 'brave_profile_unavailable' && warning.path === join(f.root, 'Profile 404')))
})

test('unsafe profile identifiers and guest/system profiles cannot escape into another account', (t) => {
  const f = fixture(t)
  f.profile('Default')
  const identifiers = ['../Elsewhere', '/tmp/escape', 'C:\\Users\\someone', '.', '..', 'Profile 1/child', 'Guest Profile', 'System Profile', 'bad\0name']
  f.state({ profile: { profiles_order: [...identifiers, 'Default'] } })
  const result = discoverBraveProfiles(f.options)
  assert.deepEqual(result.profiles.map((profile) => profile.sourceProfileId), ['Default'])
  assert.equal(result.warnings.filter((warning) => warning.code === 'brave_invalid_profile_id').length, identifiers.length)
})

test('profile, root, and Local State symlinks are rejected and diagnosed', (t) => {
  const f = fixture(t)
  f.profile('Default')
  symlinkSync(join(f.root, 'Default'), join(f.root, 'Profile 1'), 'dir')
  symlinkSync(f.root, f.roots[1]!.userDataPath, 'dir')
  f.file(join(f.homeDir, 'Elsewhere State'), '{"profile":{"info_cache":{"Default":{"name":"Wrong account"}}}}')
  symlinkSync(join(f.homeDir, 'Elsewhere State'), join(f.root, 'Local State'))
  const result = discoverBraveProfiles(f.options)
  assert.equal(result.profiles.length, 1)
  assert.equal(result.profiles[0]?.profileName, 'Default')
  assert.equal(result.warnings.filter((warning) => warning.code === 'brave_unsafe_path').length, 3)
})

test('permission failure in one channel is explicit while another channel remains discoverable', (t) => {
  const f = fixture(t)
  f.profile('Default')
  f.profile('Default', f.roots[1]!.userDataPath)
  const fileSystem: BraveDiscoveryFileSystem = {
    kind(path) {
      if (path === f.root) throw Object.assign(new Error('synthetic permission denial'), { code: 'EACCES' })
      const stat = lstatSync(path)
      return stat.isSymbolicLink() ? 'symlink' : stat.isDirectory() ? 'directory' : 'file'
    },
    readDirectory: (path) => readdirSync(path),
    readText: (path) => readFileSync(path, 'utf8'),
  }
  const result = discoverBraveProfiles({ ...f.options, fileSystem })
  assert.deepEqual(result.profiles.map((profile) => profile.channel), ['beta'])
  assert.ok(result.warnings.some((warning) => warning.path === f.root && warning.code === 'brave_browser_data_access_required' && warning.requiresUserConsent))
})

test('discovery reads only Local State, never sessions, preferences, databases, or credentials', (t) => {
  const f = fixture(t)
  f.profile('Default')
  f.state({ profile: { info_cache: { Default: { name: 'Fixture' } } } })
  for (const name of ['Login Data', 'Login Data For Account', 'Web Data', 'Network/Cookies', 'History', 'Bookmarks', 'Sessions/Session_1']) {
    f.file(join(f.root, 'Default', name), 'not read during discovery')
  }
  const reads: string[] = []
  const fileSystem: BraveDiscoveryFileSystem = {
    kind(path) { const stat = lstatSync(path); return stat.isDirectory() ? 'directory' : 'file' },
    readDirectory: (path) => readdirSync(path),
    readText(path) { reads.push(path); assert.equal(path, join(f.root, 'Local State')); return readFileSync(path, 'utf8') },
  }
  const result = discoverBraveProfiles({ ...f.options, fileSystem })
  assert.deepEqual(reads, [join(f.root, 'Local State')])
  for (const surface of ['cookies', 'passwords', 'creditCards']) {
    assert.ok(result.profiles[0]?.availability.some((entry) => entry.surface === surface && entry.available && entry.requiresUserConsent))
  }
})

test('disappeared exact selection fails rather than falling back to a same-name account or channel', (t) => {
  const f = fixture(t)
  f.profile('Default')
  const path = f.profile('Profile 1')
  f.profile('Profile 1', f.roots[1]!.userDataPath)
  const selected = discoverBraveProfiles(f.options).profiles.find((profile) => profile.profilePath === path)!
  rmSync(path, { recursive: true })
  assert.throws(() => validateBraveProfileSelection(selected))
  assert.equal(readBraveSession(selected).status, 'error')
  assert.equal(readBraveBookmarks(selected).status, 'error')
  assert.ok(readBraveSession(selected).warnings.some((warning) => warning.code === 'brave_profile_selection_invalid'))
})

test('selection validation rejects wrong browser, root, id, channel and source directory', (t) => {
  const f = fixture(t)
  f.profile('Default')
  const selected = discoverBraveProfiles(f.options).profiles[0]!
  assert.throws(() => validateBraveProfileSelection({ ...selected, browser: 'chrome' }))
  assert.throws(() => validateBraveProfileSelection({ ...selected, userDataPath: f.homeDir }))
  assert.throws(() => validateBraveProfileSelection({ ...selected, id: 'same-name-profile' }))
  assert.throws(() => validateBraveProfileSelection(Object.assign({}, selected, { channel: 'nightly' })))
  assert.throws(() => validateBraveProfileSelection(Object.assign({}, selected, { sourceProfileId: 'Profile 2' })))
})

test('Brave bookmark reader delegates to Chromium while preserving duplicate URLs, ids and order', (t) => {
  const f = fixture(t)
  f.profile('Default')
  const selected = discoverBraveProfiles(f.options).profiles[0]!
  for (const store of ['Bookmarks', 'AccountBookmarks']) {
    f.file(join(selected.profilePath, store), JSON.stringify({ roots: { bookmark_bar: {
      type: 'folder', id: '0', name: 'Same folder', children: [
        { type: 'url', id: '1', name: `${store} First`, url: 'https://same.example.test' },
        { type: 'url', id: '2', name: `${store} Second`, url: 'https://same.example.test' },
      ],
    } } }))
  }
  const result = readBraveBookmarks(selected)
  assert.equal(result.status, 'complete')
  assert.equal(result.value.length, 2)
  const leaves = result.value.flatMap((node) => node.type === 'folder' ? node.children : [node])
  assert.equal(leaves.length, 4)
  assert.equal(new Set(leaves.map((node) => node.id)).size, 4)
  assert.deepEqual(leaves.map((node) => node.title), ['Bookmarks First', 'Bookmarks Second', 'AccountBookmarks First', 'AccountBookmarks Second'])
})

test('corrupt and unsupported source formats retain shared Chromium warnings with Brave ownership', (t) => {
  const f = fixture(t)
  f.profile('Default')
  const selected = discoverBraveProfiles(f.options).profiles[0]!
  f.file(join(selected.profilePath, 'Bookmarks'), 'invalid bookmarks')
  f.file(join(selected.profilePath, 'Sessions', 'Session_1'), Buffer.from('SNSS\xff\xff\xff\xff', 'binary'))
  for (const result of [readBraveBookmarks(selected), readBraveSession(selected)]) {
    assert.notEqual(result.status, 'complete')
    assert.ok(result.warnings.length > 0)
    assert.ok(result.warnings.every((warning) => warning.browser === 'brave'))
  }
})

test('encrypted-only Brave sessions are discoverable and locked without an explicitly supplied decryptor', (t) => {
  const f = fixture(t)
  const commands = [...tab(7), ...tab(8, 10, 1), marker()]
  const path = join(f.root, 'Default', 'Sessions_Encrypted', 'Session_10')
  f.file(path, session(commands.map(() => Buffer.from('synthetic encrypted record')), 5))
  const selected = discoverBraveProfiles(f.options).profiles[0]!
  assert.ok(selected.availability.some((entry) => entry.surface === 'tabs' && entry.available && entry.requiresUserConsent))
  const locked = readBraveSession(selected)
  assert.equal(locked.status, 'locked')
  assert.ok(locked.warnings.some((warning) => warning.requiresUserConsent))
  const requested: number[] = []
  const unlocked = readBraveSession(selected, { decryptRecord(_ciphertext, context) {
    assert.equal(context.sourcePath, path)
    requested.push(context.recordIndex)
    return commands[context.recordIndex]!
  } })
  assert.equal(unlocked.status, 'complete')
  assert.equal(unlocked.value?.tabs.length, 2)
  assert.equal(requested.length, commands.length)
})

test('Brave session delegation preserves duplicate URLs and identities across every channel', (t) => {
  const f = fixture(t)
  for (const root of f.roots) {
    f.file(join(root.userDataPath, 'Default', 'Sessions', 'Session_10'), session([...tab(2), ...tab(1, 10, 1), marker()]))
  }
  const results = discoverBraveProfiles(f.options).profiles.map((profile) => readBraveSession(profile))
  assert.ok(results.every((result) => result.status === 'complete'))
  const tabs = results.flatMap((result) => result.value?.tabs ?? [])
  assert.equal(tabs.length, 6)
  assert.equal(new Set(tabs.map((tab) => tab.sourceId)).size, 6)
  assert.equal(new Set(tabs.map((tab) => tab.url)).size, 1)
  assert.deepEqual(tabs.map((tab) => tab.title), ['Tab 2', 'Tab 1', 'Tab 2', 'Tab 1', 'Tab 2', 'Tab 1'])
})

test('recoverable newer partial Brave session is not replaced by an older snapshot', (t) => {
  const f = fixture(t)
  f.file(join(f.root, 'Default', 'Sessions', 'Session_1'), session([...tab(1, 10, 0, 'https://old.example.test'), marker()]))
  f.file(join(f.root, 'Default', 'Sessions', 'Session_2'), session([...tab(2, 10, 0, 'https://new.example.test'), record(254), marker()]))
  const selected = discoverBraveProfiles(f.options).profiles[0]!
  const read = readBraveSession(selected)
  assert.equal(read.status, 'partial')
  assert.deepEqual(read.value?.tabs.map((tab) => tab.url), ['https://new.example.test'])
  assert.ok(read.warnings.length > 0)
})

test('TabRestore-only data and missing stores never produce empty-success without a warning', (t) => {
  const f = fixture(t)
  f.file(join(f.root, 'Default', 'Sessions', 'Tabs_1'), Buffer.from('synthetic unsupported dialect'))
  const discovery = discoverBraveProfiles(f.options)
  assert.ok(discovery.warnings.some((warning) => warning.code === 'brave_tab_restore_unsupported'))
  const selected = discovery.profiles[0]!
  const read = readBraveSession(selected)
  assert.notEqual(read.status, 'complete')
  assert.ok(read.warnings.length > 0)
  const bookmarks = readBraveBookmarks(selected)
  assert.equal(bookmarks.status, 'missing')
  assert.ok(bookmarks.warnings.some((warning) => warning.code === 'brave_bookmarks_missing'))
})

test('invalid account labels and unsupported discovery platforms are explicit', (t) => {
  const f = fixture(t)
  f.profile('Default')
  f.state({ profile: { info_cache: { Default: { name: 4, user_name: [] } }, last_used: 2 } })
  const result = discoverBraveProfiles(f.options)
  assert.equal(result.profiles[0]?.profileName, 'Default')
  assert.equal(result.profiles[0]?.profileDetail, undefined)
  assert.ok(result.warnings.some((warning) => warning.code === 'brave_invalid_profile_metadata'))
  assert.ok(result.warnings.some((warning) => warning.code === 'brave_invalid_last_used'))
  assert.ok(discoverBraveProfiles({ ...f.options, platform: 'aix' }).warnings.some((warning) => warning.code === 'brave_platform_unsupported'))
})

test('a profile replaced by a link after discovery cannot import another account', (t) => {
  const f = fixture(t)
  const path = f.profile('Default')
  const other = f.profile('Profile 1')
  const selected = discoverBraveProfiles(f.options).profiles.find((profile) => profile.profilePath === path)!
  rmSync(path, { recursive: true })
  symlinkSync(other, path, 'dir')
  assert.equal(readBraveSession(selected).status, 'error')
  assert.equal(readBraveBookmarks(selected).status, 'error')
})

test('Local State access denial is reported while filesystem fallback keeps the exact profiles', (t) => {
  const f = fixture(t)
  f.profile('Profile 1')
  f.state({ profile: { info_cache: { 'Profile 1': { name: 'Not read' } } } })
  const result = discoverBraveProfiles({ ...f.options, fileSystem: {
    kind(path) { const stat = lstatSync(path); return stat.isDirectory() ? 'directory' : 'file' },
    readDirectory: (path) => readdirSync(path),
    readText() { throw Object.assign(new Error('synthetic denial'), { code: 'EPERM' }) },
  } })
  assert.equal(result.profiles[0]?.profileName, 'Profile 1')
  assert.ok(result.warnings.some((warning) => warning.code === 'brave_browser_data_access_required'))
  assert.ok(result.profiles[0]?.warnings.some((warning) => warning.permission === 'browserData'))
})

test('unsupported Windows channel-root symlink cannot masquerade as another channel', (t) => {
  const f = fixture(t)
  const channel = join(f.homeDir, 'BraveSoftware', 'Brave-Browser')
  const beta = join(f.homeDir, 'BraveSoftware', 'Brave-Browser-Beta')
  f.file(join(beta, 'User Data', 'Default', 'Preferences'))
  symlinkSync(beta, channel, 'dir')
  const userDataPath = join(channel, 'User Data')
  const profilePath = join(userDataPath, 'Default')
  const selected = {
    id: `brave:${profilePath}`, browser: 'brave' as const, browserName: 'Brave', profileName: 'Default',
    profilePath, userDataPath, supportedSurfaces: [], availability: [], warnings: [],
  }
  assert.equal(readBraveSession(selected).status, 'error')
  assert.equal(readBraveBookmarks(selected).status, 'error')
})
