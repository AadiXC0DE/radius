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


test('shortcuts follow visible saved order, custom bindings and real tab counts', () => {
  const spaces = ['private', 'personal', 'personal'].map((profileId, i) => ({ id: `s${i}`, profileId, name: `Space ${i}`, color: 'blue' as const, icon: '🧪', createdAtMs: i }))
  const result = buildSpaceSettingsSnapshot(spaces, profiles, undefined, ['⌃5', '', '⌃3'], new Map([['s1', 7], ['s2', 0]]))
  assert.deepEqual(result.items.map(s => [s.id, s.shortcut, s.tabCount, s.icon]), [['s1', '⌃5', 7, '🧪'], ['s2', undefined, 0, '🧪']])
  assert.equal(result.nextShortcut, '⌃3')
})


test('last-profile Space deletion is enabled while unused profiles remain choices', () => {
  const available = [...profiles, { ...profiles[0], id: 'work', name: 'Work' }, { ...profiles[0], id: 'unused', name: 'Unused' }]
  const spaces = ['personal', 'work'].map(profileId => ({ id: profileId, profileId, name: profileId, color: 'blue' as const, createdAtMs: 1 }))
  const snapshot = buildSpaceSettingsSnapshot(spaces, available, 'unused')
  assert(snapshot.items.every(space => space.canDelete))
  assert(snapshot.profiles.some(profile => profile.id === 'unused'))
  assert.equal(snapshot.defaultProfileId, 'unused')
  assert.equal(buildSpaceSettingsSnapshot(spaces.slice(0, 1), available).items[0].canDelete, false)
})
