import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { generateSyncSecret } from '../../src/main/features/sync/sync-crypto'
import type { BrowserSyncService } from '../../src/main/features/sync/sync-service'
import type { SyncAccount } from '../../../website/src/lib/browser-sync-store'

const require = createRequire(import.meta.url)
const { build } = createRequire(new URL('../../../website/package.json', import.meta.url))('esbuild')
const { transactSync } = require('../../../website/src/lib/browser-sync-store.ts') as typeof import('../../../website/src/lib/browser-sync-store')
type Fixture = { directory: string; user: string; keys: Map<string, unknown>; profile: { id: string; name: string; color: string; searchProvider: { id: string } } }
type FixtureBuilder = {
  onResolve(options: { filter: RegExp }, callback: (args: { path: string }) => { path: string; namespace: string } | undefined): void
  onLoad(options: { filter: RegExp; namespace: string }, callback: (args: { path: string }) => { contents: string; loader: string }): void
}
const globals = globalThis as typeof globalThis & { __radiusSyncFixture?: Fixture }

test('service stages failed recovery separately and resumes saved enrollment without auto-uploading profiles', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'radius-sync-service-'))
  const originalFetch = globalThis.fetch
  let service: BrowserSyncService | undefined
  let stored: SyncAccount | null = null
  globals.__radiusSyncFixture = { directory, user: 'user_a', keys: new Map(), profile: { id: 'work', name: 'Work', color: 'blue', searchProvider: { id: 'google' } } }
  const modules: Record<string, string> = {
    electron: `export const app = { isPackaged: false, getPath: () => globalThis.__radiusSyncFixture.directory }; export const session = {}; export const net = { fetch: (...args) => globalThis.fetch(...args) };`,
    '@main/lib/workos-auth': `export async function getWorkOSAuthSession() { return { authenticated: true, user: { id: globalThis.__radiusSyncFixture.user } }; } export async function getWorkOSAuthAccessToken() { return 'fixture-token'; }`,
    '@main/lib/storage/secure-json-store': `export class SecureJsonStore { constructor(options) { this.name = options.fileName; } async load() { return structuredClone(globalThis.__radiusSyncFixture.keys.get(this.name) ?? null); } async save(value) { globalThis.__radiusSyncFixture.keys.set(this.name, structuredClone(value)); } async clear() { globalThis.__radiusSyncFixture.keys.delete(this.name); } }`,
    '@main/features/profiles/registry/profile-registry': `export function getProfileRegistry() { return { getProfile: () => globalThis.__radiusSyncFixture.profile, listProfiles: () => [globalThis.__radiusSyncFixture.profile] }; }`,
    '@main/features/settings/radius-config': `export function getRadiusConfig() { return { update(changes) { for (const change of changes) { const key = change.path[2]; globalThis.__radiusSyncFixture.profile[key === 'search_provider' ? 'searchProvider' : key] = change.value; } } }; }`,
    '@main/features/profiles/import/create-or-import-profile': `export function createProfile() { throw new Error('Not used'); } export async function prepareProfileBuiltIns() {}`,
    '@main/features/tabs/tab-session-store': `export function readTabSessionWindows() { return []; }`,
  }
  try {
    const outfile = join(directory, 'service.mjs')
    await build({ entryPoints: [resolve(import.meta.dirname, '../../src/main/features/sync/sync-service.ts')], bundle: true, platform: 'node', format: 'esm', outfile,
      tsconfig: resolve(import.meta.dirname, '../../tsconfig.node.json'), logLevel: 'silent', define: { 'import.meta.env': JSON.stringify({ MAIN_VITE_INSPECTOR_API_BASE_URL: 'http://127.0.0.1:1234' }) },
      plugins: [{ name: 'service-boundaries', setup(builder: FixtureBuilder) {
        builder.onResolve({ filter: /.*/ }, (args: { path: string }) => Object.hasOwn(modules, args.path) ? { path: args.path, namespace: 'fixture' } : undefined)
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, (args: { path: string }) => ({ contents: modules[args.path], loader: 'js' }))
      } }],
    })
    globalThis.fetch = async (_url, init) => {
      try {
        const result = transactSync(stored, JSON.parse(String(init?.body)), Date.now())
        stored = result.account
        return Response.json(result.response)
      } catch (error) { return Response.json({ error: (error as Error).message }, { status: 403 }) }
    }
    const { BrowserSyncService } = await import(pathToFileURL(outfile).href)
    service = new BrowserSyncService()
    const current = service as BrowserSyncService
    current.start()
    const recovery = await current.recovery('create')
    await current.enroll('create', recovery)
    await current.syncNow()
    assert.deepEqual(current.status().state?.profiles, {})
    assert.equal(Object.keys(stored!.documents).filter(id => id.startsWith('profile:')).length, 0)
    await current.publishProfile('work')
    await current.syncNow()
    const suffix = createHash('sha256').update(recovery.account).digest('hex')
    const before = await readFile(join(directory, `browser-sync-${suffix}.json`), 'utf8')
    const keyBefore = structuredClone(globals.__radiusSyncFixture.keys.get(`browser-sync-key-${suffix}.json`))
    await assert.rejects(current.enroll('join', { ...recovery, key: generateSyncSecret() }), /recovery file does not match/)
    assert.equal(await readFile(join(directory, `browser-sync-${suffix}.json`), 'utf8'), before)
    assert.deepEqual(globals.__radiusSyncFixture.keys.get(`browser-sync-key-${suffix}.json`), keyBefore)
    current.stop()
    service = new BrowserSyncService()
    const restarted = service as BrowserSyncService
    restarted.start()
    await restarted.recovery('join', recovery) // Wait for serialized startup load.
    assert.equal(restarted.status().enabled, true)
    assert.equal(restarted.status().state?.engine.deviceId, current.status().state?.engine.deviceId)
    globals.__radiusSyncFixture.user = 'user_b'
    restarted.accountChanged()
    await restarted.recovery('create')
    assert.equal(restarted.status().state, undefined)
    assert.equal(restarted.status().enabled, false)
  } finally {
    service?.stop(); globalThis.fetch = originalFetch; delete globals.__radiusSyncFixture
    await rm(directory, { recursive: true, force: true })
  }
})
