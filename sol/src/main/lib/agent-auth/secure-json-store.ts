import { app, safeStorage } from 'electron'
import { promises as fs } from 'node:fs'
import { dirname, join } from 'node:path'

import { writeUtf8File } from '../encoding/safe-utf8.ts'

type StoreOptions<T> = {
  fileName: string
  validate: (value: unknown) => value is T
}

export class SecureJsonStore<T> {
  private cached: T | null = null
  private cacheLoaded = false

  constructor(private readonly options: StoreOptions<T>) {}

  private filePath(): string {
    return join(app.getPath('userData'), this.options.fileName)
  }

  async load(): Promise<T | null> {
    if (this.cacheLoaded) return this.cached
    this.cached = await this.readFromDisk()
    this.cacheLoaded = true
    return this.cached
  }

  async save(value: T): Promise<void> {
    const plaintext = JSON.stringify(value)
    const filePath = this.filePath()
    await fs.mkdir(dirname(filePath), { recursive: true })
    if (safeStorage.isEncryptionAvailable()) {
      await fs.writeFile(filePath, safeStorage.encryptString(plaintext))
    } else {
      await writeUtf8File(filePath, plaintext)
    }
    this.cached = value
    this.cacheLoaded = true
  }

  async clear(): Promise<void> {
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

  private async readFromDisk(): Promise<T | null> {
    try {
      const buffer = await fs.readFile(this.filePath())
      const plaintext = safeStorage.isEncryptionAvailable()
        ? safeStorage.decryptString(buffer)
        : buffer.toString('utf8')
      const parsed = JSON.parse(plaintext) as unknown
      return this.options.validate(parsed) ? parsed : null
    } catch {
      return null
    }
  }
}
