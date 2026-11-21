import { createHash, randomUUID } from 'node:crypto'
import { closeSync, constants, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { BrowserShellProfileTabSessionSnapshot } from '@shared/tabs/tab-session'

export type SpaceImportPhase = 'prepared' | 'writing-native' | 'native-confirmed' | 'uncertain' | 'committed' | 'rolled-back'
export interface SpaceImportReceipt {
  sourceKey: string
  spaceId: string
  count: number
}
export interface SpaceImportJournalEntry {
  id: string
  profileKey: string
  sourceProfileKey: string
  phase: SpaceImportPhase
  beforeNative: string
  expectedNative: string
  createdCatalog: Array<{ key: string; fingerprint: string }>
  receipts: SpaceImportReceipt[]
}

function canonical(value: unknown, native = false): unknown {
  if (Array.isArray(value)) return value.map(item => canonical(item, native))
  if (!value || typeof value !== 'object') return value
  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    // Match the existing native session equivalence contract, not transient clocks.
    if (item === undefined || (native && ['updatedAt', 'preserveWhenEmpty', 'emptyGroupOrderIndex'].includes(key))) continue
    result[key] = canonical(item, native)
  }
  return result
}
export function importFingerprint(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex')
}
export function nativeImportFingerprint(value: BrowserShellProfileTabSessionSnapshot | null): string {
  return createHash('sha256').update(JSON.stringify(canonical(value, true))).digest('hex')
}

/** Atomic visibility plus ordered file/directory fsync. No native/browser data. */
export function writeImportJournalAtomic(path: string, value: unknown): void {
  const directory = dirname(path)
  const created = mkdirSync(directory, { recursive: true, mode: 0o700 })
  if (created) {
    for (let current = directory; ; current = dirname(current)) {
      syncImportDirectory(current)
      if (current === dirname(created)) break
    }
  }
  const temporary = join(directory, `.space-import-${randomUUID()}.tmp`)
  let descriptor: number | undefined
  try {
    descriptor = openSync(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600)
    writeFileSync(descriptor, JSON.stringify(value))
    fsyncSync(descriptor)
    closeSync(descriptor); descriptor = undefined
    renameSync(temporary, path)
    syncImportDirectory(directory)
  } finally {
    if (descriptor !== undefined) closeSync(descriptor)
    try { unlinkSync(temporary) } catch { /* An orphan redacted temp file is never read as a journal. */ }
  }
}
function syncImportDirectory(directory: string): void {
  const descriptor = openSync(directory, constants.O_RDONLY)
  try { fsyncSync(descriptor) } finally { closeSync(descriptor) }
}
export function syncImportCatalog(path: string): void {
  const descriptor = openSync(path, constants.O_RDONLY)
  try { fsyncSync(descriptor) } finally { closeSync(descriptor) }
  syncImportDirectory(dirname(path))
}

const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const keys = (value: Record<string, unknown>, expected: string[]) => Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key))
function validEntry(value: unknown): value is SpaceImportJournalEntry {
  if (!object(value) || !keys(value, ['id', 'profileKey', 'sourceProfileKey', 'phase', 'beforeNative', 'expectedNative', 'createdCatalog', 'receipts'])) return false
  if (!uuid(value.id) || !hash(value.profileKey) || !hash(value.sourceProfileKey) || !hash(value.beforeNative) || !hash(value.expectedNative)) return false
  if (typeof value.phase !== 'string' || !['prepared', 'writing-native', 'native-confirmed', 'uncertain', 'committed', 'rolled-back'].includes(value.phase)) return false
  if (!Array.isArray(value.createdCatalog) || !Array.isArray(value.receipts) || !value.receipts.length) return false
  if (!value.createdCatalog.every(item => object(item) && keys(item, ['key', 'fingerprint']) && hash(item.key) && hash(item.fingerprint))) return false
  if (!value.receipts.every(item => object(item) && keys(item, ['sourceKey', 'spaceId', 'count']) && hash(item.sourceKey) && typeof item.spaceId === 'string' && uuid(item.spaceId.slice(6)) && item.spaceId.startsWith('space-') && Number.isSafeInteger(item.count) && Number(item.count) >= 0)) return false
  const catalogKeys = new Set(value.createdCatalog.map(item => item.key))
  return catalogKeys.size === value.createdCatalog.length &&
    new Set(value.receipts.map(item => item.sourceKey)).size === value.receipts.length &&
    new Set(value.receipts.map(item => item.spaceId)).size === value.receipts.length &&
    value.receipts.every(item => catalogKeys.has(importFingerprint(item.spaceId)))
}

/** Redacted, single-main-process write-ahead journal. Every write reloads disk;
 * completed receipts are retained as restart-safe deduplication tombstones.
 * Native readback is not an fsync acknowledgement from Chromium: these receipts
 * prevent replay but cannot reconstruct lost native data or prove its physical
 * durability. Uncertain states require review, not another native write. */
export class SpaceImportJournal {
  constructor(readonly path: string) {}
  entries(): SpaceImportJournalEntry[] {
    let parsed: unknown
    try {
      if (statSync(this.path).size > 8 * 1024 * 1024) throw new Error('Oversized import journal')
      parsed = JSON.parse(readFileSync(this.path, 'utf8'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw new Error('The Space import journal cannot be read. Existing data was preserved; recovery is required.')
    }
    if (!object(parsed) || !keys(parsed, ['version', 'entries']) || parsed.version !== 1 || !Array.isArray(parsed.entries) || !parsed.entries.every(validEntry) || new Set(parsed.entries.map(entry => entry.id)).size !== parsed.entries.length) {
      throw new Error('Invalid Space import journal. Existing data was preserved; recovery is required.')
    }
    return parsed.entries
  }
  save(entry: SpaceImportJournalEntry): void {
    if (!validEntry(entry)) throw new Error('Invalid redacted Space import record.')
    const entries = this.entries().filter(previous => previous.id !== entry.id)
    entries.push(entry)
    const value = { version: 1, entries }
    if (Buffer.byteLength(JSON.stringify(value)) > 8 * 1024 * 1024) throw new Error('Space import journal is full; existing receipts were preserved.')
    writeImportJournalAtomic(this.path, value)
  }
  /** Receipts describe destinations. Once a destination Profile is deleted its
   * receipts describe nothing, and keeping them would block the source from
   * ever being imported again. Returns how many were dropped. */
  remove(drop: (entry: SpaceImportJournalEntry) => boolean): number {
    const entries = this.entries()
    const kept = entries.filter(entry => !drop(entry))
    if (kept.length !== entries.length) writeImportJournalAtomic(this.path, { version: 1, entries: kept })
    return entries.length - kept.length
  }
}
