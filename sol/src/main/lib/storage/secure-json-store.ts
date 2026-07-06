import * as electron from 'electron'
import { promises as fs } from 'node:fs'
import { dirname, join } from 'node:path'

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
}

export type SecureJsonStoreReadTimeoutDetail = {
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
  // Invoked when decrypting an existing store file timed out. Unlike a
  // discard this is TRANSIENT (the keychain was slow/stuck, not the data
  // invalid): load() rejects with SecureJsonStoreTimeoutError instead of
  // returning null, nothing is cached, and the next load() retries.
  onReadTimedOut?: (detail: SecureJsonStoreReadTimeoutDetail) => void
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
  const explicit = process.env.SOL_USER_DATA_PATH?.trim()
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
    const mode = await this.encryptionMode('decrypt')
    if (mode === 'async' && hasAsyncSafeStorageRuntime(this.runtime.safeStorage)) {
      const decrypted = await withSecureJsonStoreTimeout(
        this.runtime.safeStorage.decryptStringAsync(buffer),
        {
          fileName: this.options.fileName,
          operation: 'decrypt',
        },
      )
      return decrypted.result
    }
    if (mode === 'sync' && hasSyncSafeStorageRuntime(this.runtime.safeStorage)) {
      return this.runtime.safeStorage.decryptString(buffer)
    }
    throw new Error(`Secure JSON store encryption unavailable for ${this.options.fileName}; cannot decrypt existing state`)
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

  async save(value: T): Promise<void> {
    await this.waitForAppReady()
    const plaintext = JSON.stringify(value)
    const filePath = this.filePath()
    await fs.mkdir(dirname(filePath), { recursive: true })

    const encrypted = await this.encrypt(plaintext)
    await fs.writeFile(filePath, encrypted)

    this.cached = value
    this.cacheLoaded = true
  }

  async clear(): Promise<void> {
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
        const detail: SecureJsonStoreReadTimeoutDetail = {
          fileName: this.options.fileName,
          bytes: buffer.byteLength,
          looksPlaintext: secureJsonStoreBufferLooksPlaintext(buffer),
          message: error.message,
        }
        console.warn('[browser-shell:secure-json-store] decrypting existing secure store state timed out; treating as transient', detail)
        try {
          this.options.onReadTimedOut?.(detail)
        } catch (hookError) {
          console.warn('[browser-shell:secure-json-store] onReadTimedOut handler threw', {
            fileName: this.options.fileName,
            message: hookError instanceof Error ? hookError.message : String(hookError),
          })
        }
        throw error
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
