import { existsSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

import { normalizeSqliteBindArgs } from '../encoding/safe-utf8.ts'

export interface StatementLike {
  run(...args: unknown[]): unknown
  get(...args: unknown[]): unknown
  all(...args: unknown[]): unknown[]
}

export interface SqliteDatabaseLike {
  exec(sql: string): unknown
  prepare(sql: string): StatementLike
  transaction<T extends (...args: unknown[]) => unknown>(fn: T): T
}

interface NodeSqliteDatabase {
  exec(sql: string): unknown
  prepare(sql: string): StatementLike
}

interface NodeSqliteModule {
  DatabaseSync: new (dbPath: string) => NodeSqliteDatabase
}

class SafeUtf8StatementAdapter implements StatementLike {
  private readonly statement: StatementLike

  constructor(statement: StatementLike) {
    this.statement = statement
  }

  run(...args: unknown[]): unknown {
    return this.statement.run(...normalizeSqliteBindArgs(args))
  }

  get(...args: unknown[]): unknown {
    return this.statement.get(...normalizeSqliteBindArgs(args))
  }

  all(...args: unknown[]): unknown[] {
    return this.statement.all(...normalizeSqliteBindArgs(args))
  }
}

class NodeSqliteDatabaseAdapter implements SqliteDatabaseLike {
  private readonly db: NodeSqliteDatabase

  constructor(db: NodeSqliteDatabase) {
    this.db = db
  }

  exec(sql: string): unknown {
    return this.db.exec(sql)
  }

  prepare(sql: string): StatementLike {
    return new SafeUtf8StatementAdapter(this.db.prepare(sql))
  }

  transaction<T extends (...args: unknown[]) => unknown>(fn: T): T {
    return ((...args: Parameters<T>) => {
      this.db.exec('BEGIN IMMEDIATE')
      try {
        const result = fn(...args)
        this.db.exec('COMMIT')
        return result
      } catch (error) {
        try {
          this.db.exec('ROLLBACK')
        } catch {
          // Preserve the original transaction failure.
        }
        throw error
      }
    }) as T
  }
}

export function defaultUserDataSqlitePath(fileName: string): string {
  let userData = process.cwd()
  try {
    const req = createRequire(import.meta.url)
    const electron = req('electron') as { app?: { getPath?: (key: string) => string } }
    userData = electron.app?.getPath?.('userData') ?? userData
  } catch {
    // Unit tests outside Electron use cwd.
  }
  if (!existsSync(userData)) mkdirSync(userData, { recursive: true })
  return path.join(userData, fileName)
}

function requireNodeSqlite(): NodeSqliteModule {
  const req = createRequire(import.meta.url)
  try {
    return req('node:sqlite') as NodeSqliteModule
  } catch (error) {
    throw new Error(
      'Sol persistence requires Electron/Node with node:sqlite support. Durable persistence is unavailable.',
      { cause: error },
    )
  }
}

export function openSqliteDatabase(options: {
  dbPath?: string
  db?: SqliteDatabaseLike
  defaultFileName?: string
} = {}): SqliteDatabaseLike {
  if (options.db) return options.db
  const dbPath = options.dbPath ?? defaultUserDataSqlitePath(options.defaultFileName ?? 'agent-chat.sqlite')
  mkdirSync(path.dirname(dbPath), { recursive: true })
  const sqlite = requireNodeSqlite()
  return new NodeSqliteDatabaseAdapter(new sqlite.DatabaseSync(dbPath))
}
