import test from 'node:test'
import assert from 'node:assert/strict'
import { createCipheriv, createHash } from 'node:crypto'

import {
  decryptChromiumCookieValue,
  decryptChromiumValue,
  deriveChromiumMacSecret,
} from '../../src/main/features/profiles/import/chromium-secret-codec.ts'

function encryptChromiumValue(value: Buffer, secret: Buffer): Buffer {
  const cipher = createCipheriv('aes-128-cbc', secret, Buffer.alloc(16, 0x20))
  return Buffer.concat([
    Buffer.from('v10'),
    cipher.update(value),
    cipher.final(),
  ])
}

test('Chromium cookie decryption strips the host digest used by modern cookie stores', () => {
  const secret = deriveChromiumMacSecret('test safe storage password')
  const hostKey = '.example.com'
  const cookieValue = 'session-value'
  const encrypted = encryptChromiumValue(
    Buffer.concat([
      createHash('sha256').update(hostKey).digest(),
      Buffer.from(cookieValue),
    ]),
    secret,
  )

  assert.equal(decryptChromiumCookieValue(encrypted.toString('hex'), secret, hostKey), cookieValue)
})

test('Chromium cookie decryption handles empty values with only a host digest', () => {
  const secret = deriveChromiumMacSecret('test safe storage password')
  const hostKey = '.example.com'
  const encrypted = encryptChromiumValue(createHash('sha256').update(hostKey).digest(), secret)

  assert.equal(decryptChromiumCookieValue(encrypted.toString('hex'), secret, hostKey), '')
})

test('generic Chromium secret decryption leaves non-cookie payloads intact', () => {
  const secret = deriveChromiumMacSecret('test safe storage password')
  const passwordValue = 'saved-password'
  const encrypted = encryptChromiumValue(Buffer.from(passwordValue), secret)

  assert.equal(decryptChromiumValue(encrypted.toString('hex'), secret), passwordValue)
})
