import * as electron from 'electron'
import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'

import { SecureJsonStoreTransientCryptoError } from './secure-json-store-errors.ts'
import {
  SecureJsonStoreTimeoutError,
  withSecureJsonStoreTimeout,
} from './secure-json-store-timeout.ts'
import {
  secureJsonStoreBufferLooksPlaintext,
  shouldAllowSecureJsonStorePlaintextRead,
} from './secure-json-store-plaintext.ts'

const { app, safeStorage } = electron

export type SecureJsonStoreDiscardDetail = {
  fileName: string
  bytes: number
  reason: 'decrypt-or-parse-error' | 'schema-validation-failed'
  looksPlaintext: boolean
  encryptionAvailable: boolean
  message?: string
  // Set on decrypt failures that were condemned only after the keychain
  // round-tripped a canary with its current key — the file, not the keychain,
  // is the problem (key rotated or ciphertext corrupt).
  keychainHealthy?: boolean
  // Where the undecryptable file was moved so it survives future save()s.
  preservedAs?: string
}

export type SecureJsonStoreReadTransientDetail = {
  kind: 'timeout' | 'decrypt-failed'
  fileName: string
  bytes: number
  looksPlaintext: boolean
  message: string
}

type StoreOptions<T> = {
  fileName: string
  validate: (value: unknown) => value is T
  // Invoked when a store file EXISTS on disk but its contents had to be
  // discarded (decrypt/parse/validation failure). Callers that persist
  // user-visible state (e.g. the WorkOS session) should report this to
  // telemetry — from the user's perspective it is silent data loss.
  onExistingStateDiscarded?: (detail: SecureJsonStoreDiscardDetail) => void
  // Invoked when reading an existing store file failed TRANSIENTLY (the
  // keychain was slow, stuck, or unhealthy — not the data invalid): load()
  // rejects with a SecureJsonStoreTransientCryptoError instead of returning
  // null, nothing is cached, and the next load() retries.
  onReadTransientFailure?: (detail: SecureJsonStoreReadTransientDetail) => void
  // Waits between in-load decrypt retries while the keychain is unhealthy
  // (post-update code-signature re-verification usually clears in seconds).
  // Tests pass [] to fail fast.
  decryptRetryDelaysMs?: number[]
}

// Two retries, ~4.5s total: long enough to outlast the post-auto-update
// keychain ACL window in the field, short enough that startup callers
// awaiting getSession() are not visibly hung.
const DEFAULT_DECRYPT_RETRY_DELAYS_MS = [1_500, 3_000]

// The keychain rejected the decrypt outright (as opposed to timing out, or
// the decrypted text failing JSON parse/validation). Only these failures are
// candidates for the transient-keychain treatment: a denial during the
// post-update signature re-verification window looks EXACTLY like a wrong
// key, so the caller must probe keychain health before condemning the file.
class DecryptStepError extends Error {
  constructor(message: string, readonly failure?: unknown) {
    super(message)
    this.name = 'DecryptStepError'
  }
}

export class SecureJsonStoreDecryptFailedError extends SecureJsonStoreTransientCryptoError {
  constructor(fileName: string, cause?: unknown) {
    super(
      `Secure JSON store decrypt failed for ${fileName} while the keychain was unhealthy; treating as transient`,
      cause === undefined ? undefined : { cause },
    )
    this.name = 'SecureJsonStoreDecryptFailedError'
  }
}

type SecureJsonStoreSafeStorageRuntime = {
  decryptStringAsync?: (encrypted: Buffer) => Promise<{ result: string }>
  encryptStringAsync?: (plainText: string) => Promise<Buffer>
  isAsyncEncryptionAvailable?: () => boolean | Promise<boolean>
  decryptString?: (encrypted: Buffer) => string
  encryptString?: (plainText: string) => Buffer
  isEncryptionAvailable?: () => boolean
}

export type SecureJsonStoreRuntime = {
  app: Pick<typeof app, 'getPath' | 'isPackaged' | 'isReady' | 'whenReady'>
  safeStorage: SecureJsonStoreSafeStorageRuntime
}

const defaultRuntime: SecureJsonStoreRuntime = {
  app,
  safeStorage,
}

function fallbackUserDataPath(): string {
  const explicit = process.env.RADIUS_USER_DATA_PATH?.trim()
  return explicit || process.cwd()
}

function fallbackAppRuntime(): SecureJsonStoreRuntime['app'] {
  return {
    getPath: (name) => name === 'userData' ? fallbackUserDataPath() : process.cwd(),
    isPackaged: false,
    isReady: () => true,
    whenReady: async () => undefined,
  }
}

function fallbackSafeStorageRuntime(): SecureJsonStoreRuntime['safeStorage'] {
  return {
    isAsyncEncryptionAvailable: () => false,
    isEncryptionAvailable: () => false,
  }
}

function hasAsyncSafeStorageRuntime(
  runtime: SecureJsonStoreRuntime['safeStorage'] | undefined,
): runtime is Required<Pick<
  SecureJsonStoreSafeStorageRuntime,
  'decryptStringAsync' | 'encryptStringAsync' | 'isAsyncEncryptionAvailable'
>> & SecureJsonStoreSafeStorageRuntime {
  return typeof runtime?.isAsyncEncryptionAvailable === 'function'
    && typeof runtime.encryptStringAsync === 'function'
    && typeof runtime.decryptStringAsync === 'function'
}

function hasSyncSafeStorageRuntime(
  runtime: SecureJsonStoreRuntime['safeStorage'] | undefined,
): runtime is Required<Pick<
  SecureJsonStoreSafeStorageRuntime,
  'decryptString' | 'encryptString' | 'isEncryptionAvailable'
>> & SecureJsonStoreSafeStorageRuntime {
  return typeof runtime?.isEncryptionAvailable === 'function'
    && typeof runtime.encryptString === 'function'
    && typeof runtime.decryptString === 'function'
}

function normalizeRuntime(runtime: SecureJsonStoreRuntime): SecureJsonStoreRuntime {
  const safeStorageRuntime = hasAsyncSafeStorageRuntime(runtime.safeStorage)
    || hasSyncSafeStorageRuntime(runtime.safeStorage)
    ? runtime.safeStorage
    : fallbackSafeStorageRuntime()

  return {
    app: runtime.app?.isReady && runtime.app?.whenReady && runtime.app?.getPath
      ? runtime.app
      : fallbackAppRuntime(),
    safeStorage: safeStorageRuntime,
  }
}

type SecureJsonStoreEncryptionMode = 'async' | 'sync'

type SecureJsonStoreEncryptionOperation = 'availability' | 'encrypt' | 'decrypt'

function secureJsonStoreErrorMessage(error: unknown): string | undefined {
  if (!error) return undefined
  return error instanceof Error ? error.message : String(error)
}

export class SecureJsonStore<T> {
  private cached: T | null = null
  private cacheLoaded = false
  private loadPromise: Promise<T | null> | null = null
  // save() and clear() apply strictly in call order. An atomic save renames
  // its temporary file into place LAST, so an unordered clear() that unlinks
  // the destination first would be undone when the rename lands — a WorkOS
  // refresh racing sign-out would put the cleared session back on disk.
  private writeQueue: Promise<void> = Promise.resolve()
  private readonly runtime: SecureJsonStoreRuntime

  constructor(
    private readonly options: StoreOptions<T>,
    runtime: SecureJsonStoreRuntime = defaultRuntime,
  ) {
    this.runtime = normalizeRuntime(runtime)
  }

  private async waitForAppReady(): Promise<void> {
    if (!this.runtime.app.isReady()) {
      await this.runtime.app.whenReady()
    }
  }

  private filePath(): string {
    return join(this.runtime.app.getPath('userData'), this.options.fileName)
  }

  private async asyncEncryptionAvailable(): Promise<boolean> {
    if (!hasAsyncSafeStorageRuntime(this.runtime.safeStorage)) return false

    // The @sandbox-technologies/electron fork's isAsyncEncryptionAvailable()
    // returns a Promise<boolean> (upstream's is sync). Await through either
    // shape, but timebox it like real crypto: macOS safeStorage can hang before
    // encrypt/decrypt ever starts.
    return await withSecureJsonStoreTimeout(
      Promise.resolve(this.runtime.safeStorage.isAsyncEncryptionAvailable()),
      {
        fileName: this.options.fileName,
        operation: 'availability',
      },
    )
  }

  private async encryptionMode(operation: SecureJsonStoreEncryptionOperation): Promise<SecureJsonStoreEncryptionMode | null> {
    const asyncApiAvailable = hasAsyncSafeStorageRuntime(this.runtime.safeStorage)
    const syncApiAvailable = hasSyncSafeStorageRuntime(this.runtime.safeStorage)
    let asyncAvailabilityError: unknown = null
    let asyncAvailable = false
    try {
      asyncAvailable = await this.asyncEncryptionAvailable()
      if (asyncAvailable) return 'async'
    } catch (error) {
      asyncAvailabilityError = error
    }

    let syncAvailabilityError: unknown = null
    let syncAvailable = false
    try {
      if (syncApiAvailable && hasSyncSafeStorageRuntime(this.runtime.safeStorage)) {
        syncAvailable = this.runtime.safeStorage.isEncryptionAvailable()
      }
      if (syncAvailable) return 'sync'
    } catch (error) {
      syncAvailabilityError = error
    }

    console.warn('[browser-shell:secure-json-store] encryption unavailable', {
      fileName: this.options.fileName,
      operation,
      platform: process.platform,
      isPackaged: this.runtime.app.isPackaged,
      appReady: this.runtime.app.isReady(),
      asyncApiAvailable,
      asyncAvailable,
      asyncAvailabilityError: secureJsonStoreErrorMessage(asyncAvailabilityError),
      syncApiAvailable,
      syncAvailable,
      syncAvailabilityError: secureJsonStoreErrorMessage(syncAvailabilityError),
    })

    if (asyncAvailabilityError) throw asyncAvailabilityError
    if (syncAvailabilityError) throw syncAvailabilityError
    return null
  }

  private async encryptionAvailable(): Promise<boolean> {
    return (await this.encryptionMode('availability')) !== null
  }

  private async encrypt(plaintext: string): Promise<Buffer> {
    const mode = await this.encryptionMode('encrypt')
    if (mode === 'async' && hasAsyncSafeStorageRuntime(this.runtime.safeStorage)) {
      return await withSecureJsonStoreTimeout(
        this.runtime.safeStorage.encryptStringAsync(plaintext),
        {
          fileName: this.options.fileName,
          operation: 'encrypt',
        },
      )
    }
    if (mode === 'sync' && hasSyncSafeStorageRuntime(this.runtime.safeStorage)) {
      return this.runtime.safeStorage.encryptString(plaintext)
    }
    throw new Error(`Secure JSON store encryption unavailable for ${this.options.fileName}; refusing to write plaintext`)
  }

  private async decrypt(buffer: Buffer): Promise<string> {
    let mode: SecureJsonStoreEncryptionMode | null
    try {
      mode = await this.encryptionMode('decrypt')
    } catch (error) {
      if (error instanceof SecureJsonStoreTimeoutError) throw error
      throw new DecryptStepError(secureJsonStoreErrorMessage(error) ?? 'availability check failed', error)
    }
    if (mode === 'async' && hasAsyncSafeStorageRuntime(this.runtime.safeStorage)) {
      try {
        const decrypted = await withSecureJsonStoreTimeout(
          this.runtime.safeStorage.decryptStringAsync(buffer),
          {
            fileName: this.options.fileName,
            operation: 'decrypt',
          },
        )
        return decrypted.result
      } catch (error) {
        if (error instanceof SecureJsonStoreTimeoutError) throw error
        throw new DecryptStepError(secureJsonStoreErrorMessage(error) ?? 'decrypt failed', error)
      }
    }
    if (mode === 'sync' && hasSyncSafeStorageRuntime(this.runtime.safeStorage)) {
      try {
        return this.runtime.safeStorage.decryptString(buffer)
      } catch (error) {
        throw new DecryptStepError(secureJsonStoreErrorMessage(error) ?? 'decrypt failed', error)
      }
    }
    throw new DecryptStepError(`Secure JSON store encryption unavailable for ${this.options.fileName}; cannot decrypt existing state`)
  }

  // Round-trip a canary through safeStorage with the CURRENT key. If this
  // fails, the keychain itself is unhealthy (locked, denying, or still
  // re-verifying the post-update code signature) and stored ciphertext must
  // not be blamed for a failed decrypt.
  private async keychainCanaryHealthy(): Promise<boolean> {
    const canary = `radius-secure-json-store-canary:${this.options.fileName}`
    try {
      return (await this.decrypt(await this.encrypt(canary))) === canary
    } catch {
      return false
    }
  }

  // Move an undecryptable file aside instead of leaving it in place: the next
  // save() would otherwise overwrite ciphertext that a later launch (or a
  // support session) might still be able to recover. Timestamped so repeated
  // discards never overwrite an earlier preserved copy.
  private async preserveUndecryptableFile(): Promise<string | undefined> {
    const filePath = this.filePath()
    const preservedPath = `${filePath}.undecryptable-${Date.now()}`
    try {
      await fs.rename(filePath, preservedPath)
      return preservedPath
    } catch (error) {
      console.warn('[browser-shell:secure-json-store] failed to preserve undecryptable secure store file', {
        fileName: this.options.fileName,
        message: error instanceof Error ? error.message : String(error),
      })
      return undefined
    }
  }

  async load(): Promise<T | null> {
    if (this.cacheLoaded) return this.cached
    if (this.loadPromise) return this.loadPromise
    this.loadPromise = this.loadFresh().finally(() => {
      this.loadPromise = null
    })
    return this.loadPromise
  }

  private async loadFresh(): Promise<T | null> {
    await this.waitForAppReady()
    this.cached = await this.readFromDisk()
    this.cacheLoaded = true
    return this.cached
  }

  private enqueueWrite<R>(operation: () => Promise<R>): Promise<R> {
    const run = this.writeQueue.then(operation)
    // A failed write must not poison the queue for later operations.
    this.writeQueue = run.then(() => undefined, () => undefined)
    return run
  }

  save(value: T): Promise<void> {
    return this.enqueueWrite(() => this.saveNow(value))
  }

  clear(): Promise<void> {
    return this.enqueueWrite(() => this.clearNow())
  }

  private async saveNow(value: T): Promise<void> {
    await this.waitForAppReady()
    const plaintext = JSON.stringify(value)
    const filePath = this.filePath()
    await fs.mkdir(dirname(filePath), { recursive: true })

    const encrypted = await this.encrypt(plaintext)
    // Never truncate the last good auth/session file before a new write has
    // completed. A partial write (notably ENOSPC) must leave it recoverable.
    const temporaryPath = `${filePath}.${randomUUID()}.tmp`
    const file = await fs.open(temporaryPath, 'wx', 0o600)
    try {
      await file.writeFile(encrypted)
      await file.sync()
      await file.close()
      await fs.rename(temporaryPath, filePath)
    } finally {
      await file.close().catch(() => {})
      await fs.unlink(temporaryPath).catch(() => {})
    }

    this.cached = value
    this.cacheLoaded = true
  }

  private async clearNow(): Promise<void> {
    await this.waitForAppReady()
    try {
      await fs.unlink(this.filePath())
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        throw error
      }
    }
    this.cached = null
    this.cacheLoaded = true
  }

  private async decode(buffer: Buffer): Promise<string> {
    if (secureJsonStoreBufferLooksPlaintext(buffer)) {
      if (!shouldAllowSecureJsonStorePlaintextRead({ isPackaged: this.runtime.app.isPackaged })) {
        throw new Error(`Plaintext secure JSON store read is disabled for packaged app: ${this.options.fileName}`)
      }
      return buffer.toString('utf8')
    }

    return await this.decrypt(buffer)
  }

  private async readFromDisk(): Promise<T | null> {
    let buffer: Buffer
    try {
      buffer = await fs.readFile(this.filePath())
    } catch (error) {
      // A missing file is the normal "no persisted state yet" case (first run
      // or after an explicit clear) — stay silent. Anything else (permissions,
      // I/O) is worth surfacing.
      if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        console.warn('[browser-shell:secure-json-store] failed to read secure store file', {
          fileName: this.options.fileName,
          code: (error as NodeJS.ErrnoException)?.code,
          message: error instanceof Error ? error.message : String(error),
        })
      }
      return null
    }

    // The file EXISTS on disk, so from here on any failure means we are about
    // to discard state the user expects to still be there — e.g. a logged-in
    // WorkOS session after an auto-update relaunch. Log loudly (unconditionally,
    // not behind a debug flag) with the failure classification so this is
    // diagnosable in the field instead of a silent sign-out.
    const retryDelaysMs = this.options.decryptRetryDelaysMs ?? DEFAULT_DECRYPT_RETRY_DELAYS_MS
    for (let attempt = 0; ; attempt += 1) {
      try {
        const parsed = JSON.parse(await this.decode(buffer)) as unknown
        if (this.options.validate(parsed)) return parsed
        this.reportExistingStateDiscarded({
          fileName: this.options.fileName,
          bytes: buffer.byteLength,
          reason: 'schema-validation-failed',
          looksPlaintext: secureJsonStoreBufferLooksPlaintext(buffer),
          encryptionAvailable: await this.encryptionAvailable(),
        })
        return null
      } catch (error) {
        if (error instanceof SecureJsonStoreTimeoutError) {
          // A hung keychain is transient: the data on disk is (as far as we
          // know) still valid, we just could not decrypt it in time — e.g. the
          // first post-auto-update launch while macOS re-verifies the bundle's
          // code signature before honoring the Keychain ACL. Returning null
          // here would be indistinguishable from "no state" and led straight
          // to a spurious logout (ISSUE-0 follow-up). Instead: report, cache
          // nothing, and rethrow so this load() rejects and the NEXT load()
          // retries the decrypt.
          this.reportReadTransientFailure({
            kind: 'timeout',
            fileName: this.options.fileName,
            bytes: buffer.byteLength,
            looksPlaintext: secureJsonStoreBufferLooksPlaintext(buffer),
            message: error.message,
          })
          throw error
        }
        if (error instanceof DecryptStepError) {
          // The keychain answered but rejected the decrypt. That is exactly
          // what a transient post-update ACL denial looks like on the 43.x
          // Electron fork (it errors instantly where 42.x hung), so a hard
          // error alone must not condemn the file: probe keychain health
          // with a canary round-trip first.
          if (await this.keychainCanaryHealthy()) {
            // The keychain round-trips fine with its current key, yet this
            // file still fails: the key genuinely no longer matches (rotated
            // key or corrupted ciphertext). Discarding is correct — but move
            // the file aside rather than leaving it for save() to clobber.
            const preservedAs = await this.preserveUndecryptableFile()
            this.reportExistingStateDiscarded({
              fileName: this.options.fileName,
              bytes: buffer.byteLength,
              reason: 'decrypt-or-parse-error',
              looksPlaintext: secureJsonStoreBufferLooksPlaintext(buffer),
              encryptionAvailable: true,
              message: error.message,
              keychainHealthy: true,
              preservedAs,
            })
            return null
          }
          if (attempt < retryDelaysMs.length) {
            // Keychain unhealthy: wait out the post-update verification
            // window and retry within this load() so the session is usually
            // back before any caller renders a signed-out state.
            await new Promise((resolve) => setTimeout(resolve, retryDelaysMs[attempt]))
            continue
          }
          this.reportReadTransientFailure({
            kind: 'decrypt-failed',
            fileName: this.options.fileName,
            bytes: buffer.byteLength,
            looksPlaintext: secureJsonStoreBufferLooksPlaintext(buffer),
            message: error.message,
          })
          throw new SecureJsonStoreDecryptFailedError(this.options.fileName, error.failure)
        }
        this.reportExistingStateDiscarded({
          fileName: this.options.fileName,
          bytes: buffer.byteLength,
          reason: 'decrypt-or-parse-error',
          looksPlaintext: secureJsonStoreBufferLooksPlaintext(buffer),
          encryptionAvailable: await this.encryptionAvailable(),
          message: error instanceof Error ? error.message : String(error),
        })
        return null
      }
    }
  }

  private reportReadTransientFailure(detail: SecureJsonStoreReadTransientDetail): void {
    console.warn('[browser-shell:secure-json-store] transient failure reading existing secure store state; keeping file for retry', detail)
    try {
      this.options.onReadTransientFailure?.(detail)
    } catch (hookError) {
      console.warn('[browser-shell:secure-json-store] onReadTransientFailure handler threw', {
        fileName: this.options.fileName,
        message: hookError instanceof Error ? hookError.message : String(hookError),
      })
    }
  }

  private reportExistingStateDiscarded(detail: SecureJsonStoreDiscardDetail): void {
    console.warn('[browser-shell:secure-json-store] discarding existing secure store state', detail)
    try {
      this.options.onExistingStateDiscarded?.(detail)
    } catch (error) {
      console.warn('[browser-shell:secure-json-store] onExistingStateDiscarded handler threw', {
        fileName: this.options.fileName,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
}
