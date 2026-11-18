import assert from 'node:assert/strict'
import test from 'node:test'
import { buildSpaceSettingsSnapshot } from '../../src/main/features/settings/space-settings-snapshot'
import { normalizeSettingsSection } from '../../src/shared/settings/registry'
import type { BrowserShellProfileRecord } from '../../src/shared/profiles/contracts'

const profiles: BrowserShellProfileRecord[] = [
  { id: 'personal', name: 'Personal', avatar: '', partition: 'persist:personal', createdAtMs: 1 },
  { id: 'private', name: 'Private', avatar: '', partition: 'private', createdAtMs: 2, offTheRecord: true },
]
test('Spaces is a distinct route with independently named spaces sharing profile sign-ins', () => {
  const spaces = ['Projects', 'Reading'].map((name, i) => ({ id: `space-${i}`, profileId: 'personal', name, color: 'blue' as const, createdAtMs: i }))
  const result = buildSpaceSettingsSnapshot(spaces, profiles, 'personal')
  assert.deepEqual(result.items.map(s => [s.id, s.name, s.profileId, s.profileName]), [
    ['space-0', 'Projects', 'personal', 'Personal'], ['space-1', 'Reading', 'personal', 'Personal'],
  ])
  assert.equal(result.defaultProfileId, 'personal')
  assert.equal(normalizeSettingsSection('space'), 'spaces')
  assert.equal(normalizeSettingsSection('profiles'), 'profiles')
  assert.ok(result.colorOptions.some(color => color.id === 'blue' && color.hex === result.items[0].colorHex))
})
test('private and orphaned spaces are excluded from settings and profile choices', () => {
  const spaces = ['private', 'deleted'].map(profileId => ({ id: profileId, profileId, name: 'Hidden', color: 'blue' as const, createdAtMs: 1 }))
  const result = buildSpaceSettingsSnapshot(spaces, profiles, 'private')
  assert.deepEqual(result.items, [])
  assert.deepEqual(result.profiles, [{ id: 'personal', name: 'Personal' }])
  assert.equal(result.defaultProfileId, 'personal')
  assert.equal(buildSpaceSettingsSnapshot([], []).defaultProfileId, undefined)
})

test('the last space of one profile can be removed while another profile has a visible space', () => {
  const available = [profiles[0], { ...profiles[0], id: 'work', name: 'Work' }]
  const spaces = available.map(profile => ({ id: profile.id, profileId: profile.id, name: profile.name, color: 'blue' as const, createdAtMs: 1 }))
  assert.deepEqual(buildSpaceSettingsSnapshot(spaces, available).items.map(space => space.canDelete), [true, true])
  assert.equal(buildSpaceSettingsSnapshot(spaces.slice(0, 1), available).items[0].canDelete, false)
})


test('shortcuts follow visible saved order, custom bindings and real tab counts', () => {
  const spaces = ['private', 'personal', 'personal'].map((profileId, i) => ({ id: `s${i}`, profileId, name: `Space ${i}`, color: 'blue' as const, icon: '🧪', createdAtMs: i }))
  const result = buildSpaceSettingsSnapshot(spaces, profiles, undefined, ['⌃5', '', '⌃3'], new Map([['s1', 7], ['s2', 0]]))
  assert.deepEqual(result.items.map(s => [s.id, s.shortcut, s.tabCount, s.icon]), [['s1', '⌃5', 7, '🧪'], ['s2', undefined, 0, '🧪']])
  assert.equal(result.nextShortcut, '⌃3')
})

test('origin survives renaming while shared sign-ins follow current profile identity', () => {
  const origin = { browser: 'arc', profileName: 'Original account', profileKey: 'opaque-source', spaceName: 'Work', spaceId: 'source-space', importedAt: 1 }
  const imported = { id: 'imported', name: 'Renamed', profileId: 'personal', color: 'blue' as const, createdAtMs: 1, importOrigin: origin }
  const peer = { ...imported, id: 'peer', name: 'Research', importOrigin: undefined }
  const snapshot = buildSpaceSettingsSnapshot([imported, peer], profiles).items[0]
  assert.equal(snapshot.originDescription, 'From Arc › Original account › Work')
  assert.equal(snapshot.signInsDescription, 'Same sign-ins as Research')
  assert.equal(snapshot.linkedSpaceId, 'peer')
  const independent = buildSpaceSettingsSnapshot([imported], profiles).items[0]
  assert.equal(independent.signInsDescription, 'Its own sign-ins')
  assert.equal(independent.linkedSpaceId, undefined)
})

test('registry persists origin through rename, reload and profile reassignment', async () => {
  const { SpaceRegistry } = await import('../../src/main/features/profiles/registry/space-registry')
  let saved: unknown
  let sequence = 0
  const available = [profiles[0], {...profiles[0], id: 'work', name: 'Work'}]
  const host = { profiles: () => available, load: () => saved, save: (data: unknown) => { saved = data }, uuid: () => String(++sequence) }
  const registry = new SpaceRegistry(host)
  const space = registry.create({profileId:'personal',name:'Original',color:'blue'})
  const origin = { browser:'dia',profileName:'Source',profileKey:'source-key',spaceName:'Original',importedAt:42 }
  registry.recordImportOrigin(space.id,origin)
  registry.update(space.id,{name:'Renamed'})
  registry.setProfile(space.id,'work')
  const reloaded = new SpaceRegistry(host).get(space.id)!
  assert.deepEqual(reloaded.importOrigin,origin)
  assert.equal(reloaded.name,'Renamed')
  assert.equal(reloaded.profileId,'work')
})
