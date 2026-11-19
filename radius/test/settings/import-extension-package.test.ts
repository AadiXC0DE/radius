import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { verifyExtensionPackage } from '../../src/main/features/profiles/import/extension-package-verifier'
import { fixtureZIP } from './fixtures/import-zip'
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
const key = pair.publicKey.export({ type: 'spki', format: 'der' })
const hash = createHash('sha256').update(key).digest()
const id = hash
  .toString('hex')
  .slice(0, 32)
  .replace(/[a-f0-9]/g, (c) => String.fromCharCode(97 + parseInt(c, 16)))
const zip = fixtureZIP({
  'manifest.json': '{"name":"Synthetic","version":"1","manifest_version":3}',
})
const varint = (value: number) => {
  const bytes: number[] = []
  while (value > 127) {
    bytes.push((value & 127) | 128)
    value = Math.floor(value / 128)
  }
  return Buffer.from([...bytes, value])
}
const field = (number: number, value: Buffer) =>
  Buffer.concat([varint(number * 8 + 2), varint(value.length), value])
test('CRX2 verifies extension identity and signature; tampering is rejected', () => {
  const signature = sign('sha1', zip, pair.privateKey)
  const header = Buffer.alloc(16)
  header.write('Cr24')
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(key.length, 8)
  header.writeUInt32LE(signature.length, 12)
  const packageBytes = Buffer.concat([header, key, signature, zip])
  assert.deepEqual(verifyExtensionPackage(packageBytes, id).zip, zip)
  assert.throws(() => verifyExtensionPackage(packageBytes, 'a'.repeat(32)))
  packageBytes[packageBytes.length - 1] ^= 1
  assert.throws(() => verifyExtensionPackage(packageBytes, id))
})
test('CRX3 verifies the signed header and zip against the requested publisher key', () => {
  const signed = field(1, hash.subarray(0, 16)),
    length = Buffer.alloc(4)
  length.writeUInt32LE(signed.length)
  const signature = sign(
    'sha256',
    Buffer.concat([Buffer.from('CRX3 SignedData\0'), length, signed, zip]),
    pair.privateKey,
  )
  const proto = Buffer.concat([
    field(2, Buffer.concat([field(1, key), field(2, signature)])),
    field(10000, signed),
  ])
  const header = Buffer.alloc(12)
  header.write('Cr24')
  header.writeUInt32LE(3, 4)
  header.writeUInt32LE(proto.length, 8)
  const packageBytes = Buffer.concat([header, proto, zip])
  assert.deepEqual(verifyExtensionPackage(packageBytes, id).zip, zip)
  packageBytes[packageBytes.length - 1] ^= 1
  assert.throws(() => verifyExtensionPackage(packageBytes, id))
})
