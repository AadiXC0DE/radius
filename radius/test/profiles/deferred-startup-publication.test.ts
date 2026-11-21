import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import * as startup from '../../src/shared/profiles/imported-tabs-startup'
import * as conversion from '../../src/shared/profiles/imported-tabs-session'
import * as palette from '../../src/shared/profiles/palette'
import * as sources from '../../src/shared/profiles/import-sources'
import { browserImportWindowRestore } from '../../src/main/features/profiles/import/browser-import-window-restore'
import type { BrowserSecretImportResult } from '../../src/main/features/profiles/import/browser-secret-import'
import type { BrowserShellProfileRecord, BrowserShellImportedTabsSnapshot, ImportBrowserProfileInput } from '../../src/shared/profiles/contracts'
import type { BrowserShellProfileTabSessionSnapshot } from '../../src/shared/tabs/tab-session'

const require = createRequire(import.meta.url)
const ts: typeof import('typescript') = require('typescript')
const root = resolve(import.meta.dirname, '../..')

/** Execute the actual production modules with injected IO, not source-pattern
 * assertions. All Profile/session/archive data stays in memory. */
function load<T>(path: string, dependencies: Record<string, unknown>): T {
  const source = readFileSync(resolve(root, path), 'utf8')
  const output = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText
  const module = { exports: {} }
  runInNewContext(output, {
    module, exports: module.exports, console, Buffer, setTimeout, clearTimeout,
    require(id: string) {
      if (Object.hasOwn(dependencies, id)) return dependencies[id]
      if (id.startsWith('node:')) return require(id)
      throw new Error(`Uninjected dependency: ${id}`)
    },
  }, { filename: path })
  return module.exports as T
}

const original: BrowserShellImportedTabsSnapshot = {
  version: 1,
  sourceIsAuthoritative: true, warnings: ['Synthetic source metadata'],
  tabs: [{ url: 'https://synthetic.invalid/pinned', pinned: true, sourceId: 'source-tab', sourceSection: 'favorites' }],
  groups: [], activeTabIndex: 0,
}
function input(cookies = true): ImportBrowserProfileInput {
  return { name: 'Synthetic', sourceBrowser: 'chrome', sourceProfileName: 'Original account',
    sourceWorkspaceName: 'Original Space', sourceProfilePath: '/synthetic/profile',
    pendingImportedTabsSnapshot: structuredClone(original),
    importOptions: { cookies, passwords: false, creditCards: false, tabs: true, tabGroups: true, extensions: false },
  }
}
function complete(count = 0): BrowserSecretImportResult {
  return { imported: count ? ['cookies'] : [], counts: { cookies: count }, skipped: { cookies: 0 }, warnings: [], warningDetails: [] }
}

function fixture() {
  const events: string[] = []
  const records = new Map<string, BrowserShellProfileRecord>()
  const archives = new Map<string, BrowserShellImportedTabsSnapshot>()
  const sessions = new Map<string, BrowserShellProfileTabSessionSnapshot>()
  let archiveWorks = true, seedWorks = true, pendingProfileWorks = true
  let createOptions: Record<string, unknown> | undefined
  let cookies: () => Promise<BrowserSecretImportResult> = async () => complete()
  let passwords: () => Promise<BrowserSecretImportResult> = async () => ({ imported: [], counts: {}, skipped: {}, warnings: [] })
  const registry = {
    getProfile: (id: string) => records.get(id),
    upsertProfile(profile: BrowserShellProfileRecord) {
      if (profile.pendingImportedTabsSnapshot) events.push('pending')
      if (profile.pendingImportedTabsSnapshot && !pendingProfileWorks) throw new Error('Synthetic Profile persistence failure')
      records.set(profile.id, structuredClone(profile))
      return structuredClone(profile)
    },
  }
  const browserSession = {
    getBrowserProfile: () => ({ name: 'Synthetic', import: {
      success: true, imported: [], warnings: [], stores: createOptions?.importOptions,
    } }),
    importStartupTabs: async () => { events.push('preload'); return { success: true } },
  }
  const electron = { session: {
    createBrowserProfile(options: Record<string, unknown>) { events.push('create'); createOptions = options; return browserSession },
    fromPartition: () => browserSession,
  } }
  const deps = {
    '@main/lib/observability/operation': { observeOperation: async (_name: string, run: () => Promise<unknown>) => run() },
    '@shared/profiles/import-sources': sources,
    '@shared/profiles/imported-tabs-startup': startup,
    '@shared/profiles/imported-tabs-session': conversion,
    '@shared/profiles/palette': palette,
    '@shared/navigation/intent': { DEFAULT_SEARCH_PROVIDER: 'google' },
    '@main/features/profiles/registry/profile-registry': { getProfileRegistry: () => registry },
    '@main/features/profiles/registry/partition': { buildProfilePartition: (id: string) => `persist:${id}` },
    '@main/features/downloads/session': { registerDownloadsForSession() {} },
    '@main/features/files/file-preview-protocol': { registerFilePreviewProtocolForProfile() {} },
    '@main/features/profiles/session/display-media': { registerDisplayMediaForSession() {} },
    '@main/features/profiles/session/webauthn-accounts': { registerWebAuthnAccountSelectionForSession() {} },
    '@main/features/radius-core-surfaces/loader': { loadRadiusCoreExtensionForProfile() {} },
    '@main/features/radius-webui-resource-bundles/loader': { registerRadiusWebUiResourceBundlesForProfile() {} },
    '@main/features/tabs/tab-session-store': {
      readTabSessionProfile: (id: string) => sessions.get(id) ?? null,
      writeTabSessionProfileSnapshot(id: string, snapshot: BrowserShellProfileTabSessionSnapshot) {
        events.push('seed')
        if (!seedWorks) return false
        sessions.set(id, structuredClone(snapshot)); return true
      },
    },
    './imported-tabs-archive-store': { writeImportedTabsArchive(id: string, snapshot?: BrowserShellImportedTabsSnapshot) {
      if (!snapshot) return false
      events.push('archive')
      if (!archiveWorks) return false
      archives.set(id, structuredClone(snapshot)); return true
    } },
    './sanitize-imported-chromium-preferences': { sanitizeImportedChromiumPreferences() {} },
    electron,
  }
  const creation = load<typeof import('../../src/main/features/profiles/import/create-or-import-profile')>(
    'src/main/features/profiles/import/create-or-import-profile.ts', deps)
  const orchestrator = load<typeof import('../../src/main/features/profiles/import/browser-import-orchestrator')>(
    'src/main/features/profiles/import/browser-import-orchestrator.ts', {
      ...deps,
      '@main/features/profiles/registry/space-store': {},
      './chromium-bookmark-import': { importChromiumBookmarksToProfile: async () => ({ count: 0, warnings: [] }) },
      './firefox-profile-import': { importFirefoxProfileToProfile: async () => ({ imported: [], counts: {}, warnings: [] }) },
      './browser-import-source-read': { classifyBrowserImportFidelityWarnings: () => ({ warnings: [], expected: [] }) },
      './browser-import-plan': {}, './browser-import-spaces': {}, './browser-import-receipts': {},
      './browser-import-receipts-runtime': {},
      '@shared/profiles/imported-tabs-startup': startup,
      'node:fs': { existsSync: () => true },
      '@main/features/settings/import-data/context': { ImportContext: class {} },
      './browser-import-discovery': { getChromiumCookiePathForProfile: () => '/synthetic/cookies' },
      './create-or-import-profile': creation,
      './browser-secret-import': {
        async importBrowserSecretsToProfile(options: { stores: { cookies?: boolean; passwords?: boolean } }) {
          if (options.stores.cookies) {
            assert.equal(options.stores.passwords, undefined, 'cookie evidence must be isolated from other secret categories')
            events.push('cookies-start'); const result = await cookies(); events.push('cookies-complete'); return result
          }
          events.push('passwords'); return passwords()
        },
        async importCookiesToProfile() {
          events.push('cookies-start'); const result = await cookies(); events.push('cookies-complete')
          return { importedCount: result.counts.cookies, skippedCount: result.skipped.cookies ?? 0, warnings: result.warnings, warningDetails: result.warningDetails }
        },
      },
      './browser-extension-import': { importBrowserExtensionsToProfile: async () => ({ importedCount: 0, skippedCount: 0, warnings: [] }) },
      './safari-archive-import': { importSafariArchiveToProfile: async () => ({ imported: [], counts: {}, warnings: [] }) },
      '@main/lib/observability/browser-import-sentry-adapter': { captureBrowserImportStage() {}, captureBrowserImportFailure() {} },
    })
  return { events, records, archives, sessions, creation, orchestrator,
    createOptions: () => createOptions,
    cookies: (run: typeof cookies) => { cookies = run },
    passwords: (run: typeof passwords) => { passwords = run },
    failArchive: () => { archiveWorks = false }, failSeed: () => { seedWorks = false },
    failPendingProfile: () => { pendingProfileWorks = false },
  }
}

test('cookie-selected import archives the original but publishes nothing while cookies are pending', async () => {
  const f = fixture()
  let finish!: (result: BrowserSecretImportResult) => void
  f.cookies(() => new Promise(resolve => { finish = resolve }))
  const work = f.orchestrator.runSingleBrowserImport(input())
  await new Promise(setImmediate)
  assert.ok(f.events.includes('cookies-start'))
  assert.ok(!f.events.some(event => ['pending', 'seed', 'preload'].includes(event)))
  assert.equal((f.createOptions()?.metadata as Record<string, unknown>).pendingImportedTabsSnapshot, undefined)
  assert.deepEqual([...f.archives.values()], [original])
  assert.equal([...f.records.values()][0].pendingImportedTabsSnapshot, undefined)
  finish(complete(2))
  const result = await work
  assert.ok(result.profile?.pendingImportedTabsSnapshot)
  assert.ok(f.events.indexOf('cookies-complete') < f.events.indexOf('seed'))
  assert.ok(f.events.indexOf('cookies-complete') < f.events.indexOf('preload'))
  assert.ok(f.events.indexOf('cookies-complete') < f.events.indexOf('pending'))
  assert.equal(result.summary.counts?.tabs, 1)
  assert.equal(result.summary.counts?.cookies, 2)
  assert.equal(result.summary.stores?.cookies, true)
  assert.equal(result.summary.sourceProfileName, 'Original account')
  assert.equal(result.summary.sourceWorkspaceName, 'Original Space')
})

for (const cookies of [false, true]) test(`group-only imports archive and seed folders with cookies ${cookies ? 'selected' : 'deselected'}`, async () => {
  const f = fixture(), request = input(cookies)
  request.pendingImportedTabsSnapshot = { version: 1, tabs: [], activeTabIndex: null, groups: [
    { id: 'empty', name: 'Empty folder', collapsed: true, createdAt: 1, tabIndexes: [] },
  ] }
  const result = await f.orchestrator.runSingleBrowserImport(request)
  assert.equal(result.summary.success, true)
  assert.equal(result.summary.counts?.tabGroups, 1)
  assert.ok(result.summary.imported.includes('tabGroups'))
  assert.deepEqual([...f.archives.values()], [request.pendingImportedTabsSnapshot])
  const native = f.sessions.get(result.profile!.id)!.windows[0]
  assert.equal(native.tabs.length, 0)
  assert.equal(native.groups[0].id, 'empty')
  assert.equal(native.groups[0].preserveWhenEmpty, true)
  assert.equal(result.profile?.pendingImportedTabsSnapshot?.groups.length, 1)
  if (cookies) assert.ok(f.events.indexOf('cookies-complete') < f.events.indexOf('seed'))
  assert.ok(!f.events.includes('preload'), 'no phantom page should be loaded for empty folders')
})

test('group-only archive failure aborts a cookie-gated import before Profile creation', async () => {
  const f = fixture(), request = input()
  request.pendingImportedTabsSnapshot = { version: 1, tabs: [], activeTabIndex: null, groups: [
    { id: 'empty', name: 'Empty folder', collapsed: true, createdAt: 1, tabIndexes: [] },
  ] }
  f.failArchive()
  const result = await f.orchestrator.runSingleBrowserImport(request)
  assert.equal(result.summary.success, false)
  assert.equal(f.records.size, 0)
  assert.ok(!f.events.includes('create') && !f.events.includes('cookies-start'))
})

const unverifiedCookies: Array<[string, BrowserSecretImportResult]> = [
  ['missing verification count', { ...complete(), counts: {} }],
  ['rejected cookies', { ...complete(1), skipped: { cookies: 1 } }],
  ['warning', { ...complete(), warnings: ['Synthetic failure'] }],
  ['warning detail', { ...complete(), warningDetails: [{ surface: 'cookies' as const, reason: 'Synthetic failure' }] }],
]
for (const [name, cookieResult] of unverifiedCookies) {
  test(`${name} retains tabs after the cookie attempt and reports partial sign-in facts`, async () => {
    const f = fixture()
    f.cookies(async () => cookieResult)
    const result = await f.orchestrator.runSingleBrowserImport(input())
    assert.ok(result.profile)
    assert.equal(result.summary.success, true, 'profile exists, but warnings make the outcome partial')
    assert.ok(result.summary.warnings.some(w => w.includes('sign in again')))
    assert.equal(result.summary.status, 'partial')
    assert.equal(result.tabsReady, true)
    assert.equal(result.summary.imported.includes('tabs'), true)
    assert.equal(result.summary.counts?.tabs, 1)
    assert.ok(f.events.indexOf('cookies-complete') < f.events.indexOf('seed'))
    assert.equal(f.sessions.get(result.profile.id)?.windows[0].tabs.length, 1)
    assert.deepEqual([...f.archives.values()], [original])
  })
}

test('cookie exception is partial and other optional secrets cannot certify cookie success', async () => {
  const f = fixture()
  f.cookies(async () => { throw new Error('Synthetic key denial') })
  const selected = input(); selected.importOptions!.passwords = true
  const result = await f.orchestrator.runSingleBrowserImport(selected)
  assert.ok(result.profile)
  assert.ok(f.events.includes('passwords'))
  assert.equal(result.summary.stores?.passwords, true)
  assert.ok(f.events.includes('seed'))
  assert.equal(result.tabsReady, true)
  assert.deepEqual([...f.archives.values()], [original])
})

test('verified empty cookie source permits publication despite unrelated password warnings', async () => {
  const f = fixture()
  f.passwords(async () => ({ imported: [], counts: { passwords: 0 }, skipped: {}, warnings: ['Synthetic password denial'] }))
  const selected = input(); selected.importOptions!.passwords = true
  const result = await f.orchestrator.runSingleBrowserImport(selected)
  assert.ok(result.profile?.pendingImportedTabsSnapshot)
  assert.equal(result.summary.counts?.tabs, 1)
  assert.equal(result.summary.stores?.cookies, true)
  assert.equal(result.summary.stores?.passwords, true)
})

for (const browser of ['safari', 'firefox'] as const) {
  test(`${browser} cookie warnings preserve tabs and the original recovery archive`, async () => {
    const f = fixture()
    f.cookies(async () => ({ ...complete(), warningDetails: [{ surface: 'cookies', reason: 'Synthetic uncertainty' }] }))
    const selected = input(); selected.sourceBrowser = browser
    const result = await f.orchestrator.runSingleBrowserImport(selected)
    assert.ok(result.profile)
    assert.ok(f.events.includes('seed'))
    assert.deepEqual([...f.archives.values()], [original])
    assert.equal(result.summary.counts?.tabs, 1)
    assert.equal(result.tabsReady, true)
  })
}

test('optional-secret exceptions do not lose the cookie-gated Profile or falsify its source selection', async () => {
  const f = fixture()
  f.passwords(async () => { throw new Error('Synthetic password error') })
  const selected = input(); selected.importOptions!.passwords = true
  const result = await f.orchestrator.runSingleBrowserImport(selected)
  assert.ok(result.profile?.pendingImportedTabsSnapshot)
  assert.ok(result.summary.warnings.some(w => w.includes('passwords or cards')))
  assert.equal(result.summary.stores?.passwords, true)
  assert.equal(result.summary.stores?.cookies, true)
})

test('native seed failure does not publish pending tabs or preload; original remains recoverable', async () => {
  const f = fixture(); f.failSeed()
  const result = await f.orchestrator.runSingleBrowserImport(input())
  assert.ok(result.profile)
  assert.equal(result.profile.pendingImportedTabsSnapshot, undefined)
  assert.ok(!f.events.includes('pending') && !f.events.includes('preload'))
  assert.equal(result.summary.counts?.tabs, undefined)
  assert.equal(result.tabsReady, false, 'native write failure must not be mistaken for partial cookie success')
  assert.ok(result.summary.warnings.some(w => w.includes('recovery archive')))
  assert.deepEqual([...f.archives.values()], [original])
})

test('native seed success followed by Profile persistence failure reports uncertainty, not no saved tabs', async () => {
  const f = fixture(); f.failPendingProfile()
  const result = await f.orchestrator.runSingleBrowserImport(input())
  assert.ok(result.profile)
  assert.equal(f.sessions.get(result.profile.id)?.windows[0].tabs.length, 1, 'native publication already happened')
  assert.equal(result.profile.pendingImportedTabsSnapshot, undefined)
  assert.ok(!f.events.includes('preload'))
  assert.equal(result.summary.counts?.tabs, undefined, 'unknown completion is not a zero or full-success count')
  assert.ok(result.summary.warnings.some(w => w.includes('may already be saved') && w.includes('counts are unavailable')))
  assert.ok(!result.summary.warnings.some(w => w.includes('were not opened') || w.includes('could not be published')))
  assert.deepEqual([...f.archives.values()], [original])
})

test('failed cookies preserve a durable native tab session and do not require rereading recovery data on restart', async () => {
  const f = fixture()
  f.cookies(async () => { throw new Error('Synthetic cookie failure') })
  const result = await f.orchestrator.runSingleBrowserImport(input())
  assert.ok(result.profile)
  const persisted = structuredClone(f.records.get(result.profile.id)!)
  assert.ok(persisted.pendingImportedTabsSnapshot)
  assert.equal((f.createOptions()?.metadata as Record<string, unknown>).pendingImportedTabsSnapshot, undefined)
  assert.equal(f.sessions.size, 1)
  assert.deepEqual(f.archives.get(persisted.id), original)
  assert.ok(browserImportWindowRestore(persisted, f.sessions.get(persisted.id)!.windows))
  const refreshed = f.creation.enableChromeInternalPagesForProfile(persisted.id)!
  assert.ok(refreshed.pendingImportedTabsSnapshot)
  assert.ok(browserImportWindowRestore(refreshed, f.sessions.get(persisted.id)!.windows))
  assert.equal(f.events.filter(event => event === 'seed').length, 1)
})

test('archive failure aborts before Profile creation or secret access', async () => {
  const f = fixture(); f.failArchive()
  const result = await f.orchestrator.runSingleBrowserImport(input())
  assert.equal(result.profile, null)
  assert.deepEqual(f.events, ['archive'])
  assert.deepEqual(input().pendingImportedTabsSnapshot, original)
})

test('deferred publication never replaces a session created while cookies were importing', async () => {
  const f = fixture()
  f.cookies(async () => {
    const profile = [...f.records.values()][0]
    f.sessions.set(profile.id, { version: 3, windows: [{ id: 'user-window', updatedAt: 1,
      tabs: [{ id: 'user-tab', url: 'https://user.invalid/' }], groups: [], activeTabId: 'user-tab' }], lastActiveWindowId: 'user-window' })
    return complete()
  })
  const result = await f.orchestrator.runSingleBrowserImport(input())
  assert.ok(result.profile)
  assert.ok(!f.events.includes('seed'))
  assert.equal(f.sessions.get(result.profile.id)?.windows[0].id, 'user-window')
  assert.deepEqual([...f.archives.values()], [original])
})

test('imports with no selected cookies retain immediate startup behavior; blank profiles stay blank', async () => {
  const f = fixture()
  const result = await f.orchestrator.runSingleBrowserImport(input(false))
  assert.ok(result.profile?.pendingImportedTabsSnapshot)
  assert.ok(f.events.includes('seed') && f.events.includes('preload'))
  assert.ok(!f.events.includes('cookies-start'))
  const blank = fixture()
  blank.creation.createProfile({ name: 'Blank' })
  assert.ok(!blank.events.some(event => ['seed', 'preload', 'pending'].includes(event)))
})

test('cookie readiness cannot republish explicitly deselected tabs from discovery', async () => {
  const f = fixture(), request = input()
  request.importOptions = { ...request.importOptions, tabs: false, tabGroups: false }
  const result = await f.orchestrator.runSingleBrowserImport(request)
  assert.ok(result.profile)
  assert.ok(f.events.includes('cookies-complete'))
  assert.ok(!f.events.includes('seed') && !f.events.includes('preload'))
  assert.equal(result.profile.pendingImportedTabsSnapshot, undefined)
  assert.ok(!result.summary.imported.includes('tabs'))
})
