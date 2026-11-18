import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export type FirefoxSqliteRow = Record<string, unknown>
export type FirefoxSqliteQuery = (sql: string) => FirefoxSqliteRow[]
/** The callback must observe one consistent, read-only snapshot including WAL. */
export type FirefoxSqliteReader = <T>(path: string, read: (query: FirefoxSqliteQuery) => T) => T

function signature(path: string): string | undefined {
  try {
    const value = statSync(path, { bigint: true })
    if (!value.isFile()) throw new Error('Not a regular SQLite file')
    return `${value.dev}:${value.ino}:${value.size}:${value.mtimeNs}:${value.ctimeNs}`
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

/**
 * Copy to a private temporary directory BEFORE invoking SQLite. Never open the
 * source through SQLite, which may otherwise update its shared-memory sidecar.
 * Refuse visibly rotating sources; callers should request that Firefox quit.
 * This is a best-effort file snapshot, not an atomic live-browser backup.
 */
export const readFirefoxSqliteSnapshot: FirefoxSqliteReader = (path, read) => {
  const dir = mkdtempSync(join(tmpdir(), 'radius-firefox-reader-'))
  try {
    const paths = [path, `${path}-wal`, `${path}-journal`]
    const before = paths.map(signature)
    if (!before[0]) throw new Error('Firefox SQLite source missing')
    if (before[2]) throw new Error('Firefox SQLite has a rollback journal; close Firefox first')
    const target = join(dir, 'snapshot.sqlite')
    copyFileSync(path, target)
    if (before[1]) copyFileSync(`${path}-wal`, `${target}-wal`)
    if (paths.some((source, index) => signature(source) !== before[index])) {
      throw new Error('Firefox SQLite source changed while copying; close Firefox first')
    }
    const query: FirefoxSqliteQuery = sql => {
      // SQL is internal, never source-supplied. Bound memory, execution time and
      // stderr, which may contain source data; return only a sanitized failure.
      try {
        const output = execFileSync('sqlite3', ['-readonly', '-json', target, sql], {
          encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 15_000,
          stdio: ['ignore', 'pipe', 'pipe'],
        }).trim()
        const rows: unknown = output ? JSON.parse(output) : []
        if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
          throw new Error('Invalid rows')
        }
        return rows as FirefoxSqliteRow[]
      } catch {
        throw new Error('Firefox SQLite read failed (missing sqlite3, malformed database, or resource limit)')
      }
    }
    return read(query)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
