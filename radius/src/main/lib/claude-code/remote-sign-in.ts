import { execFile, spawn } from 'node:child_process'
import { userInfo } from 'node:os'
import { promisify } from 'node:util'

import {
  parseStoredRemoteToken,
  readKeychainPassword,
  REMOTE_TOKEN_KEYCHAIN_SERVICE,
  serializeStoredRemoteToken,
  type StoredRemoteToken,
} from './remote-auth.ts'

const execFileAsync = promisify(execFile)

/**
 * The sign-in Claude Code uses on other Macs: made once in Settings, kept in
 * this Mac's keychain, and handed to each Claude Code process there when it
 * starts (see remote-auth.ts). It is the one-year, inference-only token
 * `claude setup-token` prints, so nothing has to be signed in on the other Mac.
 */
export type RemoteSignInStatus =
  | { state: 'signed-out' }
  | { state: 'signing-in' }
  | { state: 'expired'; expiresAt: number }
  | { state: 'signed-in'; expiresAt?: number }

export interface RemoteSignInResult {
  ok: boolean
  canceled?: boolean
  message?: string
}

export interface RemoteSignInDependencies {
  /** Runs the browser sign-in and returns the token; rejects with an `AbortError` when canceled. */
  requestToken: (signal: AbortSignal) => Promise<{ token: string; expiresAt: number }>
  readKeychain?: (service: string) => Promise<string | null>
  writeKeychain?: (service: string, value: string) => Promise<void>
  deleteKeychain?: (service: string) => Promise<void>
  now?: () => number
}

function keychainAccount(): string {
  const account = userInfo().username
  // The name is written into a `security` command read from stdin.
  if (!/^[A-Za-z0-9._@-]+$/.test(account)) throw new Error('This account name cannot be used with the keychain.')
  return account
}

/**
 * The value travels on stdin: a command line is visible to every process on
 * this Mac. `-U` replaces an earlier item instead of failing on it.
 */
async function writeKeychainPassword(service: string, value: string): Promise<void> {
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
      else reject(new Error(`The keychain did not accept the sign-in${stderr.trim() ? ` (${stderr.trim().split('\n')[0]})` : ''}.`))
    })
    child.stdin.on('error', () => {})
    child.stdin.end(`add-generic-password -U -a "${account}" -s "${service}" -X ${hex}\n`)
  })
}

async function deleteKeychainPassword(service: string): Promise<void> {
  try {
    await execFileAsync('/usr/bin/security', ['delete-generic-password', '-s', service, '-a', keychainAccount()], { timeout: 10_000 })
  } catch (error) {
    // 44: there was no such item, which is what was asked for.
    if ((error as { code?: unknown }).code !== 44) throw error
  }
}

export class RemoteClaudeSignIn {
  private pending: AbortController | null = null
  private cached: { stored: StoredRemoteToken | null; readAt: number } | null = null

  constructor(private readonly deps: RemoteSignInDependencies) {}

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  /** Settings redraws often; the keychain is read at most every few seconds. */
  private async stored(): Promise<StoredRemoteToken | null> {
    if (this.cached && this.now() - this.cached.readAt < 5_000) return this.cached.stored
    const stored = parseStoredRemoteToken(await (this.deps.readKeychain ?? readKeychainPassword)(REMOTE_TOKEN_KEYCHAIN_SERVICE))
    this.cached = { stored, readAt: this.now() }
    return stored
  }

  async status(): Promise<RemoteSignInStatus> {
    if (this.pending) return { state: 'signing-in' }
    const stored = await this.stored()
    if (!stored) return { state: 'signed-out' }
    if (stored.expiresAt !== undefined && stored.expiresAt <= this.now()) return { state: 'expired', expiresAt: stored.expiresAt }
    return stored.expiresAt !== undefined ? { state: 'signed-in', expiresAt: stored.expiresAt } : { state: 'signed-in' }
  }

  /** One sign-in at a time; a second request joins nothing and reports that one is open. */
  async signIn(): Promise<RemoteSignInResult> {
    if (this.pending) return { ok: false, message: 'A sign-in is already open in your browser.' }
    const controller = new AbortController()
    this.pending = controller
    try {
      const minted = await this.deps.requestToken(controller.signal)
      if (controller.signal.aborted) return { ok: false, canceled: true }
      const value = serializeStoredRemoteToken({ token: minted.token, expiresAt: minted.expiresAt })
      await (this.deps.writeKeychain ?? writeKeychainPassword)(REMOTE_TOKEN_KEYCHAIN_SERVICE, value)
      this.cached = null
      // What was written must be what the next session reads.
      if ((await this.stored())?.token !== minted.token) {
        return { ok: false, message: 'The sign-in could not be read back from the keychain.' }
      }
      return { ok: true }
    } catch (error) {
      if (controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')) return { ok: false, canceled: true }
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    } finally {
      if (this.pending === controller) this.pending = null
    }
  }

  cancel(): void {
    this.pending?.abort()
  }

  async signOut(): Promise<void> {
    this.cancel()
    await (this.deps.deleteKeychain ?? deleteKeychainPassword)(REMOTE_TOKEN_KEYCHAIN_SERVICE)
    this.cached = null
  }
}
