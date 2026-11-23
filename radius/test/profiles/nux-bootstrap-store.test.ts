import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { NuxBootstrapStore, recoverNuxBootstrapProfile, type BootstrapRecoveryDeps } from '../../src/main/features/nux/nux-bootstrap-store'
import { SpaceRegistry, type SpaceStoreData } from '../../src/main/features/profiles/registry/space-registry'
import type { BrowserShellProfileRecord } from '../../src/shared/profiles/contracts'
import type { BrowserShellProfileTabSessionSnapshot } from '../../src/shared/tabs/tab-session'
import { metadataWithRadiusCoreSurfaceInstance } from '../../src/shared/radius-core-surfaces/surface-metadata'

function fixture(t: test.TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'radius-bootstrap-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'nux-bootstrap-profile.json')
  const owner: BrowserShellProfileRecord = { id: 'default', createdAtMs: 100, name: 'Default', avatar: '', partition: 'persist:profile-default' }
  const imported: BrowserShellProfileRecord = { id: 'imported', createdAtMs: 200, name: 'Imported', avatar: '', partition: 'persist:imported' }
  const profiles = new Map([owner, imported].map(profile => [profile.id, profile]))
  let catalog: SpaceStoreData = { version: 1, spaces: [owner, imported].map(profile => ({ id: profile.id,
    profileId: profile.id, name: profile.name, color: 'blue', createdAtMs: profile.createdAtMs })) }
  const makeSpaces = () => new SpaceRegistry({ profiles: () => [...profiles.values()], load: () => catalog,
    save: next => { catalog = structuredClone(next) } })
  let spaces = makeSpaces()
  let sessions: BrowserShellProfileTabSessionSnapshot | null = { version: 3, windows: [{ id: 'host', updatedAt: 1,
    groups: [], tabs: [{ id: 'newtab', url: 'radius://chat/',
      metadata: metadataWithRadiusCoreSurfaceInstance({ radius: { tabExtras: { profileId: owner.id } } }, 'radius://chat/'),
      navigationHistory: { activeIndex: 0, entries: [{ url: 'radius://chat/' }] },
    }] }] }
  let defaultId = owner.id
  const calls: string[] = []
  const deps: BootstrapRecoveryDeps = {
    profile: id => profiles.get(id) ?? null,
    spaces: () => spaces.snapshotForImport(), sessions: () => sessions,
    canClose: () => true, close: async () => { calls.push('close'); return true },
    selectDefault: id => { calls.push('select'); defaultId = id },
    removeProfile: id => { calls.push('profile'); profiles.delete(id) },
    removeSpace: id => { calls.push('space'); spaces.removeImportEntries([id], space => space.profileId === id) },
  }
  const store = new NuxBootstrapStore(path)
  return { directory, path, store, owner, imported, profiles, deps, calls, spaces: () => spaces, defaultId: () => defaultId,
    sessions: (value: typeof sessions) => { sessions = value }, restart: () => { spaces = makeSpaces(); return new NuxBootstrapStore(path) },
    prepare: () => { store.own(owner); store.imported([imported]); store.complete() } }
}

test('ownership and imported identities survive a restart midway through NUX', async t => {
  const f = fixture(t)
  f.store.own(f.owner)
  f.store.imported([f.imported])
  let store = f.restart()
  assert.deepEqual(store.read()?.owner, { id: 'default', createdAtMs: 100 })
  assert.equal(await recoverNuxBootstrapProfile(store, 'imported', f.deps), 'none')
  assert.deepEqual(f.calls, [])
  store.complete()
  store = f.restart()
  assert.equal(await recoverNuxBootstrapProfile(store, 'imported', f.deps), 'retired')
  assert.deepEqual(f.calls, ['close', 'select', 'profile', 'space'])
  assert.equal(f.defaultId(), 'imported')
  assert.deepEqual([...f.profiles.keys()], ['imported'])
  assert.deepEqual(f.spaces().list().map(space => space.id), ['imported'])
  assert.equal(store.read(), null)
  assert.equal(await recoverNuxBootstrapProfile(f.restart(), 'imported', f.deps), 'none')
})

test('an interrupted catalog cleanup resumes from durable intent and removes the orphan', async t => {
  const f = fixture(t); f.prepare()
  const removeSpace = f.deps.removeSpace
  f.deps.removeSpace = () => { throw new Error('disk full') }
  await assert.rejects(recoverNuxBootstrapProfile(f.store, 'imported', f.deps), /disk full/)
  assert.equal(f.profiles.has('default'), false)
  assert.equal(f.store.read()?.retiring, true)
  assert.ok(f.spaces().snapshotForImport().some(space => space.id === 'default'))
  f.deps.removeSpace = removeSpace
  assert.equal(await recoverNuxBootstrapProfile(f.restart(), 'imported', f.deps), 'retired')
  assert.deepEqual(f.spaces().snapshotForImport().map(space => space.id), ['imported'])
  assert.equal(f.store.read(), null)
})

test('a profile write failure keeps durable cleanup intent for the next launch', async t => {
  const f = fixture(t); f.prepare()
  const remove = f.deps.removeProfile
  f.deps.removeProfile = () => { throw new Error('write failed') }
  await assert.rejects(recoverNuxBootstrapProfile(f.store, 'imported', f.deps), /write failed/)
  assert.ok(f.profiles.has('default'))
  f.deps.removeProfile = remove
  assert.equal(await recoverNuxBootstrapProfile(f.restart(), 'imported', f.deps), 'retired')
})

test('a close veto retains ownership and retries without changing either catalog', async t => {
  const f = fixture(t); f.prepare()
  f.deps.close = async () => false
  assert.equal(await recoverNuxBootstrapProfile(f.store, 'imported', f.deps), 'retained')
  assert.equal(f.store.read()?.retiring, false)
  assert.equal(f.profiles.size, 2)
  assert.equal(f.spaces().list().length, 2)
  f.deps.close = async () => true
  assert.equal(await recoverNuxBootstrapProfile(f.restart(), 'imported', f.deps), 'retired')
})

test('Start Fresh releases ownership and keeps the intentional Default profile', async t => {
  const f = fixture(t)
  f.store.own(f.owner); f.store.complete()
  assert.equal(await recoverNuxBootstrapProfile(f.restart(), 'imported', f.deps), 'none')
  assert.ok(f.profiles.has('default'))
  assert.deepEqual(f.calls, [])
})

test('no ownership is inferred from old profiles, missing markers, or malformed markers', async t => {
  const f = fixture(t)
  assert.equal(await recoverNuxBootstrapProfile(f.store, 'imported', f.deps), 'none')
  for (const value of ['{}', '{', JSON.stringify({ version: 1, owner: { id: 'default', createdAtMs: 0 }, imports: [], completed: true, retiring: true })]) {
    writeFileSync(f.path, value)
    await assert.rejects(recoverNuxBootstrapProfile(f.restart(), 'imported', f.deps))
  }
  assert.deepEqual(f.calls, [])
  assert.equal(f.profiles.size, 2)
})

for (const scenario of ['renamed', 'tabs', 'groups', 'customized-space', 'recreated-owner', 'recreated-import', 'missing-import', 'extra-window', 'unreadable-session', 'new-content-during-close']) {
  test(`recovery preserves data: ${scenario}`, async t => {
    const f = fixture(t); f.prepare()
    if (scenario === 'renamed') f.owner.name = 'My profile'
    if (scenario === 'tabs') f.sessions({ version: 3, windows: [{ id: 'host', updatedAt: 1, groups: [], tabs: [{ id: 'real', url: 'https://example.test/' }] }] })
    if (scenario === 'groups') f.sessions({ version: 3, windows: [{ id: 'host', updatedAt: 1,
      groups: [{ id: 'g', name: 'Work', collapsed: false, createdAt: 1, tabIds: [] }], tabs: [] }] })
    if (scenario === 'customized-space') f.spaces().update('default', { icon: '🧪' })
    if (scenario === 'recreated-owner') f.owner.createdAtMs++
    if (scenario === 'recreated-import') f.imported.createdAtMs++
    if (scenario === 'missing-import') f.profiles.delete('imported')
    if (scenario === 'extra-window') f.deps.canClose = () => false
    if (scenario === 'unreadable-session') f.deps.sessions = () => { throw new Error('native session unavailable') }
    if (scenario === 'new-content-during-close') f.deps.close = async () => { f.owner.name = 'Edited during close'; return true }
    if (scenario === 'unreadable-session') await assert.rejects(recoverNuxBootstrapProfile(f.restart(), 'imported', f.deps))
    else assert.equal(await recoverNuxBootstrapProfile(f.restart(), 'imported', f.deps), 'retained')
    assert.ok(f.profiles.has('default'))
    assert.ok(f.spaces().snapshotForImport().some(space => space.id === 'default'))
    assert.ok(f.store.read())
  })
}

test('partial cleanup never removes a recreated profile or a changed orphan space', async t => {
  const f = fixture(t); f.prepare()
  f.store.write({ ...f.store.read()!, retiring: true })
  f.spaces().update('default', { name: 'Changed' })
  f.profiles.delete('default')
  assert.equal(await recoverNuxBootstrapProfile(f.restart(), 'imported', f.deps), 'retained')
  assert.ok(f.store.read())
})

test('an owned profile with no Space can retire without synthesizing an extra Space', async t => {
  const f = fixture(t); f.prepare()
  f.spaces().removeImportEntries(['default'], () => true)
  assert.equal(await recoverNuxBootstrapProfile(f.restart(), 'imported', f.deps), 'retired')
  assert.deepEqual(f.spaces().list().map(space => space.id), ['imported'])
})

// Exercise the actual main-process window/registry adapter as well as the helper.
const ts: typeof import('typescript') = createRequire(import.meta.url)('typescript')
const main = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
const mainRecovery = ts.transpileModule(main.slice(main.indexOf('function nativeNuxBootstrapStore()'),
  main.indexOf('function nativeNuxAppearanceSpaces()')) + '\nexports.retire = retireCompletedNuxBootstrapProfile', {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText

for (const scenario of ['handoff', 'restart', 'extra-window', 'veto', 'switched-back']) {
  test(`actual main-process cleanup adapter: ${scenario}`, async t => {
    const f = fixture(t); f.prepare()
    const host = { id: 100, profileId: '', destroyed: false, isDestroyed() { return this.destroyed } }
    const bootstrap = { ...host, id: 1, profileId: 'default' }
    const imported = { id: 2, profileId: 'imported', destroyed: false, isDestroyed() { return this.destroyed } }
    const windows = scenario === 'restart' ? [] : [host, bootstrap, imported]
    if (scenario === 'extra-window') windows.push({ ...bootstrap, id: 3 })
    const deletingSpaceIds = new Set()
    const events: string[] = []
    const exports = {} as { retire: (host?: typeof imported) => Promise<void> }
    runInNewContext(mainRecovery, { exports, NuxBootstrapStore, recoverNuxBootstrapProfile, join,
      nuxProfileDebug: () => {},
      app: { getPath: () => f.directory }, deletingSpaceIds,
      BrowserWindow: { getAllWindows: () => windows },
      activeProfileSpaceWindow: () => scenario === 'switched-back' ? bootstrap : imported,
      profileSpaceHost: () => host,
      spaceForWindow: (window: typeof host) => f.spaces().get(window.profileId),
      profileWindowManager: { getWindowProfileId: (id: number) => windows.find(window => window.id === id)?.profileId },
      profileRegistry: { getProfile: f.deps.profile, getDefaultProfileId: () => 'imported',
        setDefaultProfile: f.deps.selectDefault, removeProfile: f.deps.removeProfile },
      spaceRegistry: f.spaces(), readTabSessionProfile: f.deps.sessions,
      closeProfileSpaceMember: async (window: typeof host) => {
        events.push('native-close')
        if (scenario === 'veto') return false
        window.destroyed = true
        return true
      },
      startupDebug: (_event: string, data: { outcome: string }) => events.push(data.outcome),
      refreshApplicationMenu() {}, refreshSettingsWindow() {}, broadcastProfilesUpdated() {},
    })
    const first = exports.retire(scenario === 'restart' ? undefined : host)
    // Concurrent callers share the in-flight close and cannot remove twice.
    assert.equal(exports.retire(scenario === 'restart' ? undefined : host), first)
    await first
    assert.equal(deletingSpaceIds.size, 0)
    const retired = scenario === 'handoff' || scenario === 'restart'
    assert.equal(f.profiles.has('default'), !retired)
    assert.equal(f.spaces().snapshotForImport().some(space => space.id === 'default'), !retired)
    assert.equal(imported.destroyed, false, 'imported native window is never closed')
    assert.equal(host.destroyed, false, 'the profile-independent native host is never closed')
    assert.ok(events.includes(retired ? 'retired' : 'retained'))
    assert.equal(events.filter(event => event === 'native-close').length, ['handoff', 'veto'].includes(scenario) ? 1 : 0)
  })
}
