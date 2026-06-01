import test from 'node:test'
import assert from 'node:assert/strict'

import {
  buildProfilePartition,
  isProfilePartition,
} from '../../src/main/features/profiles/registry/partition.ts'

test('buildProfilePartition creates a stable persistent partition', () => {
  assert.equal(buildProfilePartition('default'), 'persist:profile-default')
  assert.equal(buildProfilePartition('work'), 'persist:profile-work')
})

test('isProfilePartition only matches managed browser-shell profile partitions', () => {
  assert.equal(isProfilePartition('persist:profile-default'), true)
  assert.equal(isProfilePartition('persist:browser-shell'), false)
  assert.equal(isProfilePartition('temporary-profile'), false)
})
