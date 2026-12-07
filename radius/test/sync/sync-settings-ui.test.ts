import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { BrowserSyncStatus } from '../../src/main/features/sync/sync-service'
import type * as Settings from '../../src/main/features/sync/sync-settings'

const { build } = createRequire(import.meta.url)('esbuild')
const fixture = {
  status: { signedIn: false, enabled: false, busy: false } as BrowserSyncStatus,
  bookmarks: false,
  confirm: async () => ({ response: 0 }),
}
const globals = globalThis as typeof globalThis & { __syncUIFixture?: typeof fixture }

test('Sync settings reflects real setup, device, capability and recovery states without exposing keys', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'radius-sync-ui-'))
  globals.__syncUIFixture = fixture
  const file = join(directory, 'settings.mjs')
  try {
    await build({ entryPoints: [resolve('src/main/features/sync/sync-settings.ts')], outfile: file, bundle: true, platform: 'node', format: 'esm', logLevel: 'silent',
      plugins: [{ name: 'sync-ui-runtime', setup(builder: {
        onResolve(options: { filter: RegExp }, callback: (args: { path: string }) => { path: string; namespace: string } | undefined): void
        onLoad(options: { filter: RegExp; namespace: string }, callback: (args: { path: string }) => { contents: string; loader: string }): void
      }) {
        const modules: Record<string, string> = {
          electron: `export const dialog = { showMessageBox: () => globalThis.__syncUIFixture.confirm() }; export const session = { get defaultSession() { return globalThis.__syncUIFixture.bookmarks ? { syncBookmarks() {} } : {}; } };`,
          '@main/features/profiles/registry/profile-registry': `export function getProfileRegistry() { return { listProfiles: () => [{ id: 'work', name: 'Work' }, { id: 'private', name: 'Private', offTheRecord: true }] }; }`,
          './sync-service': `export const isBrowserSyncConfigured = () => true; export const browserSync = { status: () => globalThis.__syncUIFixture.status };`,
        }
        builder.onResolve({ filter: /.*/ }, (args: { path: string }) => Object.hasOwn(modules, args.path) ? { path: args.path, namespace: 'fixture' } : undefined)
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, (args: { path: string }) => ({ contents: modules[args.path], loader: 'js' }))
      } }],
    })
    const settings: typeof Settings = await import(pathToFileURL(file).href)
    assert.equal(settings.syncSettingsState().configured, false)
    assert.deepEqual(settings.syncSettingsRows().at(-1)?.actionPayload, { type: 'connect-workos-auth' })
    fixture.status.signedIn = true
    assert.equal(settings.syncSettingsRows().find(row => row.id === 'sync-create')?.actionPayload?.type, 'browser-sync')
    const state: NonNullable<BrowserSyncStatus['state']> = {
      version: 1, enabled: true, account: 'workos:fixture', profiles: { work: 'remote-work' }, categories: { preferences: true, bookmarks: false, tabs: true },
      engine: { version: 1, account: 'workos:fixture', deviceId: 'local', cursor: 0, documents: {}, devices: [
        { id: 'remote', createdAt: 0, lastSeenAt: Date.now() }, { id: 'revoked', createdAt: 0, lastSeenAt: 0, revokedAt: 1 }, { id: 'local', createdAt: 0, lastSeenAt: Date.now() },
      ] },
    }
    fixture.status.state = state; fixture.status.enabled = true
    let rows = settings.syncSettingsRows()
    assert.equal(rows.find(row => row.id === 'sync-category-bookmarks')?.enabled, false)
    assert.equal(rows.find(row => row.id === 'sync-category-tabs')?.checkboxValue, true)
    assert.deepEqual(rows.filter(row => row.id.startsWith('sync-device-')).map(row => row.id), ['sync-device-local', 'sync-device-remote'])
    assert(!rows.some(row => row.id === 'sync-profile-private'))
    assert(!JSON.stringify(settings.syncSettingsState()).includes('workos:fixture'))
    fixture.bookmarks = true
    assert.equal(settings.syncSettingsRows().find(row => row.id === 'sync-category-bookmarks')?.enabled, true)
    fixture.status.enabled = false; state.enabled = false; state.revoked = true
    rows = settings.syncSettingsRows()
    assert.deepEqual(rows.find(row => row.id === 'sync-enabled')?.actionPayload, { type: 'browser-sync', operation: 'join' })
    let finish!: (value: { response: number }) => void
    let dialogs = 0
    fixture.confirm = () => { dialogs++; return new Promise(resolve => { finish = resolve }) }
    const pending = settings.handleSyncSettingsAction({ type: 'browser-sync', operation: 'create' })
    assert.equal(settings.syncSettingsState().busy, true)
    await settings.handleSyncSettingsAction({ type: 'browser-sync', operation: 'create' })
    assert.equal(dialogs, 1, 'Double clicks must not open two enrollment flows')
    finish({ response: 0 }); await pending
    assert.equal(settings.syncSettingsState().busy, false)
  } finally { delete globals.__syncUIFixture; await rm(directory, { recursive: true, force: true }) }
})
