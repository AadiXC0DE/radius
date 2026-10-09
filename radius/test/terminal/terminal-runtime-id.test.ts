import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import test from 'node:test'
import { createTerminalRuntimeId } from '../../src/renderer/features/terminal/terminal-runtime-id.ts'

test('terminal identities use native UUIDs when available', t => {
  const expected = '11111111-2222-4333-8444-555555555555'
  t.mock.method(crypto, 'randomUUID', () => expected)
  assert.equal(createTerminalRuntimeId(), expected)
})

test('packaged views generate distinct random identities without randomUUID', t => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto')!
  Object.defineProperty(globalThis, 'crypto', { configurable: true,
    value: { getRandomValues: webcrypto.getRandomValues.bind(webcrypto) } })
  t.after(() => Object.defineProperty(globalThis, 'crypto', descriptor))
  const ids = Array.from({ length: 100 }, () => createTerminalRuntimeId())
  assert.equal(new Set(ids).size, ids.length)
  for (const id of ids) assert.match(id, /^[0-9a-f]{32}$/)
})

test('terminal identity generation does not silently fall back to weak randomness', t => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto')!
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: {} })
  t.after(() => Object.defineProperty(globalThis, 'crypto', descriptor))
  assert.throws(createTerminalRuntimeId, /random value generation/)
})
