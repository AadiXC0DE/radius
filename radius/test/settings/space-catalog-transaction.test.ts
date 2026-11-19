import assert from 'node:assert/strict'
import test from 'node:test'
import { SpaceRegistry, type SpaceStoreData } from '../../src/main/features/profiles/registry/space-registry'
import { assertSingleSpaceImportProfile, commitImportedSpaceCatalog, type PreparedSpaceImport } from '../../src/main/features/settings/import-data/space-catalog-transaction'
import type { BrowserShellProfileRecord } from '../../src/shared/profiles/contracts'
import type { BrowserShellProfileTabSessionSnapshot } from '../../src/shared/tabs/tab-session'
import { defaultSpaceLook } from '../../src/shared/profiles/space-look'

const profile: BrowserShellProfileRecord = {
  id: 'synthetic', name: 'Synthetic', avatar: '', partition: 'persist:synthetic', createdAtMs: 1,
}
function source(id = 'work'): PreparedSpaceImport {
  return {
    candidate: { id, name: id, source: 'chrome', profilePath: '/synthetic/source', icon: '🧪', color: '#123456' },
    native: { version: 3, tabs: [{ id: 'tab-0', url: 'https://synthetic.invalid/', pinned: true }], groups: [], activeTabId: 'tab-0' },
  }
}
function fixture() {
  let catalog: SpaceStoreData = { version: 1, spaces: [
    { id: profile.id, profileId: profile.id, name: 'Keep me', color: 'purple', icon: '🌿', createdAtMs: 1 },
  ] }
  let native: BrowserShellProfileTabSessionSnapshot | null = { version: 3, windows: [
    { id: 'existing-window', updatedAt: 1, tabs: [{ id: 'user-tab', url: 'https://existing.invalid/' }], groups: [], activeTabId: 'user-tab' },
  ], lastActiveWindowId: 'existing-window' }
  let sequence = 0, saves = 0, writes = 0
  let failSaveAt = 0
  let behavior: 'success' | 'false' | 'throw' = 'success'
  const registry = new SpaceRegistry({
    profiles: () => [profile], load: () => catalog,
    save(data) { saves++; if (saves === failSaveAt) throw new Error('Synthetic disk failure'); catalog = structuredClone(data) },
    uuid: () => String(++sequence), now: () => 10,
  })
  const mapped = new Map<string, string>()
  const deps = {
    registry, now: () => 20,
    readSession(id: string, strict: boolean) { assert.equal(id, profile.id); assert.equal(strict, true); return structuredClone(native) },
    writeSession(id: string, snapshot: BrowserShellProfileTabSessionSnapshot) {
      writes++
      assert.equal(id, profile.id)
      assert.equal(mapped.has('work'), false, 'new mappings cannot be published before native success')
      for (const window of snapshot.windows.filter(window => window.id.startsWith('space:'))) {
        assert.ok(catalog.spaces.some(space => window.id === `space:${space.id}:import`), 'catalog precedes native publication')
      }
      // The real native writer owns session rollback. Inject its false/throw
      // outcomes without implementing a second native restoration algorithm.
      if (behavior === 'throw') throw new Error('Synthetic native failure')
      if (behavior === 'false') return false
      native = structuredClone(snapshot)
      return true
    },
  }
  return {
    registry, mapped, deps,
    run: (imports = [source()]) => commitImportedSpaceCatalog(profile.id, imports, mapped, deps),
    catalog: () => structuredClone(catalog), native: () => structuredClone(native),
    saves: () => saves, writes: () => writes,
    failSave: (at: number) => { failSaveAt = at },
    behavior: (value: typeof behavior) => { behavior = value },
    setNative: (value: typeof native) => { native = structuredClone(value) },
  }
}

for (const behavior of ['false', 'throw'] as const) {
  test(`native ${behavior} restores the catalog and leaves no speculative retry IDs`, () => {
    const f = fixture(), before = f.catalog(), session = f.native()
    f.registry.previewLook(profile.id, defaultSpaceLook('pink'))
    f.behavior(behavior)
    assert.throws(() => f.run([source(), source('play')]), /browser engine|Synthetic native failure/)
    assert.deepEqual(f.catalog(), before)
    assert.deepEqual(f.registry.list(), before.spaces)
    assert.deepEqual(f.registry.effectiveLook(profile.id), defaultSpaceLook('pink'))
    assert.deepEqual(f.native(), session)
    assert.equal(f.mapped.size, 0)
    assert.equal(f.saves(), 2, 'one publication and one rollback, not per-Space writes')
  })
}

test('failed import retries with fresh destinations, then success replays without touching user edits', () => {
  const f = fixture()
  f.behavior('false')
  assert.throws(() => f.run())
  f.behavior('success')
  f.run()
  assert.equal(f.mapped.get('work'), 'space-2')
  assert.equal(f.registry.get('space-1'), null)
  f.registry.update('space-2', { name: 'User renamed it', color: 'green' })
  const session = f.native()!
  session.windows[1].tabs.push({ id: 'later-tab', url: 'https://later.invalid/' })
  f.setNative(session)
  const catalog = f.catalog(), saves = f.saves(), writes = f.writes()
  f.run()
  assert.deepEqual(f.catalog(), catalog)
  assert.deepEqual(f.native(), session)
  assert.equal(f.saves(), saves)
  assert.equal(f.writes(), writes)
})

test('success persists every Space and native seed while preserving existing windows and last-active selection', () => {
  const f = fixture(), before = f.native()!
  f.run([source(), source('play')])
  assert.equal(f.catalog().spaces.length, 3)
  assert.equal(f.mapped.size, 2)
  assert.equal(f.writes(), 1)
  assert.equal(f.saves(), 1)
  assert.deepEqual(f.native()!.windows[0], before.windows[0])
  assert.equal(f.native()!.lastActiveWindowId, before.lastActiveWindowId)
  const imported = f.registry.get(f.mapped.get('work')!)!
  assert.equal(imported.icon, '🧪')
  assert.equal(imported.look?.colors[0].hex, '#123456')
  assert.equal(imported.importOrigin?.spaceId, 'work')
  assert.equal(imported.importOrigin?.profileKey.length, 64)
  assert.ok(!JSON.stringify(imported.importOrigin).includes('/synthetic/source'))
})

test('existing mapped destinations survive failure of another Space, including metadata and native data', () => {
  const f = fixture()
  f.mapped.set('existing', profile.id)
  const before = f.catalog(), native = f.native()
  f.behavior('false')
  assert.throws(() => f.run([source('existing'), source()]))
  assert.deepEqual(f.catalog(), before)
  assert.deepEqual([...f.mapped], [['existing', profile.id]])
  assert.deepEqual(f.native(), native)
  f.behavior('success')
  f.run([source('existing'), source()])
  assert.deepEqual(f.registry.get(profile.id), before.spaces[0])
  assert.deepEqual(f.native()!.windows[0], native!.windows[0])
})

test('deleted retry destinations are evicted even when native persistence fails', () => {
  const f = fixture()
  f.mapped.set('work', 'deleted-space')
  f.behavior('false')
  assert.throws(() => f.run())
  assert.equal(f.mapped.size, 0)
  assert.equal(f.catalog().spaces.length, 1)
})

test('cross-Profile retry mappings cannot reuse or mutate another Profile’s Space', () => {
  const other = { ...profile, id: 'other', partition: 'persist:other' }
  let catalog: SpaceStoreData = { version: 1, spaces: [
    { id: profile.id, profileId: profile.id, name: 'Keep me', color: 'purple', createdAtMs: 1 },
    { id: other.id, profileId: other.id, name: 'Other account', color: 'green', createdAtMs: 1 },
  ] }
  const before = structuredClone(catalog)
  const registry = new SpaceRegistry({ profiles: () => [profile, other], load: () => catalog,
    save: next => { catalog = structuredClone(next) }, uuid: () => 'new' })
  const mapped = new Map([['work', other.id]])
  assert.throws(() => commitImportedSpaceCatalog(profile.id, [source()], mapped, {
    registry, readSession: () => null, writeSession: () => false,
  }))
  assert.equal(mapped.size, 0)
  assert.deepEqual(catalog, before)
})

test('new-Profile default entries are staged too and leave no orphan after native failure', () => {
  let catalog: SpaceStoreData = { version: 1, spaces: [] }
  const registry = new SpaceRegistry({ profiles: () => [profile], load: () => catalog,
    save: next => { catalog = structuredClone(next) }, uuid: () => 'new' })
  const mapped = new Map<string, string>()
  assert.throws(() => commitImportedSpaceCatalog(profile.id, [source()], mapped, {
    registry, readSession: () => null, writeSession: () => false,
  }))
  assert.deepEqual(catalog, { version: 1, spaces: [] })
  assert.equal(mapped.size, 0)
})

test('preparation or catalog-save failure cannot publish any native sessions or destination mappings', () => {
  const f = fixture(), before = f.catalog()
  assert.throws(() => f.run([source(), { ...source('bad'), candidate: { ...source('bad').candidate, icon: 'invalid icon' } }]))
  assert.equal(f.saves(), 0)
  f.failSave(1)
  assert.throws(() => f.run(), /Synthetic disk failure/)
  assert.deepEqual(f.catalog(), before)
  assert.deepEqual(f.registry.list(), before.spaces)
  assert.equal(f.writes(), 0)
  assert.equal(f.mapped.size, 0)
})

test('strict native read failure happens before any catalog publication', () => {
  const f = fixture(), before = f.catalog()
  assert.throws(() => commitImportedSpaceCatalog(profile.id, [source()], f.mapped, {
    ...f.deps, readSession: () => { throw new Error('Synthetic unreadable native session') },
  }), /unreadable native session/)
  assert.deepEqual(f.catalog(), before)
  assert.equal(f.saves(), 0)
  assert.equal(f.writes(), 0)
})

test('failed compensation is reported and prevents blind in-process retry duplicates', () => {
  const f = fixture()
  f.behavior('false'); f.failSave(2)
  assert.throws(() => f.run(), error => error instanceof AggregateError && /Recovery is required/.test(error.message))
  assert.equal(f.mapped.size, 0)
  const before = f.catalog(), writes = f.writes()
  f.behavior('success')
  assert.throws(() => f.run(), /recovery is required/)
  assert.deepEqual(f.catalog(), before)
  assert.equal(f.writes(), writes)
})

test('rollback restores preexisting metadata and previews exactly, including absent import provenance', () => {
  const f = fixture(), before = f.catalog()
  f.registry.previewLook(profile.id, defaultSpaceLook('pink'))
  assert.throws(() => f.registry.commitImport(staged => {
    staged.update(profile.id, { name: 'Temporary', icon: '🧪', look: defaultSpaceLook('green') })
    staged.recordImportOrigin(profile.id, { browser: 'chrome', profileName: 'Synthetic', profileKey: 'a'.repeat(64), spaceName: 'Temporary', spaceId: 'temporary', importedAt: 20 })
  }, () => false))
  assert.deepEqual(f.catalog(), before)
  assert.deepEqual(f.registry.get(profile.id), before.spaces[0])
  assert.deepEqual(f.registry.effectiveLook(profile.id), defaultSpaceLook('pink'))
})

test('empty Spaces commit catalog-only; an initially empty native session selects the first imported window', () => {
  const f = fixture()
  f.run([{ ...source('empty'), native: null }])
  assert.equal(f.writes(), 0)
  assert.ok(f.mapped.has('empty'))
  f.setNative(null)
  f.run()
  assert.equal(f.native()!.lastActiveWindowId, `space:${f.mapped.get('work')}:import`)
})

test('an orphan native window identity collision fails without overwriting its tabs', () => {
  const f = fixture(), existing = f.native()!
  existing.windows[0].id = 'space:space-1:import'
  existing.lastActiveWindowId = existing.windows[0].id
  f.setNative(existing)
  assert.throws(() => f.run(), /conflicts with an existing browser session/)
  assert.deepEqual(f.native(), existing)
  assert.equal(f.saves(), 0)
  assert.equal(f.writes(), 0)
  assert.equal(f.mapped.size, 0)
})

test('duplicate source identities are rejected before publication', () => {
  const f = fixture()
  assert.throws(() => f.run([source(), source()]), /duplicate Space identities/)
  assert.equal(f.saves(), 0)
  assert.equal(f.writes(), 0)
  assert.equal(f.mapped.size, 0)
})

test('source-profile validation rejects cross-browser and cross-profile Space batches', () => {
  const a = source().candidate
  assert.doesNotThrow(() => assertSingleSpaceImportProfile(a, [a, { ...a, id: 'second' }]))
  for (const b of [{ ...a, source: 'dia' as const }, { ...a, profilePath: '/synthetic/other' }]) {
    assert.throws(() => assertSingleSpaceImportProfile(a, [a, b]), /separate sign-ins/)
  }
})
