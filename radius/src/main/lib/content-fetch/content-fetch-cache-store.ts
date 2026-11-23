/**
 * SQLite-backed persistence for the content-fetch cache. Schema mirrors
 * Dia's `prefetched_contents` table.
 *
 * The SQLite adapter lives behind a small interface so tests can use a JS
 * Map while production uses Electron's built-in `node:sqlite` runtime.
 */

import type { CacheEntry, CacheKey } from './content-fetch-cache.ts'
import { serializeCacheKey } from './content-fetch-cache.ts'
import {
  type ConversionStrategy,
  type FetchedContent,
} from '../../../shared/content-fetch/content-fetch-models.ts'

export interface CacheStoreRow {
  cache_key: string
  partition: string
  url_transform_hash: string
  conversion_strategy: ConversionStrategy
  markdown: string
  methods: string
  link_style: string
  fetched_at: number
  prefetch_expiry: number
  max_refresh_period: number
  max_alive_refresh_period: number
}

export interface CacheStore {
  upsert(row: CacheStoreRow): void
  get(serialKey: string): CacheStoreRow | undefined
  delete(serialKey: string): void
  truncate(): void
  size(): number
}

export function inMemoryCacheStore(): CacheStore {
  const m = new Map<string, CacheStoreRow>()
  return {
    upsert(row: CacheStoreRow): void {
      m.set(row.cache_key, row)
    },
    get(key: string): CacheStoreRow | undefined {
      return m.get(key)
    },
    delete(key: string): void {
      m.delete(key)
    },
    truncate(): void {
      m.clear()
    },
    size(): number {
      return m.size
    },
  }
}

export interface SqliteDatabaseLike {
  prepare(sql: string): {
    run(...args: unknown[]): unknown
    get(...args: unknown[]): unknown
    all(...args: unknown[]): unknown[]
  }
  exec(sql: string): unknown
}

/**
 * Production cache store. Caller passes in a sync SQLite database. The
 * schema is created if missing; existing tables are left alone so
 * multi-version upgrades are safe.
 */
export function sqliteCacheStore(db: SqliteDatabaseLike): CacheStore {
  db.exec(`
    CREATE TABLE IF NOT EXISTS prefetched_contents (
      cache_key TEXT PRIMARY KEY,
      partition TEXT NOT NULL,
      url_transform_hash TEXT NOT NULL,
      conversion_strategy TEXT NOT NULL,
      markdown TEXT NOT NULL,
      methods TEXT NOT NULL,
      link_style TEXT NOT NULL,
      fetched_at INTEGER NOT NULL,
      prefetch_expiry INTEGER NOT NULL,
      max_refresh_period INTEGER NOT NULL,
      max_alive_refresh_period INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_prefetched_partition ON prefetched_contents(partition);
  `)
  const upsert = db.prepare(`
    INSERT INTO prefetched_contents
      (cache_key, partition, url_transform_hash, conversion_strategy, markdown, methods, link_style, fetched_at, prefetch_expiry, max_refresh_period, max_alive_refresh_period)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(cache_key) DO UPDATE SET
      markdown = excluded.markdown,
      methods = excluded.methods,
      fetched_at = excluded.fetched_at,
      prefetch_expiry = excluded.prefetch_expiry,
      max_refresh_period = excluded.max_refresh_period,
      max_alive_refresh_period = excluded.max_alive_refresh_period;
  `)
  const get = db.prepare(`SELECT * FROM prefetched_contents WHERE cache_key = ?`)
  const del = db.prepare(`DELETE FROM prefetched_contents WHERE cache_key = ?`)
  const truncate = db.prepare(`DELETE FROM prefetched_contents`)
  const count = db.prepare(`SELECT COUNT(*) as n FROM prefetched_contents`)
  return {
    upsert(row: CacheStoreRow): void {
      upsert.run(
        row.cache_key,
        row.partition,
        row.url_transform_hash,
        row.conversion_strategy,
        row.markdown,
        row.methods,
        row.link_style,
        row.fetched_at,
        row.prefetch_expiry,
        row.max_refresh_period,
        row.max_alive_refresh_period,
      )
    },
    get(key: string): CacheStoreRow | undefined {
      return get.get(key) as CacheStoreRow | undefined
    },
    delete(key: string): void {
      del.run(key)
    },
    truncate(): void {
      truncate.run()
    },
    size(): number {
      const r = count.get() as { n?: number } | undefined
      return r?.n ?? 0
    },
  }
}

export function entryToRow(entry: CacheEntry): CacheStoreRow {
  return {
    cache_key: serializeCacheKey(entry.key),
    partition: entry.key.partition,
    url_transform_hash: entry.key.urlTransformHash,
    conversion_strategy: entry.key.conversionStrategy,
    markdown: entry.content.webContent,
    methods: JSON.stringify(entry.content.methods),
    link_style: entry.content.linkStyle,
    fetched_at: entry.insertedAt,
    prefetch_expiry: entry.content.prefetchExpiry,
    max_refresh_period: entry.content.maxRefreshPeriod,
    max_alive_refresh_period: entry.content.maxAliveRefreshPeriod,
  }
}

export function rowToEntry(row: CacheStoreRow): CacheEntry {
  let methods: string[] = []
  try {
    methods = JSON.parse(row.methods)
  } catch {
    methods = [row.methods]
  }
  const content: FetchedContent = {
    methods,
    conversionStrategy: row.conversion_strategy,
    urlTransformHash: row.url_transform_hash,
    linkStyle: row.link_style as FetchedContent['linkStyle'],
    webContent: row.markdown,
    prefetchExpiry: row.prefetch_expiry,
    maxRefreshPeriod: row.max_refresh_period,
    maxAliveRefreshPeriod: row.max_alive_refresh_period,
  }
  const key: CacheKey = {
    partition: row.partition,
    urlTransformHash: row.url_transform_hash,
    conversionStrategy: row.conversion_strategy,
  }
  return { key, content, refreshMode: 'refreshPeriodically', reads: 0, insertedAt: row.fetched_at }
}

export function createPersistFn(store: CacheStore): (entry: CacheEntry) => void {
  return (entry) => store.upsert(entryToRow(entry))
}

export function createHydrateFn(store: CacheStore): (key: CacheKey) => CacheEntry | undefined {
  return (key) => {
    const row = store.get(serializeCacheKey(key))
    return row ? rowToEntry(row) : undefined
  }
}
