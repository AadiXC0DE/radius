import assert from 'node:assert/strict'
import test from 'node:test'
import { retryDeferredSpaceCreation } from './fixtures/packaged-update-lab-retry.cjs'

test('packaged setup does not retry a successful Space creation', async () => {
  let calls = 0
  const result = await retryDeferredSpaceCreation(async () => { calls++; return 'space' })
  assert.equal(result, 'space')
  assert.equal(calls, 1)
})

test('packaged setup retries only deferred readiness, using the same creation closure', async () => {
  const draftId = 'one-draft'
  const attempts = []
  let deferred = 0
  const result = await retryDeferredSpaceCreation(async () => {
    attempts.push(draftId)
    if (attempts.length === 1) throw new Error('IPC: ProfileSpaceReadinessDeferredError: sidebar pending')
    return 'space'
  }, () => { deferred++ })
  assert.equal(result, 'space')
  assert.deepEqual(attempts, ['one-draft', 'one-draft'])
  assert.equal(deferred, 1)
})

test('packaged setup fails immediately on other errors and after a second deferral', async () => {
  for (const message of ['unexpected failure', 'ProfileSpaceReadinessDeferredError: sidebar pending']) {
    let calls = 0
    const error = new Error(message)
    await assert.rejects(retryDeferredSpaceCreation(async () => { calls++; throw error }), value => value === error)
    assert.equal(calls, message.startsWith('ProfileSpaceReadinessDeferredError:') ? 2 : 1)
  }
})
