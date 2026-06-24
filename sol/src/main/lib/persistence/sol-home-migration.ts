import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

import { writeUtf8Atomic } from '../encoding/safe-utf8.ts'
import {
  openSqliteDatabase,
  type SqliteDatabaseLike,
} from './sqlite-database.ts'

const SOL_HOME_DIR_NAME = '.sol'
const LEGACY_SOL_BROWSER_HOME_DIR_NAME = '.sol-browser'
const SOL_HOME_DATA_ENTRIES = new Set([
  'memories',
  'memory-rollouts',
  'pi',
  'pi-sessions',
  'pi-sessions-host-validation',
  'skills',
  'state',
  'worktrees',
])

type JsonObject = { [key: string]: JsonValue }
type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject
type SqliteRow = Record<string, unknown>

const AGENT_CHAT_DB_NAME = 'agent-chat.sqlite'
const MEMORY_STAGE1_JOB_KIND = 'memory_stage1'
const postRenameCleanupAttemptedSolHomes = new Set<string>()

function isDirectory(candidate: string): boolean {
  try {
    return statSync(candidate).isDirectory()
  } catch {
    return false
  }
}

function solHomeDirectoryHasData(solHome: string): boolean {
  try {
    return readdirSync(solHome, { withFileTypes: true })
      .some((entry) => {
        if (!SOL_HOME_DATA_ENTRIES.has(entry.name)) return false
        if (!entry.isDirectory()) return true
        return !isEffectivelyEmptyDirectory(path.join(solHome, entry.name))
      })
  } catch {
    return false
  }
}

function isEffectivelyEmptyDirectory(dir: string): boolean {
  try {
    return readdirSync(dir, { withFileTypes: true }).every((entry) => {
      if (entry.name === '.DS_Store') return true
      if (entry.isDirectory()) return isEffectivelyEmptyDirectory(path.join(dir, entry.name))
      return false
    })
  } catch {
    return false
  }
}

function solHomeDirectoryCanBeReplaced(solHome: string): boolean {
  try {
    return readdirSync(solHome, { withFileTypes: true }).every((entry) => {
      if (entry.name === '.DS_Store') return true
      if (!SOL_HOME_DATA_ENTRIES.has(entry.name)) return false
      if (!entry.isDirectory()) return false
      return isEffectivelyEmptyDirectory(path.join(solHome, entry.name))
    })
  } catch {
    return false
  }
}

function replaceBoundedPathOccurrences(
  value: string,
  from: string,
  to: string,
  isBoundaryAfter: (value: string, index: number) => boolean,
): string {
  if (!from) return value

  let changed = false
  let next = ''
  let offset = 0

  while (offset < value.length) {
    const matchIndex = value.indexOf(from, offset)
    if (matchIndex === -1) {
      next += value.slice(offset)
      break
    }

    const afterMatchIndex = matchIndex + from.length
    next += value.slice(offset, matchIndex)

    if (isBoundaryAfter(value, afterMatchIndex)) {
      next += to
      changed = true
    } else {
      next += from
    }

    offset = afterMatchIndex
  }

  return changed ? next : value
}

function isRawPathBoundaryAfter(value: string, index: number): boolean {
  return index >= value.length || value[index] === path.sep
}

function isEncodedPathBoundaryAfter(value: string, index: number): boolean {
  return index >= value.length || value.slice(index, index + 3).toLowerCase() === '%2f'
}

function isPathInsideDirectory(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate)
  return relative === '' || (relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative))
}

function replaceSolHomeReferences(value: JsonValue, legacyHome: string, solHome: string): {
  changed: boolean
  value: JsonValue
} {
  const encodedLegacyHome = encodeURIComponent(legacyHome)
  const encodedSolHome = encodeURIComponent(solHome)

  if (typeof value === 'string') {
    const next = replaceBoundedPathOccurrences(
      replaceBoundedPathOccurrences(value, legacyHome, solHome, isRawPathBoundaryAfter),
      encodedLegacyHome,
      encodedSolHome,
      isEncodedPathBoundaryAfter,
    )
    return { changed: next !== value, value: next }
  }

  if (Array.isArray(value)) {
    let changed = false
    const next = value.map((item) => {
      const replacement = replaceSolHomeReferences(item, legacyHome, solHome)
      changed ||= replacement.changed
      return replacement.value
    })
    return { changed, value: next }
  }

  if (value && typeof value === 'object') {
    let changed = false
    const next: JsonObject = {}
    for (const [key, item] of Object.entries(value)) {
      const replacement = replaceSolHomeReferences(item, legacyHome, solHome)
      changed ||= replacement.changed
      next[key] = replacement.value
    }
    return { changed, value: next }
  }

  return { changed: false, value }
}

function replaceSolHomeStringReference(value: string, legacyHome: string, solHome: string): string {
  return replaceSolHomeReferences(value, legacyHome, solHome).value as string
}

function rewriteJsonPathReferences(filePath: string, legacyHome: string, solHome: string): void {
  if (!existsSync(filePath)) return

  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as JsonValue
    const replacement = replaceSolHomeReferences(parsed, legacyHome, solHome)
    if (replacement.changed) {
      writeUtf8Atomic(filePath, `${JSON.stringify(replacement.value, null, 2)}\n`)
    }
  } catch (error) {
    console.warn('[sol-home-migration] failed to rewrite persisted path references', {
      filePath,
      error,
    })
  }
}

function rewriteSolHomeMetadataReferences(solHome: string, legacyHome: string): void {
  for (const dir of [path.join(solHome, 'state'), path.join(solHome, 'worktrees')]) {
    if (!isDirectory(dir)) continue
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || (!entry.name.endsWith('.json') && !entry.name.endsWith('.json.bak'))) continue
      rewriteJsonPathReferences(path.join(dir, entry.name), legacyHome, solHome)
    }
  }
}

function chatHistoryHashPart(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24)
}

function hasSqliteTable(db: SqliteDatabaseLike, table: string): boolean {
  return Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table))
}

function hasSqliteColumn(db: SqliteDatabaseLike, table: string, column: string): boolean {
  return db.prepare(`PRAGMA table_info(${table})`).all()
    .some((row) => typeof (row as { name?: unknown }).name === 'string' && (row as { name: string }).name === column)
}

function sqliteText(row: SqliteRow, column: string): string {
  const value = row[column]
  return typeof value === 'string' ? value : ''
}

function sqliteTimestamp(row: SqliteRow, column: string): number {
  const value = Number(row[column])
  return Number.isFinite(value) && value > 0 ? value : 0
}

function updateSqliteTextColumns(
  db: SqliteDatabaseLike,
  table: string,
  columns: string[],
  legacyHome: string,
  solHome: string,
): void {
  if (!hasSqliteTable(db, table)) return
  const existingColumns = columns.filter((column) => hasSqliteColumn(db, table, column))
  if (existingColumns.length === 0) return

  const rows = db.prepare(`SELECT rowid, ${existingColumns.join(', ')} FROM ${table}`).all() as SqliteRow[]
  const update = db.prepare(`
    UPDATE ${table}
    SET ${existingColumns.map((column) => `${column} = ?`).join(', ')}
    WHERE rowid = ?
  `)

  for (const row of rows) {
    let changed = false
    const values = existingColumns.map((column) => {
      const previous = row[column]
      if (typeof previous !== 'string') return previous ?? null
      const next = replaceSolHomeStringReference(previous, legacyHome, solHome)
      changed ||= next !== previous
      return next
    })
    if (changed) update.run(...values, row.rowid)
  }
}

function rewriteAgentChatSessionReferences(
  db: SqliteDatabaseLike,
  legacyHome: string,
  solHome: string,
): void {
  if (!hasSqliteTable(db, 'chat_sessions')) return
  const rows = db.prepare(`
    SELECT rowid, scope_hash, session_hash, scope_id, session_id,
           persistence_root_path, updated_at, created_at
    FROM chat_sessions
  `).all() as SqliteRow[]

  const selectDuplicateSession = db.prepare(`
    SELECT rowid
    FROM chat_sessions
    WHERE scope_hash = ? AND session_hash = ? AND rowid != ?
  `)
  const updateSession = db.prepare(`
    UPDATE chat_sessions
    SET scope_hash = ?,
        scope_id = ?,
        persistence_root_path = ?
    WHERE rowid = ?
  `)
  const mergeDuplicateSession = db.prepare(`
    UPDATE chat_sessions
    SET scope_id = ?,
        persistence_root_path = ?,
        updated_at = MAX(updated_at, ?),
        created_at = CASE
          WHEN created_at > 0 AND ? > 0 THEN MIN(created_at, ?)
          WHEN ? > 0 THEN ?
          ELSE created_at
        END
    WHERE rowid = ?
  `)
  const deleteSession = db.prepare('DELETE FROM chat_sessions WHERE rowid = ?')
  const updateMessages = hasSqliteTable(db, 'chat_messages')
    ? db.prepare('UPDATE chat_messages SET scope_hash = ? WHERE scope_hash = ? AND session_hash = ?')
    : null
  const updateMessagesIgnoringConflicts = hasSqliteTable(db, 'chat_messages')
    ? db.prepare('UPDATE OR IGNORE chat_messages SET scope_hash = ? WHERE scope_hash = ? AND session_hash = ?')
    : null
  const deleteStaleMessages = hasSqliteTable(db, 'chat_messages')
    ? db.prepare('DELETE FROM chat_messages WHERE scope_hash = ? AND session_hash = ?')
    : null
  const updateMemoryJobs = hasSqliteTable(db, 'memory_jobs')
    ? db.prepare('UPDATE memory_jobs SET job_key = ? WHERE kind = ? AND job_key = ?')
    : null
  const updateMemoryJobsIgnoringConflicts = hasSqliteTable(db, 'memory_jobs')
    ? db.prepare('UPDATE OR IGNORE memory_jobs SET job_key = ? WHERE kind = ? AND job_key = ?')
    : null
  const deleteStaleMemoryJobs = hasSqliteTable(db, 'memory_jobs')
    ? db.prepare('DELETE FROM memory_jobs WHERE kind = ? AND job_key = ?')
    : null

  for (const row of rows) {
    const previousScopeHash = sqliteText(row, 'scope_hash')
    const sessionHash = sqliteText(row, 'session_hash')
    const previousScopeId = sqliteText(row, 'scope_id')
    const previousPersistenceRootPath = sqliteText(row, 'persistence_root_path')
    const nextPersistenceRootPath = replaceSolHomeStringReference(previousPersistenceRootPath, legacyHome, solHome)
    const nextScopeId = replaceSolHomeStringReference(previousScopeId, legacyHome, solHome)
    const nextScopeHash = nextPersistenceRootPath === previousPersistenceRootPath
      ? previousScopeHash
      : chatHistoryHashPart(nextPersistenceRootPath)

    if (
      nextScopeHash === previousScopeHash
      && nextScopeId === previousScopeId
      && nextPersistenceRootPath === previousPersistenceRootPath
    ) {
      continue
    }

    const previousThreadId = `${previousScopeHash}:${sessionHash}`
    const nextThreadId = `${nextScopeHash}:${sessionHash}`
    const duplicateSession = nextScopeHash === previousScopeHash
      ? null
      : selectDuplicateSession.get(nextScopeHash, sessionHash, row.rowid) as SqliteRow | undefined
    if (duplicateSession) {
      updateMessagesIgnoringConflicts?.run(nextScopeHash, previousScopeHash, sessionHash)
      deleteStaleMessages?.run(previousScopeHash, sessionHash)
      updateSqliteMemoryStage1RowsForThread(
        db,
        {
          previousThreadId,
          nextThreadId,
          previousScopeHash,
          nextScopeHash,
          sessionHash,
          nextScopeId,
          nextPersistenceRootPath,
        },
        legacyHome,
        solHome,
        { ignoreConflicts: true },
      )
      updateMemoryJobsIgnoringConflicts?.run(nextThreadId, MEMORY_STAGE1_JOB_KIND, previousThreadId)
      deleteStaleMemoryJobs?.run(MEMORY_STAGE1_JOB_KIND, previousThreadId)
      const createdAt = sqliteTimestamp(row, 'created_at')
      mergeDuplicateSession.run(
        nextScopeId,
        nextPersistenceRootPath,
        sqliteTimestamp(row, 'updated_at'),
        createdAt,
        createdAt,
        createdAt,
        createdAt,
        duplicateSession.rowid,
      )
      deleteSession.run(row.rowid)
      continue
    }

    updateMessages?.run(nextScopeHash, previousScopeHash, sessionHash)
    updateSqliteMemoryStage1RowsForThread(
      db,
      {
        previousThreadId,
        nextThreadId,
        previousScopeHash,
        nextScopeHash,
        sessionHash,
        nextScopeId,
        nextPersistenceRootPath,
      },
      legacyHome,
      solHome,
    )
    updateMemoryJobs?.run(nextThreadId, MEMORY_STAGE1_JOB_KIND, previousThreadId)
    updateSession.run(nextScopeHash, nextScopeId, nextPersistenceRootPath, row.rowid)
  }
}

function updateSqliteMemoryStage1RowsForThread(
  db: SqliteDatabaseLike,
  input: {
    previousThreadId: string
    nextThreadId: string
    previousScopeHash: string
    nextScopeHash: string
    sessionHash: string
    nextScopeId: string
    nextPersistenceRootPath: string
  },
  legacyHome: string,
  solHome: string,
  options: { ignoreConflicts?: boolean } = {},
): void {
  if (!hasSqliteTable(db, 'memory_stage1_outputs')) return
  const rows = db.prepare(`
    SELECT rowid, rollout_path, cwd
    FROM memory_stage1_outputs
    WHERE thread_id = ? OR (scope_hash = ? AND session_hash = ?)
  `).all(input.previousThreadId, input.previousScopeHash, input.sessionHash) as SqliteRow[]
  if (rows.length === 0) return

  const updateVerb = options.ignoreConflicts ? 'UPDATE OR IGNORE' : 'UPDATE'
  const update = db.prepare(`
    ${updateVerb} memory_stage1_outputs
    SET thread_id = ?,
        scope_hash = ?,
        scope_id = ?,
        persistence_root_path = ?,
        rollout_path = ?,
        cwd = ?
    WHERE rowid = ?
  `)
  const deleteStale = options.ignoreConflicts
    ? db.prepare(`
      DELETE FROM memory_stage1_outputs
      WHERE rowid = ?
        AND (thread_id = ? OR (scope_hash = ? AND session_hash = ?))
    `)
    : null

  for (const row of rows) {
    update.run(
      input.nextThreadId,
      input.nextScopeHash,
      input.nextScopeId,
      input.nextPersistenceRootPath,
      replaceSolHomeStringReference(sqliteText(row, 'rollout_path'), legacyHome, solHome),
      replaceSolHomeStringReference(sqliteText(row, 'cwd'), legacyHome, solHome),
      row.rowid,
    )
    deleteStale?.run(row.rowid, input.previousThreadId, input.previousScopeHash, input.sessionHash)
  }
}

function rewriteAgentChatSqliteReferences(solHome: string, legacyHome: string): void {
  const dbPath = path.join(solHome, 'state', AGENT_CHAT_DB_NAME)
  if (!existsSync(dbPath)) return

  try {
    const db = openSqliteDatabase({ dbPath })
    db.exec('PRAGMA foreign_keys = OFF')
    db.exec('BEGIN IMMEDIATE')
    try {
      rewriteAgentChatSessionReferences(db, legacyHome, solHome)
      updateSqliteTextColumns(db, 'chat_conversations', [
        'scope_id',
        'persistence_root_path',
        'project_path',
      ], legacyHome, solHome)
      updateSqliteTextColumns(db, 'turn_file_changes', ['project_path'], legacyHome, solHome)
      updateSqliteTextColumns(db, 'memory_stage1_outputs', [
        'scope_id',
        'persistence_root_path',
        'rollout_path',
        'cwd',
      ], legacyHome, solHome)
      db.exec('COMMIT')
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // Preserve the migration rewrite failure.
      }
      throw error
    } finally {
      db.exec('PRAGMA foreign_keys = ON')
    }
  } catch (error) {
    console.warn('[sol-home-migration] failed to rewrite chat SQLite path references', {
      dbPath,
      legacyHome,
      solHome,
      error,
    })
  }
}

function readLinkedWorktreeCommonGitDir(worktreePath: string): string | null {
  try {
    const gitFilePath = path.join(worktreePath, '.git')
    if (!statSync(gitFilePath).isFile()) return null

    const gitFile = readFileSync(gitFilePath, 'utf8').trim()
    const gitDirMatch = /^gitdir:\s*(.+)$/i.exec(gitFile)
    if (!gitDirMatch) return null

    const gitDir = path.resolve(worktreePath, gitDirMatch[1].trim())
    const commonDir = readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim()
    return path.resolve(gitDir, commonDir)
  } catch {
    return null
  }
}

function collectMovedWorktreePathsFromFile(filePath: string, solHome: string): string[] {
  const paths = new Set<string>()
  if (!existsSync(filePath)) return []

  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Array<{
      rootPath?: unknown
      worktree?: { path?: unknown }
    }>
    if (!Array.isArray(parsed)) return []

    for (const record of parsed) {
      if (typeof record.rootPath === 'string' && isPathInsideDirectory(solHome, record.rootPath)) {
        paths.add(record.rootPath)
      }
      if (typeof record.worktree?.path === 'string' && isPathInsideDirectory(solHome, record.worktree.path)) {
        paths.add(record.worktree.path)
      }
    }
  } catch (error) {
    console.warn('[sol-home-migration] failed to read Sol worktree metadata', {
      filePath,
      error,
    })
  }

  return [...paths]
}

function collectMovedWorktreePaths(solHome: string): string[] {
  const metadataPath = path.join(solHome, 'worktrees', 'worktrees.json')
  const metadataBackupPath = `${metadataPath}.bak`
  const paths = new Set<string>()

  for (const worktreePath of collectMovedWorktreePathsFromFile(metadataPath, solHome)) {
    paths.add(worktreePath)
  }
  for (const worktreePath of collectMovedWorktreePathsFromFile(metadataBackupPath, solHome)) {
    paths.add(worktreePath)
  }

  return [...paths]
}

function repairMovedSolWorktrees(solHome: string): void {
  const worktreesByGitDir = new Map<string, string[]>()

  for (const worktreePath of collectMovedWorktreePaths(solHome)) {
    const commonGitDir = readLinkedWorktreeCommonGitDir(worktreePath)
    if (!commonGitDir) continue
    const paths = worktreesByGitDir.get(commonGitDir) ?? []
    paths.push(worktreePath)
    worktreesByGitDir.set(commonGitDir, paths)
  }

  for (const [commonGitDir, worktreePaths] of worktreesByGitDir) {
    try {
      execFileSync('git', ['--git-dir', commonGitDir, 'worktree', 'repair', ...worktreePaths], {
        stdio: 'ignore',
      })
    } catch (error) {
      console.warn('[sol-home-migration] failed to repair moved Sol worktrees', {
        commonGitDir,
        worktreePaths,
        error,
      })
    }
  }
}

function finishMigratedSolHome(solHome: string, legacyHome: string): string {
  postRenameCleanupAttemptedSolHomes.add(solHome)

  try {
    rewriteSolHomeMetadataReferences(solHome, legacyHome)
  } catch (error) {
    console.warn('[sol-home-migration] migrated Sol home, but failed to rewrite all path references', {
      legacyHome,
      solHome,
      error,
    })
  }

  try {
    rewriteAgentChatSqliteReferences(solHome, legacyHome)
  } catch (error) {
    console.warn('[sol-home-migration] migrated Sol home, but failed to rewrite chat SQLite references', {
      legacyHome,
      solHome,
      error,
    })
  }

  try {
    repairMovedSolWorktrees(solHome)
  } catch (error) {
    console.warn('[sol-home-migration] migrated Sol home, but failed to repair all worktrees', {
      legacyHome,
      solHome,
      error,
    })
  }

  return solHome
}

function renameLegacyHomeToSolHome(legacyHome: string, solHome: string): string {
  try {
    renameSync(legacyHome, solHome)
  } catch (error) {
    console.warn('[sol-home-migration] failed to rename legacy Sol home; continuing with legacy path', {
      legacyHome,
      solHome,
      error,
    })
    return legacyHome
  }

  return finishMigratedSolHome(solHome, legacyHome)
}

export function migrateDefaultSolHome(userHome = homedir()): string {
  const solHome = path.join(userHome, SOL_HOME_DIR_NAME)
  const legacyHome = path.join(userHome, LEGACY_SOL_BROWSER_HOME_DIR_NAME)

  if (!isDirectory(legacyHome)) {
    if (
      isDirectory(solHome)
      && solHomeDirectoryHasData(solHome)
      && !postRenameCleanupAttemptedSolHomes.has(solHome)
    ) {
      return finishMigratedSolHome(solHome, legacyHome)
    }
    return solHome
  }

  if (isDirectory(solHome)) {
    if (solHomeDirectoryHasData(solHome)) return solHome

    if (solHomeDirectoryCanBeReplaced(solHome)) {
      try {
        rmSync(solHome, { recursive: true })
      } catch (error) {
        console.warn('[sol-home-migration] failed to remove empty Sol home; continuing with legacy path', {
          legacyHome,
          solHome,
          error,
        })
        return legacyHome
      }

      return renameLegacyHomeToSolHome(legacyHome, solHome)
    }

    console.warn('[sol-home-migration] found non-Sol ~/.sol contents; continuing with legacy path', {
      legacyHome,
      solHome,
    })
    return legacyHome
  }

  if (existsSync(solHome)) {
    console.warn('[sol-home-migration] found non-directory ~/.sol path; continuing with legacy path', {
      legacyHome,
      solHome,
    })
    return legacyHome
  }

  return renameLegacyHomeToSolHome(legacyHome, solHome)
}

export function _migrateDefaultSolHomeForTests(userHome: string): string {
  return migrateDefaultSolHome(userHome)
}
