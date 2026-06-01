import { createDecipheriv, createHash, pbkdf2Sync } from 'node:crypto'

export function deriveChromiumMacSecret(safeStoragePassword: string): Buffer {
  return pbkdf2Sync(Buffer.from(safeStoragePassword), Buffer.from('saltysalt'), 1003, 16, 'sha1')
}

function encryptedValueToBuffer(encryptedValue: unknown): Buffer {
  if (Buffer.isBuffer(encryptedValue)) return encryptedValue
  if (encryptedValue instanceof Uint8Array) return Buffer.from(encryptedValue)
  if (typeof encryptedValue === 'string' && /^[0-9a-f]+$/i.test(encryptedValue) && encryptedValue.length % 2 === 0) {
    return Buffer.from(encryptedValue, 'hex')
  }
  return Buffer.from([])
}

function decryptChromiumValueBuffer(encryptedValue: unknown, secret: Buffer): Buffer | null {
  const encrypted = encryptedValueToBuffer(encryptedValue)
  if (encrypted.length === 0) return null

  const version = encrypted.subarray(0, 3).toString('utf8')
  if (version !== 'v10' && version !== 'v11' && version !== 'v20') {
    return encrypted
  }

  try {
    const decipher = createDecipheriv('aes-128-cbc', secret, Buffer.alloc(16, 0x20))
    let decrypted = Buffer.concat([
      decipher.update(encrypted.subarray(3)),
      decipher.final(),
    ])
    if (version === 'v20' && decrypted.length > 32) {
      decrypted = decrypted.subarray(32)
    }
    return decrypted
  } catch {
    return null
  }
}

function stripChromiumCookieHostDigest(decrypted: Buffer, hostKey: string): Buffer {
  if (!hostKey || decrypted.length < 32) return decrypted

  const expectedDigest = createHash('sha256').update(hostKey).digest()
  return decrypted.subarray(0, 32).equals(expectedDigest)
    ? decrypted.subarray(32)
    : decrypted
}

export function decryptChromiumValue(encryptedValue: unknown, secret: Buffer): string {
  return decryptChromiumValueBuffer(encryptedValue, secret)?.toString('utf8') ?? ''
}

export function decryptChromiumCookieValue(encryptedValue: unknown, secret: Buffer, hostKey: string): string {
  const decrypted = decryptChromiumValueBuffer(encryptedValue, secret)
  if (!decrypted) return ''
  return stripChromiumCookieHostDigest(decrypted, hostKey).toString('utf8')
}
