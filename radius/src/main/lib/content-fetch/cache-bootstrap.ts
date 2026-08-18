/**
 * Cache persistence bootstrap. Mounts a `node:sqlite` database at
 * `<userData>/tab-context-cache.sqlite` and wires it into the
 * `ContentFetchCache` singleton via `persist` + `hydrate` callbacks so:
 *
 *   - cache writes are mirrored to disk synchronously
 *   - cache misses fall back to disk before treating the entry as missing
 *
 * Idempotent. Tests may pass an explicit in-memory store via the override.
 */

import {
  ContentFetchCache,
  setContentFetchCache,
  getContentFetchCache,
} from './content-fetch-cache.ts'
import {
  createHydrateFn,
  createPersistFn,
  inMemoryCacheStore,
  type CacheStore,
  sqliteCacheStore,
} from './content-fetch-cache-store.ts'
import { tabContextDebugLog } from './debug-log.ts'
import {
  defaultUserDataSqlitePath,
  openSqliteDatabase,
  type SqliteDatabaseLike,
} from '../persistence/sqlite-database.ts'

const DB_FILENAME = 'tab-context-cache.sqlite'

let installed = false

function defaultDbPath(): string {
  return defaultUserDataSqlitePath(DB_FILENAME)
}

interface InstallOptions {
  /** Override the SQLite file location; defaults to <userData>/tab-context-cache.sqlite. */
  dbPath?: string
  /** Skip SQLite entirely; use an in-memory store. Used by tests. */
  inMemory?: boolean
  /** Inject a pre-opened DB; used by tests / shared-DB scenarios. */
  db?: SqliteDatabaseLike
}

export function installContentFetchCachePersistence(options: InstallOptions = {}): () => void {
  if (installed) return () => undefined
  installed = true

  let store: CacheStore
  if (options.inMemory) {
    store = inMemoryCacheStore()
    tabContextDebugLog('[CACHE] persistence=in-memory')
  } else if (options.db) {
    store = sqliteCacheStore(options.db)
    tabContextDebugLog('[CACHE] persistence=injected-db')
  } else {
    const dbPath = options.dbPath ?? defaultDbPath()
    const db = openSqliteDatabase({ dbPath })
    db.exec('PRAGMA journal_mode = WAL;')
    store = sqliteCacheStore(db)
    tabContextDebugLog('[CACHE] persistence=sqlite path=', dbPath)
  }

  const cache = new ContentFetchCache({
    persist: createPersistFn(store),
    hydrate: createHydrateFn(store),
  })
  setContentFetchCache(cache)
  return () => {
    installed = false
    setContentFetchCache(new ContentFetchCache())
  }
}

export function getInstalledCache(): ContentFetchCache {
  return getContentFetchCache()
}
