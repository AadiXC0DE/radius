import { app, safeStorage } from 'electron'
import { promises as fs } from 'node:fs'
import { dirname, join } from 'node:path'

import { writeUtf8File } from '../encoding/safe-utf8.ts'
import {
  SecureJsonStoreTimeoutError,
  withSecureJsonStoreTimeout,
} from './secure-json-store-timeout.ts'

type StoreOptions<T> = {
  fileName: string
  validate: (value: unknown) => value is T
}

export class SecureJsonStore<T> {
  private cached: T | null = null
  private cacheLoaded = false
  private loadPromise: Promise<T | null> | null = null

  constructor(private readonly options: StoreOptions<T>) {}

  private async waitForAppReady(): Promise<void> {
    if (!app.isReady()) {
      await app.whenReady()
    }
  }

  private filePath(): string {
    return join(app.getPath('userData'), this.options.fileName)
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
    if (safeStorage.isAsyncEncryptionAvailable()) {
      const encrypted = await withSecureJsonStoreTimeout(
        safeStorage.encryptStringAsync(plaintext),
        {
          fileName: this.options.fileName,
          operation: 'encrypt',
        },
      )
      await fs.writeFile(filePath, encrypted)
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
    if (!safeStorage.isAsyncEncryptionAvailable()) {
      return buffer.toString('utf8')
    }

    try {
      const decrypted = await withSecureJsonStoreTimeout(
        safeStorage.decryptStringAsync(buffer),
        {
          fileName: this.options.fileName,
          operation: 'decrypt',
        },
      )
      return decrypted.result
    } catch (error) {
      const legacyPlaintext = buffer.toString('utf8')
      if (legacyPlaintext.trimStart().startsWith('{')) {
        return legacyPlaintext
      }
      throw error
    }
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
