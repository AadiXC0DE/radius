import assert from 'node:assert/strict'
import test from 'node:test'
import { spaceIdForProfileSelection } from '../../src/main/features/profiles/window-manager/profile-space-selection'

const spaces = [
  { id: 'space-work-2', profileId: 'work' },
  { id: 'space-home', profileId: 'home' },
  { id: 'space-work-1', profileId: 'work' },
]

test('Profile selection resolves independent Space IDs in saved order', () => {
  assert.equal(spaceIdForProfileSelection(spaces, 'work', 'space-home'), 'space-work-2')
  assert.equal(spaceIdForProfileSelection([...spaces].reverse(), 'work', null), 'space-work-1')
})

test('selecting the current Profile preserves its active Space', () => {
  assert.equal(spaceIdForProfileSelection(spaces, 'work', 'space-work-1'), 'space-work-1')
})

test('missing Profiles have no Space selection or implicit window fallback', () => {
  assert.equal(spaceIdForProfileSelection(spaces, 'deleted', 'space-home'), null)
  assert.equal(spaceIdForProfileSelection([], 'work', null), null)
})
