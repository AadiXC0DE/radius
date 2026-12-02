import { execFile, spawn } from 'node:child_process'
import { userInfo } from 'node:os'
import { promisify } from 'node:util'

import {
  parseStoredRemoteToken,
  readKeychainItem,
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
  /** Waiting for the person in the browser. */
  | { state: 'signing-in' }
  /** The browser handed the token over and it is being written to the keychain. */
  | { state: 'saving' }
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
  /** Null when there is no item; throws when the keychain could not be read. */
  readKeychain?: (service: string) => Promise<string | null>
  writeKeychain?: (service: string, value: string) => Promise<void>
  deleteKeychain?: (service: string) => Promise<void>
  /** Optional hook called after a successful sign-in to sync the credential to the GCP Control Plane. */
  onSignedIn?: (minted: { token: string; expiresAt: number }, signal: AbortSignal) => Promise<void> | void
  /** Optional hook called after signing out to delete the credential from the GCP Control Plane. */
  onSignedOut?: () => Promise<void> | void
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
  /** The sign-in under way, from the browser to the end of the save; aborting it is what Cancel does. */
  private pending: AbortController | null = null
  /** In-flight or queued background cloud backfills; aborted immediately by signOut so sign-out always wins. */
  private readonly pendingBackfills = new Set<AbortController>()
  /** The browser part is over and the token is being written. */
  private saving = false
  private cached: { stored: StoredRemoteToken | null; readAt: number } | null = null
  /** Bumped by every write and delete, so a read that started before one never fills the cache after it. */
  private keychainVersion = 0
  private keychainWork: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: RemoteSignInDependencies) {}

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  /** Writes and deletes run one at a time, in the order they were asked for. */
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = this.keychainWork.then(work, work)
    this.keychainWork = run.catch(() => {})
    return run
  }

  private changed(): void {
    this.keychainVersion += 1
    this.cached = null
  }

  /** Settings redraws often; the keychain is read at most every few seconds. */
  private async stored(): Promise<StoredRemoteToken | null> {
    for (;;) {
      if (this.cached && this.now() - this.cached.readAt < 5_000) return this.cached.stored
      const version = this.keychainVersion
      let raw: string | null
      try {
        raw = await (this.deps.readKeychain ?? readKeychainItem)(REMOTE_TOKEN_KEYCHAIN_SERVICE)
      } catch {
        // Unreadable right now: nothing to show, and nothing worth remembering.
        return null
      }
      const stored = parseStoredRemoteToken(raw)
      // The item changed while it was being read: what came back may be the old one.
      if (version !== this.keychainVersion) continue
      this.cached = { stored, readAt: this.now() }
      return stored
    }
  }

  async status(): Promise<RemoteSignInStatus> {
    if (this.saving) return { state: 'saving' }
    if (this.pending) return { state: 'signing-in' }
    const stored = await this.stored()
    if (!stored) return { state: 'signed-out' }
    if (stored.expiresAt !== undefined && stored.expiresAt <= this.now()) return { state: 'expired', expiresAt: stored.expiresAt }
    return stored.expiresAt !== undefined ? { state: 'signed-in', expiresAt: stored.expiresAt } : { state: 'signed-in' }
  }

  /**
   * One sign-in at a time; a second request starts nothing and says one is
   * under way. `onSaving` fires when the browser part is over, so whoever
   * shows the state can redraw.
   */
  async signIn(options: { onSaving?: () => void } = {}): Promise<RemoteSignInResult> {
    if (this.pending) return { ok: false, message: 'A sign-in is already under way.' }
    const controller = new AbortController()
    const canceled: RemoteSignInResult = { ok: false, canceled: true }
    this.pending = controller
    try {
      const minted = await this.deps.requestToken(controller.signal)
      if (controller.signal.aborted) return canceled
      this.saving = true
      options.onSaving?.()
      return await this.exclusive(async () => {
        const write = this.deps.writeKeychain ?? writeKeychainPassword
        // What is there now is what a failed or canceled save puts back. If it
        // cannot be read, "nothing" would be a guess, so nothing is written.
        let previous: string | null
        try {
          previous = await (this.deps.readKeychain ?? readKeychainItem)(REMOTE_TOKEN_KEYCHAIN_SERVICE)
        } catch {
          return { ok: false, message: 'The keychain could not be read, so the sign-in was not saved. Unlock it and try again.' }
        }
        if (controller.signal.aborted) return canceled
        let failure: RemoteSignInResult | null = null
        try {
          await write(REMOTE_TOKEN_KEYCHAIN_SERVICE, serializeStoredRemoteToken({ token: minted.token, expiresAt: minted.expiresAt, savedAt: this.now() }))
          this.changed()
          // What was written must be what the next session reads.
          if ((await this.stored())?.token !== minted.token) {
            failure = { ok: false, message: 'The sign-in could not be read back from the keychain.' }
          }
        } catch (error) {
          failure = { ok: false, message: error instanceof Error ? error.message : String(error) }
        }
        // Nothing below this line waits, so a sign-in ends one of two ways:
        // finished and stored, or not finished with the keychain as it was.
        if (!failure && !controller.signal.aborted) {
          let syncedCloud = false
          try {
            await this.deps.onSignedIn?.(minted, controller.signal)
            syncedCloud = Boolean(this.deps.onSignedIn)
          } catch (error) {
            if (!controller.signal.aborted) {
              failure = { ok: false, message: error instanceof Error ? error.message : String(error) }
            }
          }
          if (!failure && !controller.signal.aborted) {
            return { ok: true }
          }
          // Only undo a cloud write that this attempt actually made; if replacing an
          // earlier sign-in, restore the previous token instead of signing cloud out.
          if (syncedCloud) {
            const previousToken = parseStoredRemoteToken(previous)
            try {
              if (previousToken?.expiresAt !== undefined) {
                await this.deps.onSignedIn?.({ token: previousToken.token, expiresAt: previousToken.expiresAt }, new AbortController().signal)
              } else if (previous === null) {
                await this.deps.onSignedOut?.()
              }
            } catch {
              // Best effort cleanup on cancel/rollback.
            }
          }
        }
        try {
          if (previous === null) await (this.deps.deleteKeychain ?? deleteKeychainPassword)(REMOTE_TOKEN_KEYCHAIN_SERVICE)
          else await write(REMOTE_TOKEN_KEYCHAIN_SERVICE, previous)
        } catch {
          // Saying "canceled" here would hide a token that is still in the keychain.
          return { ok: false, message: 'The new sign-in could not be removed from the keychain. Choose Sign Out to remove it.' }
        } finally {
          this.changed()
        }
        return controller.signal.aborted ? canceled : failure ?? canceled
      })
    } catch (error) {
      if (controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')) return canceled
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    } finally {
      if (this.pending === controller) this.pending = null
      this.saving = false
    }
  }

  /**
   * Stops the sign-in that is under way, at any point before it is finished:
   * waiting in the browser, or already writing the token (the write is undone).
   */
  cancel(): void {
    this.pending?.abort()
  }

  /**
   * Runs a background cloud-credential sync serialized on the same queue as sign-in
   * and sign-out. Calling `signOut()` aborts the provided signal immediately (even
   * if still queued) and waits for this work to settle before deleting local and
   * cloud credentials.
   */
  async runExclusiveCredentialSync<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
    const controller = new AbortController()
    this.pendingBackfills.add(controller)
    try {
      return await this.exclusive(async () => {
        if (controller.signal.aborted) return undefined
        return await work(controller.signal)
      })
    } finally {
      this.pendingBackfills.delete(controller)
    }
  }

  /** Cancels a sign-in or cloud backfill that is under way and runs after its keychain work, so signing out always wins. */
  async signOut(): Promise<void> {
    this.cancel()
    for (const backfill of this.pendingBackfills) backfill.abort()
    await this.exclusive(async () => {
      await (this.deps.deleteKeychain ?? deleteKeychainPassword)(REMOTE_TOKEN_KEYCHAIN_SERVICE)
      this.changed()
      try {
        await this.deps.onSignedOut?.()
      } catch {
        // Local sign-out always succeeds even if cloud control plane is unreachable.
      }
    })
  }
}
