import assert from 'node:assert/strict'
import test from 'node:test'

import { serviceTierForPiSpeed } from '../../src/main/lib/pi/runtime-extension/policies/service-tier.ts'

test('Pi runtime extension maps Radius speed to explicit OpenAI service tier', () => {
  assert.equal(serviceTierForPiSpeed('fast'), 'priority')
  assert.equal(serviceTierForPiSpeed('standard'), 'default')
  assert.equal(serviceTierForPiSpeed(undefined), 'default')
  assert.equal(serviceTierForPiSpeed('bogus'), 'default')
})
