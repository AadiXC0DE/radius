import { execFile, spawn } from 'node:child_process'
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign as cryptoSign,
  type KeyObject,
} from 'node:crypto'
import { userInfo } from 'node:os'
import { promisify } from 'node:util'

import type { CloudAgentPublicJwk } from '@inspector/contracts/cloud-agents'

const execFileAsync = promisify(execFile)

/**
 * Keychain-backed asymmetric Proof-of-Possession (PoP) keypair manager for:
 * - Primary Mac Device Key (`d_<32 hex>`, P-256 / ES256) used to authenticate
 *   sensitive GCP Control Plane actions alongside the user's WorkOS JWT.
 * - Unattended Amika Mac Machine Key (`m_<32 hex>`, Ed25519 / EdDSA) used to
 *   exchange signed PoP assertions for short-lived Egress Gateway tokens.
 */
export const DEVICE_POP_KEYCHAIN_SERVICE = 'Radius Cloud Device PoP Key'
export const MACHINE_POP_KEYCHAIN_SERVICE = 'Radius Cloud Machine PoP Key'

export interface StoredPopKeyRecord {
  subjectId: string
  alg: 'ES256' | 'EdDSA'
  privateKeyPem: string
  publicJwk: CloudAgentPublicJwk
}

export interface PopKeyStorage {
  read(service: string): Promise<string | null>
  write(service: string, value: string): Promise<void>
  delete(service: string): Promise<void>
}

function keychainAccount(): string {
  const account = userInfo().username
  if (!/^[A-Za-z0-9._@-]+$/.test(account)) throw new Error('Invalid macOS account name for Keychain')
  return account
}

export const macosKeychainPopStorage: PopKeyStorage = {
  async read(service: string): Promise<string | null> {
    if (process.platform !== 'darwin') return null
    try {
      const { stdout } = await execFileAsync(
        '/usr/bin/security',
        ['find-generic-password', '-s', service, '-a', keychainAccount(), '-w'],
        { timeout: 10_000, maxBuffer: 1024 * 1024 },
      )
      return stdout.trim() || null
    } catch (error) {
      if ((error as { code?: unknown }).code === 44) return null
      throw error
    }
  },
  async write(service: string, value: string): Promise<void> {
    if (process.platform !== 'darwin') throw new Error('macOS Keychain is unavailable on this platform')
    const account = keychainAccount()
    const hex = Buffer.from(value, 'utf8').toString('hex')
    await new Promise<void>((resolve, reject) => {
      const child = spawn('/usr/bin/security', ['-i'], { stdio: ['pipe', 'ignore', 'pipe'] })
      let stderr = ''
      const timer = setTimeout(() => child.kill('SIGKILL'), 10_000)
      child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8') })
      child.on('error', (error) => { clearTimeout(timer); reject(error) })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (code === 0) resolve()
        else reject(new Error(`Keychain write failed${stderr.trim() ? `: ${stderr.trim().split('\n')[0]}` : ''}`))
      })
      child.stdin.on('error', () => {})
      child.stdin.end(`add-generic-password -U -a "${account}" -s "${service}" -X ${hex}\n`)
    })
  },
  async delete(service: string): Promise<void> {
    if (process.platform !== 'darwin') return
    try {
      await execFileAsync(
        '/usr/bin/security',
        ['delete-generic-password', '-s', service, '-a', keychainAccount()],
        { timeout: 10_000 },
      )
    } catch (error) {
      if ((error as { code?: unknown }).code !== 44) throw error
    }
  },
}

export function generatePopKeyRecord(kind: 'device' | 'machine', existingSubjectId?: string): StoredPopKeyRecord {
  if (kind === 'device') {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    const raw = publicKey.export({ format: 'jwk' }) as { x: string; y: string }
    const subjectId = existingSubjectId ?? `d_${randomBytes(16).toString('hex')}`
    return {
      subjectId,
      alg: 'ES256',
      privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }) as string,
      publicJwk: { kty: 'EC', crv: 'P-256', x: raw.x, y: raw.y, alg: 'ES256', use: 'sig' },
    }
  }
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const raw = publicKey.export({ format: 'jwk' }) as { x: string }
  const subjectId = existingSubjectId ?? `m_${randomBytes(16).toString('hex')}`
  return {
    subjectId,
    alg: 'EdDSA',
    privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }) as string,
    publicJwk: { kty: 'OKP', crv: 'Ed25519', x: raw.x, alg: 'EdDSA', use: 'sig' },
  }
}

const popKeyQueues = new WeakMap<PopKeyStorage, Map<string, Promise<unknown>>>()

function serializePopKeyAccess<T>(
  storage: PopKeyStorage,
  service: string,
  work: () => Promise<T>,
): Promise<T> {
  let byService = popKeyQueues.get(storage)
  if (!byService) {
    byService = new Map()
    popKeyQueues.set(storage, byService)
  }
  const previous = byService.get(service) ?? Promise.resolve()
  const next = previous.then(work, work)
  const settled = next.then(() => undefined, () => undefined)
  byService.set(service, settled)
  return next
}

export async function getOrCreatePopKey(options: {
  kind: 'device' | 'machine'
  subjectId?: string
  storage?: PopKeyStorage
}): Promise<{ record: StoredPopKeyRecord; created: boolean }> {
  const storage = options.storage ?? macosKeychainPopStorage
  const service = options.kind === 'device' ? DEVICE_POP_KEYCHAIN_SERVICE : MACHINE_POP_KEYCHAIN_SERVICE
  return await serializePopKeyAccess(storage, service, async () => {
    const raw = await storage.read(service)
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as StoredPopKeyRecord
        if (
          typeof parsed.subjectId === 'string'
          && typeof parsed.privateKeyPem === 'string'
          && parsed.publicJwk
          && (!options.subjectId || parsed.subjectId === options.subjectId)
        ) {
          // Confirm private key parses cleanly before returning.
          createPublicKey(createPrivateKey(parsed.privateKeyPem))
          return { record: parsed, created: false }
        }
      } catch {
        // Corrupt item: regenerate below.
      }
    }
    const record = generatePopKeyRecord(options.kind, options.subjectId)
    await storage.write(service, JSON.stringify(record))
    return { record, created: true }
  })
}

export function createPopAssertion(options: {
  record: StoredPopKeyRecord
  audience: 'radius-control-plane' | 'radius-proxy-exchange'
  method: string
  path: string
  rawBody: string
  nowMs?: number
}): string {
  const headerB64 = Buffer.from(JSON.stringify({ alg: options.record.alg, typ: 'radius-pop+jwt' }), 'utf8').toString('base64url')
  const claims = {
    sub: options.record.subjectId,
    aud: options.audience,
    htm: options.method.toUpperCase(),
    htu: options.path,
    bsh: createHash('sha256').update(options.rawBody).digest('base64url'),
    iat: Math.floor((options.nowMs ?? Date.now()) / 1000),
    jti: randomUUID(),
  }
  const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url')
  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8')
  const privateKey: KeyObject = createPrivateKey(options.record.privateKeyPem)
  const sig = options.record.alg === 'ES256'
    ? cryptoSign('sha256', signingInput, { key: privateKey, dsaEncoding: 'ieee-p1363' })
    : cryptoSign(null, signingInput, privateKey)
  return `${headerB64}.${payloadB64}.${sig.toString('base64url')}`
}
