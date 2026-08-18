import assert from 'node:assert/strict'
import test from 'node:test'

import {
  parseWorkOSAuthCallbackUrl,
  validateWorkOSAuthCallbackState,
} from '../../src/main/lib/workos-auth/callback-url'

test('parses a valid WorkOS auth callback with code and state', () => {
  const parsed = parseWorkOSAuthCallbackUrl('radius-workos-auth://callback?code=code_123&state=state_123')

  assert.deepEqual(parsed, {
    ok: true,
    code: 'code_123',
    state: 'state_123',
  })
})

test('rejects a WorkOS auth callback without a code', () => {
  const parsed = parseWorkOSAuthCallbackUrl('radius-workos-auth://callback?state=state_123')

  assert.equal(parsed.ok, false)
  if (!parsed.ok) {
    assert.equal(parsed.isAuthCallback, true)
    assert.match(parsed.error, /No authorization code/)
  }
})

test('surfaces provider callback errors', () => {
  const parsed = parseWorkOSAuthCallbackUrl(
    'radius-workos-auth://callback?error=access_denied&error_description=Denied',
  )

  assert.equal(parsed.ok, false)
  if (!parsed.ok) {
    assert.equal(parsed.isAuthCallback, true)
    assert.equal(parsed.error, 'Denied')
  }
})

test('validates matching callback state', () => {
  assert.deepEqual(validateWorkOSAuthCallbackState('state_123', 'state_123'), { ok: true })
})

test('rejects mismatched callback state', () => {
  const result = validateWorkOSAuthCallbackState('other_state', 'state_123')

  assert.equal(result.ok, false)
  if (!result.ok) {
    assert.match(result.error, /state did not match/)
  }
})
