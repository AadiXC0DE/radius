import test from 'node:test'
import assert from 'node:assert/strict'

import {
  getInstalledCache,
  installContentFetchCachePersistence,
} from '../../../src/main/lib/content-fetch/cache-bootstrap.ts'
import {
  inMemoryCacheStore,
  sqliteCacheStore,
  createHydrateFn,
  createPersistFn,
} from '../../../src/main/lib/content-fetch/content-fetch-cache-store.ts'
import {
  ContentFetchCache,
  resetContentFetchCache,
  setContentFetchCache,
} from '../../../src/main/lib/content-fetch/content-fetch-cache.ts'

const FRESH = {
  methods: ['x'],
  conversionStrategy: 'convertHTMLToMarkdown' as const,
  urlTransformHash: 'h',
  linkStyle: 'inline' as const,
  webContent: 'persisted body',
  prefetchExpiry: Date.now() + 60_000,
  maxRefreshPeriod: 60_000,
  maxAliveRefreshPeriod: 600_000,
}

test('installContentFetchCachePersistence in-memory variant wires persist + hydrate', () => {
  resetContentFetchCache()
  const stop = installContentFetchCachePersistence({ inMemory: true })
  try {
    const cache = getInstalledCache()
    const key = { partition: 'p', urlTransformHash: 'h', conversionStrategy: 'convertHTMLToMarkdown' as const }
    cache.set(key, FRESH)
    cache.clear() // drop the in-memory LRU; hydrate should still find it
    const hit = cache.get(key)
    assert.ok(hit)
    assert.equal(hit.webContent, 'persisted body')
  } finally {
    stop()
  }
})

test('cache survives a process-restart simulation when the same store is provided', () => {
  resetContentFetchCache()
  const store = inMemoryCacheStore()
  const cache1 = new ContentFetchCache({
    persist: createPersistFn(store),
    hydrate: createHydrateFn(store),
  })
  setContentFetchCache(cache1)
  const key = { partition: 'p2', urlTransformHash: 'h2', conversionStrategy: 'convertHTMLToMarkdown' as const }
  cache1.set(key, FRESH)
  // Simulate a restart: drop the in-memory cache instance, reinstall against
  // the same disk store, expect a hit on the persisted entry.
  const cache2 = new ContentFetchCache({
    persist: createPersistFn(store),
    hydrate: createHydrateFn(store),
  })
  setContentFetchCache(cache2)
  const hit = cache2.get(key)
  assert.ok(hit)
  assert.equal(hit.webContent, 'persisted body')
  resetContentFetchCache()
})

test('sqliteCacheStore round-trips cache rows via the SQLite interface', () => {
  // Tiny in-memory mock of the sync SQLite surface that returns the row
  // from a SQL-less Map. Lets us exercise the row-shape conversions.
  const rows = new Map<string, Record<string, unknown>>()
  const db = {
    exec: (_sql: string) => undefined,
    prepare: (sql: string) => ({
      run: (...args: unknown[]) => {
        if (/INSERT INTO/i.test(sql) && args.length >= 11) {
          rows.set(args[0] as string, {
            cache_key: args[0],
            partition: args[1],
            url_transform_hash: args[2],
            conversion_strategy: args[3],
            markdown: args[4],
            methods: args[5],
            link_style: args[6],
            fetched_at: args[7],
            prefetch_expiry: args[8],
            max_refresh_period: args[9],
            max_alive_refresh_period: args[10],
          })
        } else if (/DELETE FROM/i.test(sql) && args.length === 1) {
          rows.delete(args[0] as string)
        } else if (/DELETE FROM/i.test(sql)) {
          rows.clear()
        }
        return undefined
      },
      get: (...args: unknown[]) => {
        if (/SELECT \*/i.test(sql)) return rows.get(args[0] as string) ?? undefined
        if (/COUNT\(\*\)/i.test(sql)) return { n: rows.size }
        return undefined
      },
      all: () => Array.from(rows.values()),
    }),
  }
  const store = sqliteCacheStore(db)
  store.upsert({
    cache_key: 'p|h|convertHTMLToMarkdown',
    partition: 'p',
    url_transform_hash: 'h',
    conversion_strategy: 'convertHTMLToMarkdown',
    markdown: '# hi',
    methods: '["x"]',
    link_style: 'inline',
    fetched_at: 0,
    prefetch_expiry: Date.now() + 60_000,
    max_refresh_period: 60_000,
    max_alive_refresh_period: 600_000,
  })
  assert.equal(store.size(), 1)
  const row = store.get('p|h|convertHTMLToMarkdown')
  assert.ok(row)
  assert.equal(row.markdown, '# hi')
  store.delete('p|h|convertHTMLToMarkdown')
  assert.equal(store.size(), 0)
})
