import assert from 'node:assert/strict'
import test from 'node:test'
import { SpaceRegistry, type SpaceStoreData } from '../../src/main/features/profiles/registry/space-registry'
import type { BrowserShellProfileRecord } from '../../src/shared/profiles/contracts'

const profiles: BrowserShellProfileRecord[] = [{ id: 'default', name: 'Default', avatar: '',
  partition: 'persist:profile-default', createdAtMs: 1 }]
function fixture(initial: unknown = null) {
  let data = initial, sequence = 0
  const registry = new SpaceRegistry({ profiles: () => profiles, load: () => data,
    save: next => { data = structuredClone(next) }, uuid: () => `id-${++sequence}`, now: () => 10 })
  return { registry, saved: () => data as SpaceStoreData }
}
test('legacy windows belong to the initial Space without rewriting tab or Profile data', () => {
  const f = fixture()
  assert.equal(f.registry.spaceForSession('default', 'window-legacy')?.id, 'default')
  assert.equal(f.registry.list().length, 1)
  assert.equal(profiles[0].partition, 'persist:profile-default')
  assert.equal(new SpaceRegistry({ profiles: () => profiles, load: f.saved, save() {} }).list().length, 1)
})
test('multiple Spaces share a Profile but never adopt each other’s window sessions', () => {
  const { registry } = fixture()
  const work = registry.create({ profileId: 'default', name: ' Work ', color: 'purple' })
  const play = registry.create({ profileId: 'default', name: 'Play', color: 'green' })
  assert.equal(work.name, 'Work')
  assert.equal(work.profileId, play.profileId)
  const first = registry.newWindowSessionId(work.id), second = registry.newWindowSessionId(play.id)
  assert.notEqual(first, second)
  assert.equal(registry.spaceForSession('default', first)?.id, work.id)
  assert.equal(registry.spaceForSession('default', second)?.id, play.id)
  assert.equal(registry.spaceForSession('other', first), null)
  assert.equal(registry.spaceForSession('default', 'space:unknown:window'), null)
  assert.equal(registry.project(play.id).filter(space => space.active).length, 1)
})
test('invalid names, deleted/private Profiles and invalid colors cannot create Spaces', () => {
  const { registry } = fixture()
  for (const input of [{ profileId: 'missing', name: 'Work', color: 'blue' },
    { profileId: 'default', name: ' ', color: 'blue' },
    { profileId: 'default', name: 'x'.repeat(81), color: 'blue' },
    { profileId: 'default', name: 'Work', color: 'invalid' }]) {
    assert.throws(() => registry.create(input as never))
  }
  assert.equal(registry.list().length, 1)
})
test('a failed save leaves the in-memory catalog unchanged', () => {
  const f = fixture(); f.registry.list()
  const registry = new SpaceRegistry({ profiles: () => profiles, load: f.saved,
    save() { throw new Error('disk full') } })
  assert.throws(() => registry.create({ profileId: 'default', name: 'Work', color: 'blue' }), /disk full/)
  assert.equal(registry.list().length, 1)
})
test('corrupt catalogs are never silently replaced with an empty catalog', () => {
  assert.throws(() => fixture({ version: 2, spaces: [] }), /not overwritten/)
  assert.throws(() => fixture({ version: 1, spaces: [{ id: 'bad' }] }), /not overwritten/)
})
