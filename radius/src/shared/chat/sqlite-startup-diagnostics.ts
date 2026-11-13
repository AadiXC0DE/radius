/** Only bounded metadata crosses the worker boundary. Never include paths or command lines. */
export interface SqliteProcessSnapshot {
  pid: number
  parentPid: number
  owner: 'radius' | 'codex-desktop' | 'chatgpt' | 'other' | 'unknown'
  currentChild: boolean
  files: string[]
}

export interface SqliteFileSnapshot {
  file: string
  kind: 'file' | 'directory' | 'other' | 'missing' | 'denied' | 'unavailable'
  bytes?: number
  mode?: number
  ownedByCurrentUser?: boolean
  modifiedAgoMs?: number
}

export interface SqliteStartupSnapshot {
  stage: 'startup-wait' | 'failure'
  atMs: number
  durationMs: number
  status: 'collected' | 'timeout' | 'unavailable' | 'unsupported'
  rootSource?: 'child-open-file' | 'environment' | 'codex-home-fallback'
  rootKind?: SqliteFileSnapshot['kind']
  rootMode?: number
  rootOwnedByCurrentUser?: boolean
  freeBytes?: number
  processScan?: 'ok' | 'unavailable'
  matchingProcessCount?: number
  fileScan?: 'ok' | 'unavailable' | 'limited'
  processes?: SqliteProcessSnapshot[]
  files?: SqliteFileSnapshot[]
}

export interface SqliteStartupDiagnostics {
  childPid: number
  hostPid: number
  snapshots: SqliteStartupSnapshot[]
}

export const SQLITE_DIAGNOSTIC_FILE = /^(?:state|logs|goals|memories|queue)_[0-9]{1,4}\.sqlite(?:-wal|-shm)?$/u
export const SQLITE_DIAGNOSTIC_MAX_FILES = 24
export const SQLITE_DIAGNOSTIC_MAX_PROCESSES = 12

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function integer(value: unknown, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max
}

function oneOf<T extends string>(value: unknown, choices: readonly T[]): value is T {
  return typeof value === 'string' && choices.includes(value as T)
}

const FILE_KINDS = ['file', 'directory', 'other', 'missing', 'denied', 'unavailable'] as const

export function selectSqliteStartupDiagnostics(value: unknown): SqliteStartupDiagnostics | undefined {
  const data = record(value)
  if (!integer(data.childPid, 2147483647) || !integer(data.hostPid, 2147483647)) return undefined
  if (!Array.isArray(data.snapshots)) return undefined
  const snapshots: SqliteStartupSnapshot[] = []
  for (const candidate of data.snapshots.slice(0, 2)) {
    const row = record(candidate)
    if (!oneOf(row.stage, ['startup-wait', 'failure']) || !integer(row.atMs) || !integer(row.durationMs)) continue
    if (!oneOf(row.status, ['collected', 'timeout', 'unavailable', 'unsupported'])) continue
    const snapshot: SqliteStartupSnapshot = { stage: row.stage, atMs: row.atMs, durationMs: row.durationMs, status: row.status }
    if (oneOf(row.rootSource, ['child-open-file', 'environment', 'codex-home-fallback'])) snapshot.rootSource = row.rootSource
    if (oneOf(row.rootKind, FILE_KINDS)) snapshot.rootKind = row.rootKind
    if (integer(row.rootMode, 0o777)) snapshot.rootMode = row.rootMode
    if (typeof row.rootOwnedByCurrentUser === 'boolean') snapshot.rootOwnedByCurrentUser = row.rootOwnedByCurrentUser
    if (integer(row.freeBytes)) snapshot.freeBytes = row.freeBytes
    if (oneOf(row.processScan, ['ok', 'unavailable'])) snapshot.processScan = row.processScan
    if (integer(row.matchingProcessCount)) snapshot.matchingProcessCount = row.matchingProcessCount
    if (oneOf(row.fileScan, ['ok', 'unavailable', 'limited'])) snapshot.fileScan = row.fileScan
    if (Array.isArray(row.processes)) snapshot.processes = row.processes.slice(0, SQLITE_DIAGNOSTIC_MAX_PROCESSES).flatMap((candidate) => {
      const proc = record(candidate)
      if (!integer(proc.pid, 2147483647) || !integer(proc.parentPid, 2147483647)) return []
      if (!oneOf(proc.owner, ['radius', 'codex-desktop', 'chatgpt', 'other', 'unknown']) || typeof proc.currentChild !== 'boolean') return []
      const files = Array.isArray(proc.files) ? proc.files.slice(0, SQLITE_DIAGNOSTIC_MAX_FILES).filter((file): file is string => typeof file === 'string' && SQLITE_DIAGNOSTIC_FILE.test(file)) : []
      return [{ pid: proc.pid, parentPid: proc.parentPid, owner: proc.owner, currentChild: proc.currentChild, files }]
    })
    if (Array.isArray(row.files)) snapshot.files = row.files.slice(0, SQLITE_DIAGNOSTIC_MAX_FILES).flatMap((candidate) => {
      const file = record(candidate)
      if (typeof file.file !== 'string' || !SQLITE_DIAGNOSTIC_FILE.test(file.file) || !oneOf(file.kind, FILE_KINDS)) return []
      return [{
        file: file.file, kind: file.kind,
        ...(integer(file.bytes) ? { bytes: file.bytes } : {}),
        ...(integer(file.mode, 0o777) ? { mode: file.mode } : {}),
        ...(typeof file.ownedByCurrentUser === 'boolean' ? { ownedByCurrentUser: file.ownedByCurrentUser } : {}),
        ...(integer(file.modifiedAgoMs) ? { modifiedAgoMs: file.modifiedAgoMs } : {}),
      }]
    })
    snapshots.push(snapshot)
  }
  return { childPid: data.childPid, hostPid: data.hostPid, snapshots }
}
