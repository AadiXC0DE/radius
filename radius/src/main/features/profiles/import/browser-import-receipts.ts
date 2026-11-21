import { createHash, randomUUID } from 'node:crypto'
import { closeSync, constants, existsSync, fstatSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserImportProfileResult, BrowserShellProfileRecord } from '@shared/profiles/contracts'
import { encodeUtf8 } from '@main/lib/encoding/safe-utf8'
import { CHROMIUM_IMPORT_SOURCES } from '@shared/profiles/import-sources'
import type { BrowserImportProfilePlan } from './browser-import-plan'

type StoredResult = Omit<BrowserImportProfileResult, 'profile'> & {
  destination?: { id: string; partition: string; createdAtMs: number }
  spaceId?: string
}
export type BrowserImportAccountReceipt = {
  sourceKey: string
  destinationProfileId: string
  phase: 'planned' | 'applying' | 'committed' | 'attention'
  nativeSessionFingerprint?: string
  members: Array<{ index: number; sourceWorkspaceId?: string; result?: StoredResult }>
}
export type BrowserImportReceipt = {
  version: 1
  id: string
  fingerprint: string
  createdAtMs: number
  updatedAtMs: number
  state: 'running' | 'complete' | 'attention'
  ordering: 'pending' | 'committed' | 'attention'
  accounts: BrowserImportAccountReceipt[]
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const SOURCES = new Set([...Object.keys(CHROMIUM_IMPORT_SOURCES), 'safari', 'firefox', 'zen'])
const MAX_RECEIPT_BYTES = 16 * 1024 * 1024
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string')

/** Canonical keys prevent harmless object-property order from changing identity.
 * Array order remains semantic (source Spaces, tabs, group members and panes). */
export function importPlanFingerprint(value: unknown): string {
  const canonical = (entry: unknown): unknown => {
    if (Array.isArray(entry)) return entry.map(canonical)
    if (!record(entry)) return entry
    return Object.fromEntries(Object.keys(entry).sort().filter(key => entry[key] !== undefined)
      .map(key => [key, canonical(entry[key])]))
  }
  return createHash('sha256').update(encodeUtf8(JSON.stringify(canonical(value)))).digest('hex')
}

function invalid(): never { throw new Error('The browser import receipt is invalid or from an unsupported version. Existing destinations were not changed.') }

function validateReceipt(value: unknown, id: string): asserts value is BrowserImportReceipt {
  if (!record(value) || value.version !== 1 || value.id !== id || !UUID.test(id)
    || typeof value.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(value.fingerprint)
    || !Number.isFinite(value.createdAtMs) || !Number.isFinite(value.updatedAtMs)
    || !['running', 'complete', 'attention'].includes(String(value.state))
    || !['pending', 'committed', 'attention'].includes(String(value.ordering))
    || !Array.isArray(value.accounts) || value.accounts.length === 0) invalid()
  const indexes = new Set<number>()
  const destinations = new Set<string>()
  const sources = new Set<string>()
  for (const account of value.accounts) {
    if (!record(account) || typeof account.sourceKey !== 'string' || sources.has(account.sourceKey)
      || typeof account.destinationProfileId !== 'string' || !account.destinationProfileId.startsWith('import-')
      || !UUID.test(account.destinationProfileId.slice(7)) || destinations.has(account.destinationProfileId)
      || !['planned', 'applying', 'committed', 'attention'].includes(String(account.phase))
      || !Array.isArray(account.members) || !account.members.length) invalid()
    destinations.add(account.destinationProfileId)
    sources.add(account.sourceKey)
    if ((account.nativeSessionFingerprint !== undefined && (typeof account.nativeSessionFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(account.nativeSessionFingerprint)))
      || (account.phase === 'committed' && !account.nativeSessionFingerprint)) invalid()
    for (const member of account.members) {
      if (!record(member) || !Number.isInteger(member.index) || (member.index as number) < 0 || indexes.has(member.index as number)
        || (member.sourceWorkspaceId !== undefined && typeof member.sourceWorkspaceId !== 'string')) invalid()
      indexes.add(member.index as number)
      const result = member.result
      if (account.phase === 'planned' && result !== undefined) invalid()
      if (result === undefined) { if (account.phase === 'committed') invalid(); continue }
      if (!record(result) || !SOURCES.has(String(result.sourceBrowser)) || typeof result.sourceProfilePath !== 'string'
        || (result.spaceId !== undefined && typeof result.spaceId !== 'string') || !record(result.summary)) invalid()
      const summary = result.summary
      if (typeof summary.success !== 'boolean' || !strings(summary.imported) || !strings(summary.warnings)
        || (summary.status !== undefined && !['complete', 'partial', 'failed'].includes(String(summary.status)))) invalid()
      if (summary.counts !== undefined && (!record(summary.counts) || Object.values(summary.counts).some(count => count !== undefined && (typeof count !== 'number' || !Number.isFinite(count) || count < 0)))) invalid()
      if (summary.warningDetails !== undefined && (!Array.isArray(summary.warningDetails) || summary.warningDetails.some(detail => !record(detail) || typeof detail.reason !== 'string'))) invalid()
      const target = result.destination
      if (target !== undefined && (!record(target) || target.id !== account.destinationProfileId
        || typeof target.partition !== 'string' || !Number.isFinite(target.createdAtMs))) invalid()
      if (account.phase === 'committed' && (!target || summary.success !== true)) invalid()
    }
  }
  if ([...indexes].some(index => index >= indexes.size)) invalid()
  if (value.state === 'complete' && (value.ordering !== 'committed' || value.accounts.some(account => account.phase !== 'committed'))) invalid()
}

/** Durable private metadata, not a backup of credentials or browser stores.
 * fsync precedes rename; the directory entry is fsynced before returning. */
function writeReceipt(path: string, receipt: unknown, directory: string): void {
  const data = encodeUtf8(JSON.stringify(receipt))
  if (data.byteLength > MAX_RECEIPT_BYTES) throw new Error('The browser import receipt exceeded its safe storage limit.')
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const temporary = `${path}.${randomUUID()}.tmp`
  let fd: number | undefined
  try {
    fd = openSync(temporary, 'wx', 0o600)
    writeFileSync(fd, data)
    fsyncSync(fd)
    closeSync(fd)
    fd = undefined
    renameSync(temporary, path)
    const directoryFd = openSync(directory, 'r')
    try { fsyncSync(directoryFd) } finally { closeSync(directoryFd) }
  } finally {
    if (fd !== undefined) closeSync(fd)
    if (existsSync(temporary)) unlinkSync(temporary)
  }
}

export class BrowserImportReceiptStore {
  constructor(readonly directory: string) {}

  /** Monotonic, exclusive-create leases avoid unsafe stale-lock unlink races.
   * Only a released lease or a provably exited owner permits a new sequence.
   * An unreadable/incomplete lease fails closed and is retained for inspection. */
  acquireLease(): () => void {
    const directory = join(this.directory, 'leases')
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const files = readdirSync(directory).filter(file => /^\d{12}\.json$/.test(file)).sort()
    const last = files.at(-1)
    if (last) {
      const fd = openSync(join(directory, last), constants.O_RDONLY | constants.O_NOFOLLOW)
      let owner: unknown
      try {
        if (!fstatSync(fd).isFile() || fstatSync(fd).size > 1024) throw new Error('Invalid import lease.')
        owner = JSON.parse(readFileSync(fd, 'utf8'))
      } finally { closeSync(fd) }
      if (!record(owner) || owner.version !== 1 || typeof owner.released !== 'boolean'
        || !Number.isSafeInteger(owner.pid) || (owner.pid as number) <= 0 || typeof owner.token !== 'string' || !UUID.test(owner.token)) {
        throw new Error('The import lease is incomplete or invalid. Existing imports were not changed; recovery inspection is required.')
      }
      if (!owner.released) {
        try { process.kill(owner.pid as number, 0) }
        catch (error) {
          if (!record(error) || error.code !== 'ESRCH') throw new Error('The previous import owner could not be verified as stopped.')
          owner = { ...owner, released: true }
        }
        if (!record(owner) || !owner.released) throw new Error('Another process owns the browser import. Wait for it to finish before retrying.')
      }
    }
    const sequence = last ? Number(last.slice(0, -5)) + 1 : 1
    if (sequence >= 1_000_000_000_000) throw new Error('The browser import lease sequence is exhausted.')
    const file = join(directory, `${String(sequence).padStart(12, '0')}.json`)
    const lease = { version: 1, pid: process.pid, token: randomUUID(), released: false }
    // Competing processes calculate the same next sequence; exactly one wins.
    const fd = openSync(file, 'wx', 0o600)
    try {
      try {
        writeFileSync(fd, encodeUtf8(JSON.stringify(lease)))
        fsyncSync(fd)
      } finally { closeSync(fd) }
      const directoryFd = openSync(directory, 'r')
      try { fsyncSync(directoryFd) } finally { closeSync(directoryFd) }
    } catch (error) {
      // No import writes can have happened before acquireLease returns. This
      // is our exclusive file, and the live owner prevents another claimant.
      try { unlinkSync(file) } catch { /* Retain an unreadable lease for review. */ }
      throw error
    }
    let released = false
    return () => {
      if (released) return
      writeReceipt(file, { ...lease, released: true }, directory)
      released = true
    }
  }

  private path(id: string): string {
    if (!UUID.test(id)) throw new Error('Invalid browser import operation ID.')
    return join(this.directory, `${id}.json`)
  }

  load(id: string): BrowserImportReceipt {
    const fd = openSync(this.path(id), constants.O_RDONLY | constants.O_NOFOLLOW)
    try {
      const stat = fstatSync(fd)
      if (!stat.isFile() || stat.size > MAX_RECEIPT_BYTES) invalid()
      const parsed: unknown = JSON.parse(readFileSync(fd, 'utf8'))
      validateReceipt(parsed, id)
      return parsed
    } finally { closeSync(fd) }
  }

  save(receipt: BrowserImportReceipt): void {
    validateReceipt(receipt, receipt.id)
    writeReceipt(this.path(receipt.id), receipt, this.directory)
  }

  open(plan: BrowserImportProfilePlan[], fingerprint: string, operationId?: string): BrowserImportReceipt {
    if (operationId !== undefined) {
      const saved = this.load(operationId)
      if (saved.fingerprint !== fingerprint || saved.accounts.length !== plan.length
        || saved.accounts.some((account, i) => account.sourceKey !== plan[i].sourceKey
          || account.members.length !== plan[i].members.length
          || account.members.some((member, j) => member.index !== plan[i].members[j].index
            || member.sourceWorkspaceId !== plan[i].members[j].input.sourceWorkspaceId
            || (member.result && (member.result.sourceBrowser !== plan[i].members[j].input.sourceBrowser
              || member.result.sourceProfilePath !== plan[i].members[j].input.sourceProfilePath))))) {
        throw new Error('This import no longer matches the saved source identity, selection, or tab snapshot. Start a separate import; existing destinations were not changed.')
      }
      return saved
    }
    const now = Date.now()
    const receipt: BrowserImportReceipt = { version: 1, id: randomUUID(), fingerprint, createdAtMs: now, updatedAtMs: now,
      state: 'running', ordering: 'pending', accounts: plan.map(account => ({ sourceKey: account.sourceKey,
        destinationProfileId: `import-${randomUUID()}`, phase: 'planned',
        members: account.members.map(member => ({ index: member.index, sourceWorkspaceId: member.input.sourceWorkspaceId })),
      })) }
    if (existsSync(this.path(receipt.id))) throw new Error('Import operation identity collision. Retry the import.')
    this.save(receipt)
    return receipt
  }

  /** A receipt records where an import went. When every Profile it names has
   * been deleted it records nothing, and would otherwise keep reporting the
   * source as "imported before". Unreadable receipts are left for inspection. */
  forgetDestinations(deleted: (profileId: string) => boolean): number {
    if (!existsSync(this.directory)) return 0
    let removed = 0
    for (const file of readdirSync(this.directory).filter(file => file.endsWith('.json'))) {
      try {
        const receipt = this.load(file.slice(0, -5))
        if (!receipt.accounts.every(account => deleted(account.destinationProfileId))) continue
        unlinkSync(this.path(receipt.id))
        removed++
      } catch { /* Retained. */ }
    }
    return removed
  }

  /** A corrupt receipt is an error, not proof that no previous import exists. */
  private list(): BrowserImportReceipt[] {
    if (!existsSync(this.directory)) return []
    return readdirSync(this.directory).filter(file => file.endsWith('.json'))
      .map(file => this.load(file.slice(0, -5))).sort((a, b) => b.createdAtMs - a.createdAtMs)
  }

  matching(fingerprint: string): BrowserImportReceipt | null {
    return this.list().find(receipt => receipt.fingerprint === fingerprint) ?? null
  }

  related(sourceKeys: readonly string[]): BrowserImportReceipt | null {
    const keys = new Set(sourceKeys)
    return this.list().find(receipt => receipt.accounts.some(account => keys.has(account.sourceKey))) ?? null
  }
}

export function storeImportResult(result: BrowserImportProfileResult, spaceId?: string): StoredResult {
  const { profile, ...rest } = result
  return { ...rest, ...(profile ? { destination: { id: profile.id, partition: profile.partition, createdAtMs: profile.createdAtMs } } : {}),
    ...(spaceId ? { spaceId } : {}),
  }
}

export function reuseImportResult(stored: StoredResult, operationId: string,
  getProfile: (id: string) => BrowserShellProfileRecord | null,
  spaceBelongsToProfile: (id: string, profileId: string) => boolean,
): BrowserImportProfileResult {
  const target = stored.destination
  const profile = target && getProfile(target.id)
  if (!profile || profile.importOperationId !== operationId || profile.partition !== target?.partition
    || profile.createdAtMs !== target.createdAtMs
    || (stored.spaceId && !spaceBelongsToProfile(stored.spaceId, profile.id))) {
    throw new Error('An imported destination was removed or its ownership changed. It was not recreated or overwritten.')
  }
  const { destination: _destination, ...result } = stored
  return { ...result, profile, reused: true }
}
