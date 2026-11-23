import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { deleteProfileAndSpaces, type ProfileDeletionHost } from '../../src/main/features/profiles/profile-deletion'
import { SpaceRegistry } from '../../src/main/features/profiles/registry/space-registry'
import type { BrowserShellProfileRecord } from '../../src/shared/profiles/contracts'

// Preserve a runnable regression for the original Settings transaction, not a
// reimplementation of its policy. Dependencies are isolated in-memory records.
const main = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
const file = ts.createSourceFile('index.ts', main, ts.ScriptTarget.Latest, true)
const deletion = file.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'deleteProfileFromSettings')!

test('profile deletion never invokes surface-wide close on the profile window', () => {
  assert.doesNotMatch(deletion.getText(file), /deletedWindow\?\.close\(\)/)
})

test('baseline regression: all dependent Spaces are removed before publishing profile deletion', async () => {
  let profiles = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]
  let spaces = [{ id: 'a1', profileId: 'a' }, { id: 'a2', profileId: 'a' }, { id: 'b1', profileId: 'b' }]
  const forgotten: string[] = []
  const context = {
    deleteProfileAndSpaces, deletingProfileId: null, deletingSpaceIds: new Set(),
    readTabSessionProfile: () => null, refreshNativeProfileSpaces() {},
    getSpaceDownloadSettings: () => ({ set() {} }),
    profileRegistry: { listProfiles: () => profiles, getProfile: (id: string) => profiles.find(p => p.id === id),
      removeProfile: (id: string) => { const p = profiles.find(p => p.id === id); profiles = profiles.filter(p => p.id !== id); return p } },
    spaceRegistry: { list: () => spaces, removeProfileSpaces: (id: string) => { spaces = spaces.filter(space => space.profileId !== id) } },
    profileWindowManager: { getWindowForProfile: () => null, getWindowsForProfile: () => [] },
    openProfileWindow() {}, refreshApplicationMenu() {}, refreshSettingsWindow() {}, broadcastProfilesUpdated() {},
    forgetDeletedProfileImports(profile: { id: string }) { forgotten.push(profile.id) },
  }
  vm.createContext(context)
  vm.runInContext(ts.transpileModule(deletion.getText(file), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  await (context as typeof context & { deleteProfileFromSettings(id: string): Promise<unknown> }).deleteProfileFromSettings('a')
  assert.deepEqual(spaces.map(space => space.id), ['b1'])
  assert.deepEqual(forgotten, ['a'], 'the importer forgets a deleted Profile, once it is really gone')
})

function fixture(count: number, spacesPerProfile = 2, active = 'p0', surfaces = 1) {
  let profiles = Array.from({ length: count }, (_, i) => ({ id: `p${i}`, name: `Profile ${i}` }))
  let spaces = profiles.flatMap(profile => Array.from({ length: spacesPerProfile }, (_, i) => ({ id: `${profile.id}s${i}`, profileId: profile.id })))
  const windows = spaces.flatMap(space => Array.from({ length: surfaces }, (_, surface) => ({ id: `${surface}:${space.id}`, surface, profileId: space.profileId, closed: false })))
  const selections = Array.from({ length: surfaces }, () => active)
  const events: string[] = []
  let locked = false
  const host: ProfileDeletionHost<typeof windows[number]> = {
    profiles: () => profiles, spaces: () => spaces,
    begin: () => {
      if (locked) throw Error('Deletion in progress')
      locked = true; events.push('begin')
      return () => { locked = false; events.push('release') }
    },
    createFallback: profile => { const space = { id: 'fallback', profileId: profile.id }; spaces.push(space); events.push('create'); return space },
    prepareFallback: async (id, space) => { events.push('prepare'); for (let i = 0; i < selections.length; i++) if (selections[i] === id) selections[i] = space.profileId },
    windows: id => windows.filter(window => window.profileId === id && !window.closed),
    closeMember: async window => {
      assert.notEqual(selections[window.surface], window.profileId, 'a surviving Space must be selected before close')
      window.closed = true; events.push(`close:${window.id}`); return true
    },
    removeSpaces: (id, expected) => {
      assert.ok(windows.filter(window => window.profileId === id).every(window => window.closed))
      assert.deepEqual(spaces.filter(space => space.profileId === id).map(space => space.id).sort(), [...expected])
      spaces = spaces.filter(space => space.profileId !== id); events.push('spaces')
    },
    removeProfile: id => { assert.ok(!spaces.some(space => space.profileId === id)); profiles = profiles.filter(profile => profile.id !== id); events.push('profile') },
    cleanup: () => { events.push('cleanup') },
  }
  return { host, events, windows, selections, get locked() { return locked },
    setProfiles(value: typeof profiles) { profiles = value }, setSpaces(value: typeof spaces) { spaces = value } }
}

for (const count of [2, 4]) for (const spaces of [1, 2, 4]) for (const surfaces of [1, 2]) for (const active of ['p0', 'p1']) {
  test(`${count} profiles / ${spaces} spaces each / ${surfaces} surfaces / ${active === 'p0' ? 'active' : 'inactive'} deletion`, async () => {
    const f = fixture(count, spaces, active, surfaces)
    const result = await deleteProfileAndSpaces('p0', f.host)
    assert.equal(result, 'p1')
    assert.equal(f.host.profiles().length, count - 1)
    assert.equal(f.host.spaces().length, (count - 1) * spaces)
    assert.ok(f.windows.filter(window => window.profileId !== 'p0').every(window => !window.closed))
    assert.ok(f.selections.every(selection => selection === 'p1'))
    assert.deepEqual(f.events.slice(-4), ['spaces', 'cleanup', 'profile', 'release'])
    assert.equal(f.locked, false)
  })
}

test('last Profile is rejected before any work, even with multiple Spaces', async () => {
  const f = fixture(1, 4)
  await assert.rejects(deleteProfileAndSpaces('p0', f.host), /At least one profile/)
  assert.deepEqual(f.events, [])
})

test('a new member arriving during native close aborts before deleting catalogs', async () => {
  const f = fixture(2)
  const close = f.host.closeMember
  let added = false
  f.host.closeMember = async window => {
    const accepted = await close(window)
    if (!added) {
      added = true
      f.windows.push({ id: 'late:p0s0', surface: 0, profileId: 'p0', closed: false })
    }
    return accepted
  }
  await assert.rejects(deleteProfileAndSpaces('p0', f.host), /windows changed/i)
  assert.equal(f.host.profiles().length, 2)
  assert.equal(f.host.spaces().length, 4)
  assert.equal(f.locked, false)
})

test('dormant session cleanup runs while its Profile storage is still resolvable', async () => {
  const f = fixture(2)
  let removed = false
  f.host.cleanup = id => {
    assert.ok(f.host.profiles().some(profile => profile.id === id), 'Session store resolves its path through the Profile registry')
    removed = true
  }
  await deleteProfileAndSpaces('p0', f.host)
  assert.equal(removed, true)
})

test('retiring Profile cannot create a native window while deletion yields', () => {
  const declaration = file.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'createAndRegisterManagedWindow')!
  let reachedBrowser = false
  const context = {
    deletingProfileId: 'p0', resolveProfileId: () => 'p0',
    BrowserWindow: { getFocusedWindow() { reachedBrowser = true; throw Error('reached browser creation') } },
  }
  vm.createContext(context)
  vm.runInContext(ts.transpileModule(declaration.getText(file), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  assert.throws(() => (context as typeof context & { createAndRegisterManagedWindow(): unknown }).createAndRegisterManagedWindow(), /Profile is being deleted/)
  assert.equal(reachedBrowser, false)
  context.deletingProfileId = 'other'
  assert.throws(() => (context as typeof context & { createAndRegisterManagedWindow(): unknown }).createAndRegisterManagedWindow(), /reached browser creation/)
  assert.equal(reachedBrowser, true, 'Other Profiles are not blocked')
})

test('Dock and application menu ignore a retiring Profile without throwing through AppKit', () => {
  const declaration = file.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'refreshApplicationMenu')!
  let callback: ts.Expression | undefined
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node) && node.name.getText(file) === 'createWindow') callback = node.initializer
    ts.forEachChild(node, visit)
  }
  visit(declaration)
  assert.ok(callback)
  const created: string[] = []
  const context = { deletingProfileId: 'p0', resolveProfileId: (id?: string) => id ?? 'p0',
    createAndRegisterManagedWindow: ({ profileId }: { profileId: string }) => { created.push(profileId) } }
  const create = vm.runInNewContext(ts.transpileModule(`(${callback.getText(file)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  create('p0'); create()
  assert.deepEqual(created, [])
  create('p1')
  assert.deepEqual(created, ['p1'])
})

test('a remaining Profile with no Space receives a usable fallback', async () => {
  const f = fixture(2)
  f.setSpaces(f.host.spaces().filter(space => space.profileId === 'p0'))
  assert.equal(await deleteProfileAndSpaces('p0', f.host), 'p1')
  assert.deepEqual(f.host.spaces(), [{ id: 'fallback', profileId: 'p1' }])
})

test('an unload veto preserves both catalogs and releases the transaction lock', async () => {
  const f = fixture(2)
  const before = structuredClone({ profiles: f.host.profiles(), spaces: f.host.spaces() })
  f.host.closeMember = async () => false
  assert.equal(await deleteProfileAndSpaces('p0', f.host), 'p0')
  assert.deepEqual({ profiles: f.host.profiles(), spaces: f.host.spaces() }, before)
  assert.equal(f.events.includes('profile'), false)
  assert.equal(f.locked, false)
})

test('stale confirmation cannot delete the last Profile after asynchronous preparation', async () => {
  const f = fixture(2)
  f.host.prepareFallback = async () => { f.setProfiles([{ id: 'p0', name: 'Only' }]) }
  await assert.rejects(deleteProfileAndSpaces('p0', f.host), /At least one profile/)
  assert.equal(f.events.includes('spaces'), false)
  assert.equal(f.locked, false)
})

test('changed dependent Spaces abort rather than deleting unreviewed data', async () => {
  const f = fixture(2)
  f.host.prepareFallback = async () => { f.setSpaces([...f.host.spaces(), { id: 'new', profileId: 'p0' }]) }
  await assert.rejects(deleteProfileAndSpaces('p0', f.host), /Spaces changed/)
  assert.equal(f.events.includes('profile'), false)
  assert.equal(f.locked, false)
})

test('overlapping deletion is rejected and fallback preparation failure does not mutate catalogs', async () => {
  const f = fixture(2)
  let release!: () => void
  f.host.prepareFallback = () => new Promise(resolve => { release = resolve })
  const first = deleteProfileAndSpaces('p0', f.host)
  await assert.rejects(deleteProfileAndSpaces('p1', f.host), /in progress/)
  f.host.closeMember = async () => false
  release(); await first
  assert.equal(f.host.profiles().length, 2)
  f.host.prepareFallback = async () => { throw Error('could not prepare native surface') }
  await assert.rejects(deleteProfileAndSpaces('p0', f.host), /could not prepare/)
  assert.equal(f.locked, false)
})

test('Space catalog removes a Profile atomically, rejects stale sets and keeps a surviving Space', () => {
  const profiles = ['a', 'b'].map(id => ({ id, name: id, createdAtMs: 1, partition: id }) as BrowserShellProfileRecord)
  const spaces = ['a1', 'a2', 'b1'].map(id => ({ id, profileId: id[0], name: id, color: 'graphite', createdAtMs: 1 }))
  let writes = 0
  const registry = new SpaceRegistry({ profiles: () => profiles, load: () => ({ version: 1, spaces }), save: () => { writes++ } })
  assert.throws(() => registry.removeProfileSpaces('a', ['a1']), /Spaces changed/)
  assert.equal(writes, 0)
  registry.removeProfileSpaces('a', ['a1', 'a2'])
  assert.equal(writes, 1)
  assert.deepEqual(registry.list().map(space => space.id), ['b1'])
  assert.throws(() => registry.removeProfileSpaces('b', ['b1']), /at least one Space/)
  const failed = new SpaceRegistry({ profiles: () => profiles, load: () => ({ version: 1, spaces }), save: () => { throw Error('disk full') } })
  assert.throws(() => failed.removeProfileSpaces('a', ['a1', 'a2']), /disk full/)
  assert.deepEqual(failed.list().map(space => space.id), ['a1', 'a2', 'b1'])
})

test('native confirmation warns about dependent Spaces and cancel emits no deletion', () => {
  const sheets = readFileSync(new URL('../../native/macos-settings/src/controllers/render_fallback_about_factories.inc.mm', import.meta.url), 'utf8')
  const actions = readFileSync(new URL('../../native/macos-settings/src/controllers/actions.inc.mm', import.meta.url), 'utf8')
  const cancel = actions.slice(actions.indexOf('- (void)cancelProfileSheet:'), actions.indexOf('- (void)confirmCreateProfileSheet:'))
  assert.match(sheets, /profileItem\[@"spaceNames"\]/)
  assert.match(sheets, /Radius will stay open in a remaining Profile and Space/)
  assert.doesNotMatch(cancel, /EmitActionPayload|delete-profile/)
  assert.match(sheets, /items.count <= 1\) return/)
})
