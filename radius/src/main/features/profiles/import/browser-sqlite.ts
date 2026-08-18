import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

export const SQLITE_CLI_CANDIDATES = ['/usr/bin/sqlite3', '/opt/homebrew/bin/sqlite3', 'sqlite3']

export function copySqliteSnapshot(sourcePath: string): { path: string; cleanup: () => void } {
  const dir = join(tmpdir(), `radius-browser-import-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`)
  mkdirSync(dir, { recursive: true })
  const targetPath = join(dir, basename(sourcePath))
  copyFileSync(sourcePath, targetPath)

  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${sourcePath}${suffix}`
    if (existsSync(sidecar)) {
      try {
        copyFileSync(sidecar, `${targetPath}${suffix}`)
      } catch {
        // Sidecars can rotate while the source browser is running; the base
        // snapshot is still useful for best-effort import reads.
      }
    }
  }

  return {
    path: targetPath,
    cleanup: () => {
      try {
        rmSync(dir, { recursive: true, force: true })
      } catch {
        // Best-effort temp cleanup.
      }
    },
  }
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
    }
  }
  throw new Error(`Could not read ${basename(dbPath)} with sqlite3. Install the macOS sqlite3 CLI or rebuild native sqlite support. ${sqliteErrorMessage(lastError)}`.trim())
}

export function querySqliteSnapshot(sourcePath: string, sql: string): Array<Record<string, unknown>> {
  const snapshot = copySqliteSnapshot(sourcePath)
  try {
    return querySqliteRows(snapshot.path, sql)
  } finally {
    snapshot.cleanup()
  }
}
