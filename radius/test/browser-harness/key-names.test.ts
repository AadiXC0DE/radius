import test from 'node:test'
import assert from 'node:assert/strict'

import { normalizeKeyName } from '../../src/main/features/browser-harness/operations/key-names.ts'
import { parseBrowserRunKeypressInput } from '../../src/main/features/browser-harness/user-runtime/inputs.ts'

test('Playwright key names normalize to printable characters or known specials', () => {
  assert.equal(normalizeKeyName('Space'), ' ')
  assert.equal(normalizeKeyName('SPACE'), ' ')
  assert.equal(normalizeKeyName('Period'), '.')
  assert.equal(normalizeKeyName('Comma'), ',')
  assert.equal(normalizeKeyName('Digit7'), '7')
  assert.equal(normalizeKeyName('KeyA'), 'a')
  assert.equal(normalizeKeyName('Return'), 'Enter')
  assert.equal(normalizeKeyName('Del'), 'Delete')
  assert.equal(normalizeKeyName('Up'), 'ArrowUp')
  assert.equal(normalizeKeyName('x'), 'x')
  assert.equal(normalizeKeyName('F5'), 'F5')
  assert.equal(normalizeKeyName('Bogus'), null)
})

test('keypress input accepts Space and Period (production traces rejected them)', () => {
  assert.equal(parseBrowserRunKeypressInput('Space').key, ' ')
  assert.equal(parseBrowserRunKeypressInput('Period').key, '.')
  assert.deepEqual(parseBrowserRunKeypressInput('Shift+Space'), { key: ' ', modifiers: ['shift'] })
  assert.throws(() => parseBrowserRunKeypressInput('Bogus'), /does not support key Bogus/)
})

test('extended key names: F-keys, Insert, and modifier keys normalize', () => {
  assert.equal(normalizeKeyName('F5'), 'F5')
  assert.equal(normalizeKeyName('f12'), 'F12')
  assert.equal(normalizeKeyName('Insert'), 'Insert')
  assert.equal(normalizeKeyName('Shift'), 'Shift')
  assert.equal(normalizeKeyName('ctrl'), 'Control')
})
