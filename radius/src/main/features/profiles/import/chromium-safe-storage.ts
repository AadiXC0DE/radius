import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'

import type { BrowserImportSource } from '@shared/profiles/contracts'

const execFileAsync = promisify(execFile)
const chromiumSafeStoragePasswordCache = new Map<BrowserImportSource, string>()

function keychainServiceCandidates(source: BrowserImportSource): string[] {
  switch (source) {
    case 'chrome':
      return ['Chrome']
    case 'brave':
      return ['Brave']
    case 'arc':
      return ['Arc']
    case 'dia':
      return ['Dia', 'Dia Browser', 'The Browser Company Dia']
    default:
      return []
  }
}

function cacheSafeStoragePassword(source: BrowserImportSource, value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  chromiumSafeStoragePasswordCache.set(source, trimmed)
  return trimmed
}

function safeStorageError(source: BrowserImportSource, errors: readonly unknown[]): Error {
  const first = errors.find(Boolean)
  const detail = first instanceof Error ? first.message : first ? String(first) : ''
  return new Error(`Could not retrieve ${source} Safe Storage password from Keychain. ${detail}`.trim())
}

export function getChromiumSafeStoragePasswordSync(source: BrowserImportSource): string {
  const cached = chromiumSafeStoragePasswordCache.get(source)
  if (cached) return cached

  const errors: unknown[] = []
  for (const serviceName of keychainServiceCandidates(source)) {
    try {
      const value = execFileSync('security', [
        'find-generic-password',
        '-s',
        `${serviceName} Safe Storage`,
        '-w',
      ], {
        encoding: 'utf8',
        maxBuffer: 1024 * 1024,
        timeout: 10_000,
      })
      const cachedValue = cacheSafeStoragePassword(source, value)
      if (cachedValue) return cachedValue
    } catch (error) {
      errors.push(error)
    }
  }

  throw safeStorageError(source, errors)
}

export async function getChromiumSafeStoragePassword(source: BrowserImportSource): Promise<string> {
  const cached = chromiumSafeStoragePasswordCache.get(source)
  if (cached) return cached

  const errors: unknown[] = []
  for (const serviceName of keychainServiceCandidates(source)) {
    try {
      const { stdout } = await execFileAsync('security', [
        'find-generic-password',
        '-s',
        `${serviceName} Safe Storage`,
        '-w',
      ])
      const cachedValue = cacheSafeStoragePassword(source, stdout)
      if (cachedValue) return cachedValue
    } catch (error) {
      errors.push(error)
    }
  }

  throw safeStorageError(source, errors)
}
