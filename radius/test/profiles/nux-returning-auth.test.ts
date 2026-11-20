import assert from 'node:assert/strict'
import test from 'node:test'
import { startupNativeAuthMode } from '../../src/main/features/nux/nux-returning-auth'

test('first and interrupted setup retain the approved native onboarding flow', async () => {
  assert.equal(await startupNativeAuthMode({ skip: false, onboarding: true, session: () => assert.fail('fresh setup does not need a returning-session read') }), 'onboarding')
})
test('completed/returning setup with missing or expired auth requires native reauthentication', async () => {
  for (const state of ['missing', 'expired']) {
    let strict = false
    assert.equal(await startupNativeAuthMode({ skip: false, onboarding: false, session: async options => { strict = options.rejectIfUnavailable; return { authenticated: false } } }), 'reauth', state)
    assert.equal(strict, true)
  }
})
test('authenticated returning user restores normally without replaying NUX', async () => {
  assert.equal(await startupNativeAuthMode({ skip: false, onboarding: false, session: async () => ({ authenticated: true }) }), null)
})
test('explicit developer skip remains explicit', async () => {
  assert.equal(await startupNativeAuthMode({ skip: true, onboarding: false, session: () => assert.fail('skip') }), null)
})
test('unavailable credential storage remains distinguishable from confirmed sign-out', async () => {
  const error = new Error('Keychain unavailable')
  await assert.rejects(startupNativeAuthMode({ skip: false, onboarding: false, session: async () => { throw error } }), e => e === error)
})
