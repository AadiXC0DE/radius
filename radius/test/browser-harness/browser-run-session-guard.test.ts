import test from 'node:test'
import assert from 'node:assert/strict'

import { getBrowserRunSession } from '../../src/main/features/browser-harness/user-runtime/sandbox/session.ts'
import { makeHarnessContext } from './helpers/session-fakes.ts'

test('release guard state persists across browser_run cells of one session', () => {
  const context = makeHarnessContext({ scopeId: 'guard-scope', conversationId: 'guard-conv' })
  const first = getBrowserRunSession(context)
  assert.deepEqual(first.releaseGuard, { decisiveFailed: false, releaseDeferred: false, decisivePassed: false, gateSatisfied: false })
  assert.equal(first.guardTurnId, null)

  // A red decisive checkpoint recorded in one cell must be visible to the next
  // cell's release guard — the guard object is the same instance.
  first.releaseGuard.decisiveFailed = true
  const second = getBrowserRunSession(context)
  assert.equal(second.releaseGuard, first.releaseGuard)
  assert.equal(second.releaseGuard.decisiveFailed, true)
})

test('sessions do not share release guard state across workspace identities', () => {
  const a = getBrowserRunSession(makeHarnessContext({ profileId: 'guard-profile-a' }))
  const b = getBrowserRunSession(makeHarnessContext({ profileId: 'guard-profile-b' }))
  a.releaseGuard.decisiveFailed = true
  assert.equal(b.releaseGuard.decisiveFailed, false)
})
