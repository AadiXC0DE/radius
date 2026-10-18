import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

import type { ExtractedCookie } from '@inspector/profile-extractor'
import type { importCookiesToProfile } from '../../src/main/features/profiles/import/browser-secret-import.ts'

const source = readFileSync(new URL('../../src/main/features/profiles/import/browser-secret-import.ts', import.meta.url), 'utf8')
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText
const now = Date.now()
const fixture = (overrides: Partial<ExtractedCookie> = {}): ExtractedCookie => ({
  host: '.fixture.test', name: 'fixture', value: 'synthetic', path: '/',
  secure: true, httpOnly: true, expiresAt: now + 86_400_000, ...overrides,
})

function harness(entries: ExtractedCookie[], options: {
  set?: () => Promise<void>
  flush?: () => Promise<void>
} = {}) {
  const app = new EventEmitter()
  const writes: Array<Record<string, unknown>> = []
  let flushes = 0
  let nextTimer = 0
  const timers = new Map<number, () => void>()
  const dependencies: Record<string, unknown> = {
    'node:fs': { existsSync: () => true },
    'node:path': path,
    electron: { app, session: { fromPartition: () => ({ cookies: {
      set: async (details: Record<string, unknown>) => { writes.push(details); await options.set?.() },
      flushStore: async () => { flushes++; await options.flush?.() },
    } }) } },
    '@inspector/profile-extractor': {
      extractChromiumCookiesFromProfile: () => ({ count: entries.length, entries }),
      extractBrowserProfiles: () => ({ profiles: [{ cookies: { entries } }], warnings: [] }),
    },
    './chromium-secret-codec': { deriveChromiumMacSecret: () => Buffer.alloc(16) },
    './chromium-safe-storage': { getChromiumSafeStoragePassword: async () => 'fixture' },
    './browser-sqlite': { querySqliteSnapshot: () => entries.map(cookie => ({
      ...cookie, expiry: cookie.expiresAt! / 1000, isSecure: 1, isHttpOnly: 1,
    })) },
  }
  const exports = {} as { importCookiesToProfile: typeof importCookiesToProfile }
  runInNewContext(code, {
    exports, Buffer, URL, Error, Date: class extends Date { static now() { return now } },
    require: (name: string) => {
      assert.ok(name in dependencies, `Unexpected dependency: ${name}`)
      return dependencies[name]
    },
    setTimeout: (callback: () => void, delay: number) => {
      assert.equal(delay, 15_000)
      timers.set(++nextTimer, callback)
      return nextTimer
    },
    clearTimeout: (id: number) => { timers.delete(id) },
  })
  return {
    app, writes, timers,
    get flushes() { return flushes },
    run: (sourceBrowser: 'chrome' | 'safari' | 'firefox' = 'chrome') => exports.importCookiesToProfile({
      sourceBrowser, sourceProfilePath: '/synthetic/Default', cookieDbPath: '/synthetic/Default/Cookies',
      profile: { partition: 'synthetic' } as Parameters<typeof importCookiesToProfile>[0]['profile'],
    }),
    expire: () => { assert.equal(timers.size, 1); [...timers.values()][0]() },
    assertClean: () => {
      assert.equal(timers.size, 0)
      assert.equal(app.listenerCount('child-process-gone'), 0)
    },
  }
}

test('cookie import preserves source timestamps, partitioning, and security attributes', async () => {
  const h = harness([fixture({ createdAt: now - 200_000, lastAccessedAt: now - 100_000,
    partitionKey: { topLevelSite: 'https://top.test', hasCrossSiteAncestor: true }, sameSite: 0 })])
  const result = await h.run()
  assert.equal(result.importedCount, 1)
  assert.equal(h.writes[0].creationDate, (now - 200_000) / 1000)
  assert.equal(h.writes[0].lastAccessDate, (now - 100_000) / 1000)
  assert.equal(h.writes[0].expirationDate, Math.floor((now + 86_400_000) / 1000))
  assert.equal(h.writes[0].httpOnly, true)
  assert.equal(h.writes[0].secure, true)
  assert.equal(h.writes[0].sameSite, 'no_restriction')
  assert.equal(JSON.stringify(h.writes[0].partitionKey), JSON.stringify({ topLevelSite: 'https://top.test', hasCrossSiteAncestor: true }))
  assert.equal(h.flushes, 1)
  h.assertClean()
})

test('missing, zero, invalid, and future timestamps always produce valid non-null cookie times', async () => {
  for (const value of [undefined, 0, -1, NaN, Infinity, now + 86_400_000]) {
    const h = harness([fixture({ createdAt: value, lastAccessedAt: value })])
    await h.run()
    assert.equal(h.writes[0].creationDate, now / 1000)
    assert.equal(h.writes[0].lastAccessDate, now / 1000)
    h.assertClean()
  }
})

test('Safari preserves source times and Firefox without timestamps gets valid fallbacks', async () => {
  for (const browser of ['safari', 'firefox'] as const) {
    const h = harness([fixture({ createdAt: now - 200_000, lastAccessedAt: now - 100_000 })])
    await h.run(browser)
    assert.equal(h.writes[0].lastAccessDate, (browser === 'safari' ? now - 100_000 : now) / 1000)
    h.assertClean()
  }
})

test('an ordinary rejected cookie is skipped and later cookies still import', async () => {
  let calls = 0
  const h = harness([fixture(), fixture({ name: 'second' })], {
    set: async () => { if (++calls === 1) throw new Error('rejected cookie') },
  })
  const result = await h.run()
  assert.equal(result.importedCount, 1)
  assert.equal(result.skippedCount, 1)
  assert.equal(h.flushes, 1)
  h.assertClean()
})

test('a network-service crash stops writes promptly and propagates to the import failure UI', async () => {
  let rejectWrite!: (error: Error) => void
  const h = harness([fixture(), fixture({ name: 'second' })], {
    set: () => new Promise((_, reject) => { rejectWrite = reject }),
  })
  const run = h.run()
  await new Promise(setImmediate)
  h.app.emit('child-process-gone', {}, { type: 'Utility', serviceName: 'unrelated.service' })
  assert.equal(h.timers.size, 1)
  h.app.emit('child-process-gone', {}, { type: 'Utility', serviceName: 'network.mojom.NetworkService' })
  await assert.rejects(run, /network service exited/)
  assert.equal(h.writes.length, 1)
  assert.equal(h.flushes, 0)
  h.assertClean()
  rejectWrite(new Error('late rejection'))
  await new Promise(setImmediate)
})

for (const stage of ['set', 'flush'] as const) {
  test(`a lost ${stage} callback times out once and cleans up the crash listener`, async () => {
    const h = harness([fixture(), fixture({ name: 'second' })], {
      [stage]: () => new Promise<void>(() => {}),
    })
    const run = h.run()
    await new Promise(setImmediate)
    h.expire()
    await assert.rejects(run, /cookie store did not respond/)
    assert.equal(h.writes.length, stage === 'set' ? 1 : 2)
    h.assertClean()
  })
}
