import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto'
import { parseSyncMap, type SyncMap } from './sync-model'

export const generateSyncSecret = () => randomBytes(32).toString('base64url')
export function syncKeyId(secret: string): string {
  decodeKey(secret)
  return createHash('sha256').update('radius-sync-key-v1:').update(secret).digest('base64url')
}
function decodeKey(secret: string): Buffer {
  if (!/^[A-Za-z0-9_-]{43}$/.test(secret)) throw new Error('Invalid recovery key')
  const bytes = Buffer.from(secret, 'base64url')
  if (bytes.length !== 32 || bytes.toString('base64url') !== secret) throw new Error('Invalid recovery key')
  return bytes
}
function context(account: string, id: string): Buffer {
  return Buffer.from(JSON.stringify(['radius-sync', 1, account, id]))
}
function documentKey(secret: string, account: string, id: string): Buffer {
  return Buffer.from(hkdfSync('sha256', decodeKey(secret), Buffer.from(account), context(account, id), 32))
}
export function encryptSyncMap(secret: string, account: string, id: string, map: SyncMap): string {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', documentKey(secret, account, id), nonce)
  cipher.setAAD(context(account, id))
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(map), 'utf8'), cipher.final()])
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url')
}
export function decryptSyncMap(secret: string, account: string, id: string, encoded: string): SyncMap {
  const bytes = Buffer.from(encoded, 'base64url')
  if (bytes.length < 29 || bytes.length > 750_000 || bytes.toString('base64url') !== encoded) throw new Error('Invalid encrypted sync document')
  const decipher = createDecipheriv('aes-256-gcm', documentKey(secret, account, id), bytes.subarray(0, 12))
  decipher.setAAD(context(account, id))
  decipher.setAuthTag(bytes.subarray(12, 28))
  return parseSyncMap(JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8')))
}
