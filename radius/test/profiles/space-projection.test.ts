import assert from 'node:assert/strict'
import test from 'node:test'
import { projectProfileSpaces } from '../../src/shared/profiles/space-projection'
import type { BrowserShellProfileRecord } from '../../src/shared/profiles/contracts'

const profiles = ['a', 'b', 'c', 'd'].map((id, createdAtMs) => ({ id, name: id, createdAtMs, color: 'blue' }) as BrowserShellProfileRecord)
test('Space order and membership do not depend on selection or registry default ordering', () => {
  for (const profile of profiles) {
    const input = [profile, ...profiles.filter(other => other !== profile)]
    const result = projectProfileSpaces(input, profile.id)
    assert.deepEqual(result.map(space => space.id), ['a', 'b', 'c', 'd'])
    assert.deepEqual(result.filter(space => space.active).map(space => space.id), [profile.id])
  }
})
test('private windows have no normal Space projection; deleted profiles disappear only on registry change', () => {
  assert.deepEqual(projectProfileSpaces(profiles, 'private'), [])
  assert.deepEqual(projectProfileSpaces(profiles, null), [])
  assert.deepEqual(projectProfileSpaces(profiles.slice(1), 'b').map(space => space.id), ['b', 'c', 'd'])
})
