import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

export const SQLITE_CLI_CANDIDATES = ['/usr/bin/sqlite3', '/opt/homebrew/bin/sqlite3', 'sqlite3']

export function copySqliteSnapshot(sourcePath: string): { path: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'radius-browser-import-'))
  const targetPath = join(dir, 'snapshot.sqlite')
  const cleanup = () => rmSync(dir, { recursive: true, force: true })
  let lastError: unknown
  for (const executable of SQLITE_CLI_CANDIDATES) {
    if (executable.startsWith('/') && !existsSync(executable)) continue
    try {
      // SQLite's backup API takes a consistent view of the live DB and its WAL.
      execFileSync(executable, ['-cmd', '.timeout 3000', '-readonly', sourcePath, `.backup "${targetPath}"`], {
        timeout: 15_000, stdio: ['ignore', 'pipe', 'pipe'],
      })
      // A backup inherits WAL mode; make this private snapshot self-contained
      // before opening it read-only (no live WAL/SHM files are copied).
      execFileSync(executable, [targetPath, 'PRAGMA journal_mode=DELETE;'], { timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] })
      return { path: targetPath, cleanup }
    } catch (error) { lastError = error }
  }
  cleanup()
  throw new Error(`Could not snapshot ${basename(sourcePath)}: ${sqliteErrorMessage(lastError)}`)
}

function sqliteErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

export function querySqliteRows(dbPath: string, sql: string): Array<Record<string, unknown>> {
  let lastError: unknown = null
  for (const sqlitePath of SQLITE_CLI_CANDIDATES) {
    if (sqlitePath.startsWith('/') && !existsSync(sqlitePath)) continue
    try {
      const output = execFileSync(sqlitePath, ['-readonly', '-json', dbPath, sql], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      }).trim()
      if (!output) return []
      return JSON.parse(output) as Array<Record<string, unknown>>
    } catch (error) {
      lastError = error
      // Another sqlite3 would print the same rows and overflow the same way.
      if (isSqliteOutputOverflow(error)) break
    }
  }
  throw new Error(
    `Could not read ${basename(dbPath)} with sqlite3. Install the macOS sqlite3 CLI or rebuild native sqlite support. ${sqliteErrorMessage(lastError)}`.trim(),
    { cause: lastError },
  )
}

/** True when a query failed only because its result outgrew the output buffer. */
export function isSqliteOutputOverflow(error: unknown): boolean {
  for (let current = error; current instanceof Error; current = current.cause) {
    if ((current as NodeJS.ErrnoException).code === 'ENOBUFS') return true
  }
  return false
}

export function querySqliteSnapshot(sourcePath: string, sql: string): Array<Record<string, unknown>> {
  const snapshot = copySqliteSnapshot(sourcePath)
  try {
    return querySqliteRows(snapshot.path, sql)
  } finally {
    snapshot.cleanup()
  }
}
