import assert from 'node:assert/strict'
import test from 'node:test'
import { verifyTearOutAdoption } from '../../src/renderer/features/tabs/runtime/tearout-adoption-verification.ts'

test('new-window adoption preserves all native persistent replicas, groups and split layout', () => {
  const states = Array.from({ length: 80 }, (_, index) => ({
    id: index + 84,
    metadata: { electronPersistentTab: { id: `persistent-${index}`, kind: index === 0 ? 'pinned' : 'project' } },
  }))
  states.push({ id: 15, metadata: { electronPersistentTab: { id: 'transferred', kind: 'project' } } })
  const snapshot = {
    ids: states.map((state) => state.id),
    states,
    groups: [{ groupId: 21, metadata: { radius: { group: { projectId: 'project-one' } } } }],
    layout: { split: [84, 85] },
  }
  const before = structuredClone(snapshot)
  verifyTearOutAdoption(snapshot, [15])
  assert.deepEqual(snapshot, before)
  assert.equal(snapshot.ids.length, 81)
})

test('missing or partially transferred handles cannot acknowledge a handoff', () => {
  const snapshot = { ids: [84, 85, 15] }
  assert.throws(() => verifyTearOutAdoption(snapshot, []), /missing transferred tabs/)
  assert.throws(() => verifyTearOutAdoption(snapshot, [16]), /missing transferred tabs/)
  assert.throws(() => verifyTearOutAdoption(snapshot, [15, 16]), /missing transferred tabs/)
})

test('persistent deduplication losing both incoming and restored copies fails verification', () => {
  // Observed full-profile failure: incoming renderer handle15 and restored
  // duplicate97 both disappeared, leaving80 other persistent destination tabs.
  const snapshot = { ids: Array.from({ length: 81 }, (_, index) => index + 84).filter((id) => id !== 97) }
  const before = [...snapshot.ids]
  assert.throws(() => verifyTearOutAdoption(snapshot, [15]), /missing transferred tabs/)
  assert.deepEqual(snapshot.ids, before)
})

test('verification uses renderer handle IDs and preserves a transferred split block', () => {
  const snapshot = {
    ids: [84, 15, 16, 85],
    states: [{ id: 15, browserTabId: 17 }, { id: 16, browserTabId: 18 }],
    layout: { split: [15, 16] },
  }
  verifyTearOutAdoption(snapshot, [15, 16])
  assert.throws(() => verifyTearOutAdoption(snapshot, [17, 18]), /missing transferred tabs/)
  assert.deepEqual(snapshot.layout.split, [15, 16])
})
