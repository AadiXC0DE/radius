import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { imported, openFixture, profile } from './fixtures/space-import-journal-fixture'
import { SpaceImportJournal, writeImportJournalAtomic } from '../../src/main/features/settings/import-data/space-import-journal'

function temporary(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'radius-space-journal-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

for (const point of ['prepared', 'catalog-published', 'writing-native', 'native-written', 'native-confirmed', 'committed'] as const) {
  test(`SIGKILL at ${point} recovers from disk without duplicate native publication`, t => {
    const root = temporary(t)
    openFixture(root)
    const fixtureURL = new URL('./fixtures/space-import-journal-fixture.ts', import.meta.url).href
    const child = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e',
      `import { openFixture } from ${JSON.stringify(fixtureURL)}; openFixture(${JSON.stringify(root)}).run(point => { if (point === ${JSON.stringify(point)}) process.kill(process.pid, 'SIGKILL'); });`,
    ], { cwd: resolve(import.meta.dirname, '../..'), env: { ...process.env, TSX_TSCONFIG_PATH: resolve(import.meta.dirname, '../../tsconfig.test.json') }, encoding: 'utf8' })
    assert.equal(child.signal, 'SIGKILL', child.stderr)
    const fresh = openFixture(root)
    if (point === 'native-written') {
      assert.equal(fresh.recover()[0].state, 'needs-attention', 'readback is not a durable acknowledgement')
      assert.throws(() => fresh.run(), /recovery review/)
      assert.equal(fresh.writes(), 0)
      assert.equal(fresh.readSession()?.windows.length, 1)
      assert.equal(fresh.catalog().spaces.length, 2)
      assert.equal(fresh.journal.entries()[0].phase, 'writing-native')
      return
    }
    const published = point === 'native-confirmed' || point === 'committed'
    assert.equal(fresh.recover()[0].state, published ? 'committed' : 'rolled-back')
    assert.equal(fresh.catalog().spaces.length, published ? 2 : 1)
    assert.equal(fresh.writes(), 0, 'recovery never writes native state')
    const result = fresh.run()
    assert.equal(result.count, 1)
    assert.equal(fresh.writes(), published ? 0 : 1)
    assert.equal(fresh.readSession()?.windows.length, 1)
    assert.equal(fresh.catalog().spaces.length, 2)
    assert.equal(fresh.journal.entries().filter(entry => entry.phase === 'committed').length, 1)
    const again = openFixture(root)
    again.run()
    assert.equal(again.writes(), 0)
  })
}

test('redacted journal contains no source paths, Profile names, Space names, URLs or tokens', t => {
  const root = temporary(t), f = openFixture(root)
  f.run()
  const text = readFileSync(f.journal.path, 'utf8')
  for (const secret of ['private-profile-name', 'Private account', 'Private Space name', 'private-source-id', '/private/source/path', 'private.invalid', 'TOP_SECRET']) {
    assert.ok(!text.includes(secret), secret)
  }
  assert.equal(statSync(f.journal.path).mode & 0o777, 0o600)
  assert.equal(f.journal.entries()[0].phase, 'committed')
})

test('confirmed native non-write compensates owned entries; dirty false and throws block across restart', t => {
  for (const mode of ['false-clean', 'false-dirty', 'throw-dirty'] as const) {
    const root = temporary(t), f = openFixture(root)
    f.mode(mode)
    assert.throws(() => f.run(), /rolled back|uncertain/)
    const fresh = openFixture(root)
    if (mode === 'false-clean') {
      assert.equal(fresh.journal.entries()[0].phase, 'rolled-back')
      assert.equal(fresh.catalog().spaces.length, 1)
      fresh.run()
      assert.equal(fresh.readSession()?.windows.length, 1)
    } else {
      assert.equal(fresh.journal.entries()[0].phase, 'uncertain')
      assert.equal(fresh.recover()[0].state, 'needs-attention')
      assert.throws(() => fresh.run(), /recovery review/)
      assert.equal(fresh.writes(), 0)
      assert.equal(fresh.catalog().spaces.length, 2)
      assert.equal(fresh.readSession()?.windows.length, 1)
    }
  }
})

test('recovery preserves edited new Spaces and unrelated catalog changes', t => {
  const root = temporary(t), f = openFixture(root)
  assert.throws(() => f.run(point => { if (point === 'catalog-published') throw new Error('crash') }))
  const spaceId = f.journal.entries()[0].receipts[0].spaceId
  f.registry.update(spaceId, { name: 'User renamed this' })
  f.registry.update('existing', { name: 'Unrelated edit' })
  const before = f.catalog()
  const fresh = openFixture(root)
  assert.equal(fresh.recover()[0].reason, 'catalog-changed')
  assert.deepEqual(fresh.catalog(), before)
  assert.throws(() => fresh.run(), /recovery review/)
})

test('safe compensation removes only owned entries and preserves unrelated edits', t => {
  const root = temporary(t), f = openFixture(root)
  assert.throws(() => f.run(point => { if (point === 'catalog-published') throw new Error('crash') }))
  f.registry.update('existing', { name: 'Preserved edit' })
  const fresh = openFixture(root)
  assert.equal(fresh.recover()[0].state, 'rolled-back')
  assert.deepEqual(fresh.catalog().spaces.map(space => space.name), ['Preserved edit'])
})

test('import staging never reconciles uninspected unrelated Profiles', t => {
  const root = temporary(t), f = openFixture(root)
  f.addProfile({ ...profile, id: 'unrelated-profile', partition: 'persist:unrelated' })
  f.run()
  assert.ok(f.catalog().spaces.every(space => space.profileId === profile.id))
  assert.equal(f.journal.entries()[0].createdCatalog.length, 1)
})

test('native changes during interruption or an unreadable native store are never overwritten', t => {
  const root = temporary(t), f = openFixture(root)
  assert.throws(() => f.run(point => { if (point === 'writing-native') throw new Error('crash') }))
  f.writeNative({ version: 3, windows: [{ id: 'user-window', updatedAt: 1,
    tabs: [{ id: 'user-tab', url: 'https://user.invalid' }], groups: [], activeTabId: 'user-tab' }], lastActiveWindowId: 'user-window' })
  const fresh = openFixture(root)
  assert.equal(fresh.recover()[0].reason, 'native-uncertain')
  fresh.failRead()
  assert.equal(fresh.recover()[0].reason, 'native-unreadable')
  assert.equal(fresh.writes(), 0)
})

test('committed receipts preserve user modifications and source re-reads cannot inflate counts', t => {
  const root = temporary(t), f = openFixture(root)
  f.run()
  const spaceId = f.journal.entries()[0].receipts[0].spaceId
  f.registry.update(spaceId, { name: 'User choice' })
  const native = f.readSession()!
  native.windows[0].tabs.push({ id: 'new-user-tab', url: 'https://user.invalid/' })
  f.writeNative(native)
  const items = imported(); items[0].native!.tabs.push({ id: 'later-source-tab', url: 'https://later-source.invalid' })
  const fresh = openFixture(root)
  assert.deepEqual(fresh.run(undefined, items), { count: 1, reused: 1 })
  assert.equal(fresh.writes(), 0)
  assert.equal(fresh.registry.snapshotForImport().find(space => space.id === spaceId)?.name, 'User choice')
  assert.deepEqual(fresh.readSession(), native)
  fresh.registry.remove(spaceId)
  assert.throws(() => openFixture(root).run(), /removed or moved/)
})

test('a committed receipt write failure is reconciled from exact native state on restart', t => {
  const root = temporary(t), f = openFixture(root)
  const save = f.journal.save.bind(f.journal)
  f.journal.save = entry => { if (entry.phase === 'committed') throw new Error('Synthetic disk failure'); save(entry) }
  assert.throws(() => f.run(), /uncertain/)
  const fresh = openFixture(root)
  assert.equal(fresh.recover()[0].state, 'committed')
  fresh.run()
  assert.equal(fresh.writes(), 0)
})

test('a lost native outcome cannot turn a false or thrown result into successful recovery', t => {
  for (const mode of ['false-dirty', 'throw-dirty'] as const) {
    const root = temporary(t), f = openFixture(root)
    f.mode(mode)
    assert.throws(() => f.run(point => { if (point === 'native-written') throw new Error('crash before outcome persistence') }))
    const fresh = openFixture(root)
    assert.equal(fresh.journal.entries()[0].phase, 'writing-native')
    assert.equal(fresh.recover()[0].reason, 'native-uncertain')
    assert.throws(() => fresh.run(), /recovery review/)
    assert.equal(fresh.writes(), 0)
    assert.equal(fresh.readSession()?.windows.length, 1)
  }
})

test('native outcome persistence failure never finalizes from readback alone', t => {
  for (const mode of ['success', 'false-dirty', 'throw-dirty'] as const) {
    const root = temporary(t), f = openFixture(root)
    f.mode(mode)
    const save = f.journal.save.bind(f.journal)
    f.journal.save = entry => {
      if (entry.phase === 'native-confirmed' || entry.phase === 'uncertain') throw new Error('Outcome fsync failed')
      save(entry)
    }
    assert.throws(() => f.run(), /Outcome fsync failed/)
    const fresh = openFixture(root)
    assert.equal(fresh.recover()[0].state, 'needs-attention')
    assert.throws(() => fresh.run(), /recovery review/)
    assert.equal(fresh.writes(), 0)
  }
})

test('only a strict Boolean true may record native confirmation', t => {
  const root = temporary(t), f = openFixture(root)
  const write = f.deps.writeSession
  f.deps.writeSession = (id, snapshot) => {
    write(id, snapshot)
    return 'false' as unknown as boolean
  }
  assert.throws(() => f.run(), /uncertain/)
  const fresh = openFixture(root)
  assert.equal(fresh.journal.entries()[0].phase, 'uncertain')
  assert.equal(fresh.recover()[0].state, 'needs-attention')
  assert.equal(fresh.writes(), 0)
})

test('a native-less Space commits a durable receipt without any native writes', t => {
  const root = temporary(t), f = openFixture(root)
  const empty = imported(); empty[0].native = null
  assert.deepEqual(f.run(undefined, empty), { count: 0, reused: 0 })
  assert.equal(f.writes(), 0)
  const fresh = openFixture(root)
  assert.deepEqual(fresh.run(undefined, empty), { count: 0, reused: 1 })
  assert.equal(fresh.catalog().spaces.length, 2)
  assert.equal(fresh.writes(), 0)
})

test('journal preparation or native-intent write failure cannot reach the native writer', t => {
  for (const phase of ['prepared', 'writing-native'] as const) {
    const root = temporary(t), f = openFixture(root)
    const save = f.journal.save.bind(f.journal)
    f.journal.save = entry => { if (entry.phase === phase) throw new Error('Synthetic journal failure'); save(entry) }
    assert.throws(() => f.run(), /Synthetic journal failure/)
    assert.equal(f.writes(), 0)
    const fresh = openFixture(root)
    fresh.recover()
    assert.equal(fresh.catalog().spaces.length, 1)
  }
})

test('catalog durability failure stops before native intent and remains recoverable', t => {
  const root = temporary(t), f = openFixture(root)
  f.deps.syncCatalog = () => { throw new Error('Synthetic fsync failure') }
  assert.throws(() => f.run(), /fsync failure/)
  assert.equal(f.writes(), 0)
  const fresh = openFixture(root)
  assert.equal(fresh.recover()[0].state, 'rolled-back')
  assert.equal(fresh.catalog().spaces.length, 1)
})

test('multi-Space native write with partial output is preserved, not falsely rolled back', t => {
  const root = temporary(t), f = openFixture(root)
  const second = imported()[0]; second.candidate.id = 'second-source'
  f.deps.writeSession = (_id, snapshot) => { f.writeNative({ ...snapshot, windows: snapshot.windows.slice(0, 1) }); return false }
  assert.throws(() => f.run(undefined, [...imported(), second]), /uncertain/)
  const fresh = openFixture(root)
  assert.equal(fresh.recover()[0].reason, 'native-uncertain')
  assert.equal(fresh.catalog().spaces.length, 3)
  assert.equal(fresh.readSession()?.windows.length, 1)
  assert.throws(() => fresh.run(), /recovery review/)
  assert.equal(fresh.writes(), 0)
})

test('importing into an explicit empty catalog creates no default Space and compensates only the import', t => {
  const root = temporary(t), f = openFixture(root, { version: 1, spaces: [] })
  assert.throws(() => f.run(point => { if (point === 'catalog-published') throw new Error('crash') }))
  assert.equal(f.catalog().spaces.length, 1)
  assert.equal(f.catalog().spaces[0].name, imported()[0].candidate.name)
  assert.equal(openFixture(root).recover()[0].state, 'rolled-back')
  assert.equal(openFixture(root).catalog().spaces.length, 0)
})

test('corrupt or unrecognized journal data fails closed without changing stores', t => {
  const root = temporary(t), f = openFixture(root)
  writeFileSync(f.journal.path, '{broken')
  assert.throws(() => f.run(), /journal cannot be read/)
  assert.equal(f.writes(), 0)
  assert.equal(f.catalog().spaces.length, 1)
  writeImportJournalAtomic(f.journal.path, { version: 1, entries: [], accidentalSecret: 'reject' })
  assert.throws(() => new SpaceImportJournal(f.journal.path).entries(), /Invalid Space import journal/)
  assert.equal(profile.id, 'private-profile-name')
})

test('pre-journal imported Spaces are preserved rather than duplicated during upgrade', t => {
  const root = temporary(t), f = openFixture(root)
  const candidate = imported()[0].candidate
  const existing = f.registry.create({ profileId: profile.id, name: 'Legacy import', color: 'blue' })
  f.registry.recordImportOrigin(existing.id, { browser: candidate.source, profileName: 'Original',
    profileKey: createHash('sha256').update(`${candidate.source}\0${candidate.profilePath}`).digest('hex'),
    spaceName: candidate.name, spaceId: candidate.id, importedAt: 1 })
  const before = f.catalog()
  assert.throws(() => f.run(), /without a verified receipt/)
  assert.deepEqual(f.catalog(), before)
  assert.equal(f.writes(), 0)
})
