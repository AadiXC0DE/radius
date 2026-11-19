import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isSqliteOutputOverflow, querySqliteRows, SQLITE_CLI_CANDIDATES } from '../browser-sqlite.ts'

/** Favicon caches can be held in SQLite EXCLUSIVE mode by a running browser.
 * Copy only this expendable cache, including its recovery files, and let SQLite
 * recover/validate the private copy. Never use this for credential stores.
 * Every query reads the same copy; the result holds one row list per query.
 */
export function queryFaviconCache(source: string, queries: readonly string[]): Array<Array<Record<string, unknown>>> {
  const nothing = () => queries.map(() => [])
  const suffixes = ['', '-wal', '-journal']
  const fingerprint = () => suffixes.map(suffix => {
    try {
      const stat = statSync(source + suffix, { bigint: true })
      return `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  })
  for (let attempt = 0; attempt < 3; attempt++) {
    const directory = mkdtempSync(join(tmpdir(), 'radius-favicon-cache-'))
    const target = join(directory, 'Favicons')
    try {
      const before = fingerprint()
      if (!before[0]) return nothing()
      suffixes.forEach((suffix, index) => {
        if (before[index]) copyFileSync(source + suffix, target + suffix)
      })
      if (JSON.stringify(before) !== JSON.stringify(fingerprint())) continue
      const sqlite = SQLITE_CLI_CANDIDATES.find(path => path === 'sqlite3' || existsSync(path))
      if (!sqlite) return nothing()
      // Writable only on our copy: journal recovery and WAL checkpointing must
      // complete before the existing read-only query helper opens the database.
      const result = execFileSync(sqlite, [target, 'PRAGMA journal_mode=DELETE; PRAGMA quick_check;'], {
        encoding: 'utf8', timeout: 3000, maxBuffer: 1024 * 1024,
      })
      if (result.trim().split('\n').at(-1) !== 'ok') continue
      return queries.map(sql => querySqliteRows(target, sql))
    } catch (error) {
      // A changing cache can be retried; missing icons never block importing.
      // A result too large to read is not a changing cache: copying again
      // would only repeat it.
      if (isSqliteOutputOverflow(error)) break
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }
  return nothing()
}
