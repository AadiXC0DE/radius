import { existsSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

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

type SqliteBindValue = string | number | null | Uint8Array

const MAX_SQLITE_TEXT_BIND_CHARS = 16_000_000

function truncateSqliteTextBind(value: string): string {
  if (value.length <= MAX_SQLITE_TEXT_BIND_CHARS) return value
  return `${value.slice(0, MAX_SQLITE_TEXT_BIND_CHARS)}\n... truncated ${value.length - MAX_SQLITE_TEXT_BIND_CHARS} chars before SQLite bind ...`
}

function stringifySqliteBindObject(value: object): string {
  const seen = new WeakSet<object>()
  try {
    const json = JSON.stringify(value, (_key, current: unknown) => {
      if (current === undefined || typeof current === 'function' || typeof current === 'symbol') return undefined
      if (typeof current === 'bigint') return current.toString()
      if (typeof current === 'number') return Number.isFinite(current) ? current : null
      if (typeof current === 'string') return truncateSqliteTextBind(current)
      if (current && typeof current === 'object') {
        if (seen.has(current)) return '[Circular]'
        seen.add(current)
      }
      return current
    })
    if (typeof json === 'string') return json
  } catch {
    // Fall through to a stable, bind-safe description.
  }
  return Object.prototype.toString.call(value)
}

function normalizeSqliteBindValue(value: unknown): SqliteBindValue {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') return truncateSqliteTextBind(value)
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'bigint') return value.toString()
  if (typeof value === 'boolean') return value ? 1 : 0
  if (typeof value === 'function' || typeof value === 'symbol') return null
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : null
  if (value instanceof URL) return value.toString()
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  }
  if (typeof value === 'object') return truncateSqliteTextBind(stringifySqliteBindObject(value))
  return null
}

function normalizeSqliteBindArgs(args: unknown[]): SqliteBindValue[] {
  return args.map(normalizeSqliteBindValue)
}

class NodeSqliteStatementAdapter implements StatementLike {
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
    return new NodeSqliteStatementAdapter(this.db.prepare(sql))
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
