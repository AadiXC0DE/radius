import * as electron from 'electron'
import { promises as fs } from 'node:fs'
import { dirname, join } from 'node:path'

import { writeUtf8File } from '../encoding/safe-utf8.ts'
import {
  SecureJsonStoreTimeoutError,
  withSecureJsonStoreTimeout,
} from './secure-json-store-timeout.ts'
import {
  secureJsonStoreBufferLooksPlaintext,
  shouldAllowSecureJsonStorePlaintextFallback,
} from './secure-json-store-fallback.ts'

const { app, safeStorage } = electron

type StoreOptions<T> = {
  fileName: string
  validate: (value: unknown) => value is T
}

export type SecureJsonStoreRuntime = {
  app: Pick<typeof app, 'getPath' | 'isPackaged' | 'isReady' | 'whenReady'>
  safeStorage: Pick<typeof safeStorage, 'decryptStringAsync' | 'encryptStringAsync' | 'isAsyncEncryptionAvailable'>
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
    if (this.runtime.safeStorage.isAsyncEncryptionAvailable()) {
      try {
        const encrypted = await withSecureJsonStoreTimeout(
          this.runtime.safeStorage.encryptStringAsync(plaintext),
          {
            fileName: this.options.fileName,
            operation: 'encrypt',
          },
        )
        await fs.writeFile(filePath, encrypted)
      } catch (error) {
        if (
          error instanceof SecureJsonStoreTimeoutError
          && shouldAllowSecureJsonStorePlaintextFallback({ isPackaged: this.runtime.app.isPackaged })
        ) {
          console.warn('[browser-shell:secure-json-store] timed out saving secure store; writing plaintext fallback for local development', {
            fileName: this.options.fileName,
            message: error.message,
          })
          await writeUtf8File(filePath, plaintext)
        } else {
          throw error
        }
      }
    } else {
      await writeUtf8File(filePath, plaintext)
    }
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
      return buffer.toString('utf8')
    }

    if (!this.runtime.safeStorage.isAsyncEncryptionAvailable()) {
      return buffer.toString('utf8')
    }

    const decrypted = await withSecureJsonStoreTimeout(
      this.runtime.safeStorage.decryptStringAsync(buffer),
      {
        fileName: this.options.fileName,
        operation: 'decrypt',
      },
    )
    return decrypted.result
  }

  private async readFromDisk(): Promise<T | null> {
    try {
      const buffer = await fs.readFile(this.filePath())
      const parsed = JSON.parse(await this.decode(buffer)) as unknown
      return this.options.validate(parsed) ? parsed : null
    } catch (error) {
      if (error instanceof SecureJsonStoreTimeoutError) {
        console.warn('[browser-shell:secure-json-store] timed out loading secure store; ignoring stale encrypted state', {
          fileName: this.options.fileName,
          message: error.message,
        })
      }
      return null
    }
  }
}
