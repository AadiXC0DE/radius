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

type SecureJsonStoreSafeStorageRuntime =
  Omit<
    Pick<typeof safeStorage, 'decryptStringAsync' | 'encryptStringAsync' | 'isAsyncEncryptionAvailable'>,
    'isAsyncEncryptionAvailable'
  >
  & {
    isAsyncEncryptionAvailable: () => boolean | Promise<boolean>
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
    decryptStringAsync: async () => ({ result: '' }),
    encryptStringAsync: async (plaintext) => Buffer.from(plaintext),
    isAsyncEncryptionAvailable: () => false,
  }
}

function normalizeRuntime(runtime: SecureJsonStoreRuntime): SecureJsonStoreRuntime {
  return {
    app: runtime.app?.isReady && runtime.app?.whenReady && runtime.app?.getPath
      ? runtime.app
      : fallbackAppRuntime(),
    safeStorage: runtime.safeStorage?.isAsyncEncryptionAvailable
      && runtime.safeStorage?.encryptStringAsync
      && runtime.safeStorage?.decryptStringAsync
      ? runtime.safeStorage
      : fallbackSafeStorageRuntime(),
  }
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

  // The @sandbox-technologies/electron fork's isAsyncEncryptionAvailable()
  // returns a Promise<boolean> (upstream's is sync). Await through either
  // shape, but timebox it like real crypto: macOS safeStorage can hang before
  // encrypt/decrypt ever starts.
  private async encryptionAvailable(): Promise<boolean> {
    return await withSecureJsonStoreTimeout(
      Promise.resolve(this.runtime.safeStorage.isAsyncEncryptionAvailable()),
      {
        fileName: this.options.fileName,
        operation: 'availability',
      },
    )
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

    if (!(await this.encryptionAvailable())) {
      throw new Error(`Secure JSON store encryption unavailable for ${this.options.fileName}; refusing to write plaintext`)
    }

    const encrypted = await withSecureJsonStoreTimeout(
      this.runtime.safeStorage.encryptStringAsync(plaintext) as Promise<Buffer>,
      {
        fileName: this.options.fileName,
        operation: 'encrypt',
      },
    )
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

    if (!(await this.encryptionAvailable())) {
      throw new Error(`Secure JSON store encryption unavailable for ${this.options.fileName}; cannot decrypt existing state`)
    }

    const decrypted = await withSecureJsonStoreTimeout(
      this.runtime.safeStorage.decryptStringAsync(buffer) as Promise<{ result: string }>,
      {
        fileName: this.options.fileName,
        operation: 'decrypt',
      },
    )
    return decrypted.result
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
