import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

import * as outcomeHelpers from '../../src/main/features/nux/nux-import-outcome'
import * as importSkip from '../../src/main/features/profiles/import/browser-import-skip'
import * as importSources from '../../src/shared/profiles/import-sources'
import * as spaceLooks from '../../src/shared/profiles/space-look'
import { nuxAppearancePreview } from '../../src/main/features/nux/nux-appearance-preview'
import type { runBrowserImportWizard, runBrowserImportWizardWithOutcome } from '../../src/main/features/profiles/import/browser-import-dialog'
import type { BrowserImportRunResult, BrowserShellProfileRecord, DiscoveredBrowserImportProfile } from '../../src/shared/profiles/contracts'

const ts: typeof import('typescript') = createRequire(import.meta.url)('typescript')
const source = readFileSync(new URL('../../src/main/features/profiles/import/browser-import-dialog.ts', import.meta.url), 'utf8')
const code = ts.transpileModule(source + '\nexports.buildCards = buildBrowserCards', { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
const imported: BrowserShellProfileRecord = { id: 'destination', name: 'Synthetic', avatar: '', partition: 'persist:fixture', createdAtMs: 1 }
const successful: BrowserImportRunResult = {
  profiles: [{ sourceBrowser: 'chrome', sourceProfilePath: '/synthetic/Default', profile: imported, spaceId: 'destination', summary: { success: true, imported: ['tabs'], warnings: [], counts: { tabs: 4 } } }], warnings: [],
}

function harness(options: { keyDenied?: boolean; cancelAfterDenial?: boolean; keyWait?: Promise<void>; lockedTabs?: boolean; confirmed?: boolean; selected?: boolean; reviewConfirmed?: boolean; reviewSelected?: string[]; preparedIds?: string[]; empty?: boolean; result?: BrowserImportRunResult; error?: boolean; diaWarning?: boolean; chromeAccessGranted?: boolean; passwordSupport?: boolean; duplicate?: boolean; overwrite?: boolean; invalidateAt?: 'selection' | 'review' | 'refresh' | 'overwrite' | 'paint' | 'import' | 'keychain' } = {}) {
  const events: string[] = []
  const flowEvents: string[] = []
  const telemetry: string[] = []
  const wizardEvents: Array<Record<string, unknown>> = []
  const messages: Array<{ message: string; detail: string }> = []
  const importInputs: unknown[] = []
  const published: string[] = []
  const workspaces: ReturnType<typeof nuxAppearancePreview>[] = []
  const sourceLook = { ...spaceLooks.defaultSpaceLook(), grain: .6, transparency: .3 }
  const preparedSpaces = new Map((options.preparedIds ?? ['destination']).map(id => [id, {
    id, profileId: id, name: id, color: 'blue', createdAtMs: 1, look: spaceLooks.defaultSpaceLook(),
  }]))
  const dialogData: Array<{ resumeChromeImport?: boolean; reviewPreparedImport?: boolean; browserCards: unknown[] }> = []
  let current = true
  const invalidateAt = (stage: typeof options.invalidateAt) => { if (stage === options.invalidateAt) current = false }
  const discovered = { profiles: options.empty ? [] : [{ id: 'source', browser: 'chrome', browserName: 'Chrome', profileName: 'Synthetic', profilePath: '/synthetic/Default', supportedSurfaces: options.passwordSupport ? ['tabs','passwords'] : ['tabs'], availability: [], warnings: options.lockedTabs ? ['chromium-session-locked'] : [] }], warnings: [] }
  const dependencies: Record<string, unknown> = {
    './browser-import-skip': importSkip,
    './browser-import-recovery': { chooseBrowserImportRecovery: async () => ({}) },
    './chromium-session-unlock': {},
    './lib/dia-tab-favicons': { attachDiaTabFavicons: async (profiles: unknown) => profiles },
    './browser-import-source-read': { prepareBrowserImportSource: (input: unknown) => input, browserImportFidelityWarnings: () => [] },
    'node:fs': { readFileSync: () => { throw new Error('No fixture file') } }, 'node:path': path,
    electron: { app: { isPackaged: false, getAppPath: () => '/synthetic/app' }, dialog: { showMessageBox: async (message: typeof messages[number]) => { messages.push(message); events.push('message'); return { response: options.cancelAfterDenial ? 1 : 0 } } } },
    '@main/features/settings/native-settings-bridge': { createMacNativeSettingsBridge: () => ({
      isAvailable: () => true, restoreChromeImportAccess: () => false,
      showBrowserImportDialog: (data: typeof dialogData[number]) => {
        dialogData.push(data)
        if (data.reviewPreparedImport) {
          flowEvents.push('review')
          assert.equal(importInputs.length, 1, 'all slow import work must finish before review')
          assert.equal(published.length, 0, 'prepared profiles stay out of the live catalog before review')
          invalidateAt('review')
          return { confirmed: options.reviewConfirmed ?? true, importPasswords: true, selectedBrowsers: ['chrome'], selectedProfileIds: options.reviewSelected ?? options.preparedIds ?? ['source'] }
        }
        invalidateAt('selection')
        return { confirmed: options.confirmed ?? true, chromeAccessGranted: options.chromeAccessGranted && dialogData.length === 1, importPasswords: false, selectedBrowsers: ['chrome'], selectedProfileIds: options.selected === false ? [] : ['source'] }
      },
      showBrowserImportProgress: (data: { stage?: string }) => { flowEvents.push(data.stage === 'keychain' ? 'keychain-page' : 'progress'); return true }, closeBrowserImportDialog: () => { assert.equal(current, true, 'stale run closed current UI'); return true },
      showBrowserImportOverwriteConfirmation: () => { invalidateAt('overwrite'); events.push(options.overwrite ? 'overwrite' : 'add-new'); return options.overwrite === true },
    }) },
    './browser-import-discovery': { refreshDiaPinnedTabsForSelectedProfiles: async (profiles: unknown[]) => { flowEvents.push('refresh-tabs'); invalidateAt('refresh'); return { profiles, warnings: options.diaWarning ? ['fixture warning'] : [] } } },
    './browser-import-discovery-background.ts': { discoverBrowserImportsWithGrantedAccess: async () => discovered },
    './browser-import-orchestrator': { runBrowserImport: async (input: unknown) => {
      importInputs.push(input);events.push('import'); invalidateAt('import'); if (options.error) throw new Error('fixture failure')
      return options.result ?? (options.preparedIds ? { ...successful, profiles: options.preparedIds.map(id => ({ ...successful.profiles[0], spaceId: id, profile: { ...imported, id } })) } : successful)
    } },
    './prepared-browser-import': { createPreparedBrowserImport: () => ({ registry: {},
      spaces: { get: (id: string) => preparedSpaces.get(id), update: (id: string, patch: object) => {
        assert.ok(!flowEvents.includes('review'), 'themes must be resolved before review')
        Object.assign(preparedSpaces.get(id) ?? {}, patch)
      } },
      preparePreview: async () => {
        flowEvents.push('prepare-preview')
        return nuxAppearancePreview([...preparedSpaces.values()], undefined, space => [{
          id: space.id, updatedAt: 1, groups: [], tabs: [{ id: 'tab', title: `${space.id} tab`,
            url: `https://${space.id}.invalid`, favicons: ['data:image/png;base64,YWJj'] }],
        }])
      },
      publish: (ids: string[]) => published.push(...ids), dispose: async () => {} }) },
    './background-import-task': { readImportInBackground: async (task: { kind: string; profile: unknown }) => {
      if (task.kind === 'chromium-session') { flowEvents.push('unlock-tabs'); return { ...task.profile as object, warnings: [] } }
      flowEvents.push('read-favicons')
      return { maps: { byUrl: new Map(), byOrigin: new Map(), byHost: new Map() }, arc: new Map() }
    } },
    '@main/features/settings/import-data/context': { ImportContext: class {
      async key(source: string) {
        assert.equal(source, 'chrome'); flowEvents.push('keychain-request')
        await options.keyWait
        invalidateAt('keychain')
        if (options.keyDenied) throw new Error('Synthetic access denial')
        flowEvents.push('keychain-resolved'); return Buffer.alloc(16, 7)
      }
      async dispose() { events.push('dispose') }
    } },
    './dia-sqlcipher-tabs': {}, './lib/source-favicon-maps.ts': {
      loadFaviconMaps: () => {
        flowEvents.push('read-favicons')
        return { byUrl: new Map(), byOrigin: new Map(), byHost: new Map() }
      },
      faviconForUrl: () => 'data:image/png;base64,c291cmNlLWljb24=',
    },
    './dia-import-spaces': { expandDiaImportSpaces: (profiles: DiscoveredBrowserImportProfile[]) => options.preparedIds
      ? options.preparedIds.map(id => ({ ...profiles[0], id, workspaceId: id, workspaceName: id,
        pendingImportedTabsSnapshot: { tabs: [{ url: `https://${id}.invalid`, title: `${id} tab` }], groups: [] } }))
      : profiles },
    '@main/features/settings/import-data/appearance': { addImportAppearance: async (candidate: object) => ({ ...candidate, look: sourceLook }) },
    '@main/features/profiles/registry/space-store': { getSpaceRegistry: () => ({ list: () => [], get: () => null }) },
    '@shared/profiles/space-look': spaceLooks,
    '@main/features/profiles/registry/profile-registry': { getProfileRegistry: () => ({ listProfiles: () => options.duplicate ? [{ ...imported, id: 'existing' }] : [], removeProfile: (id: string) => events.push(`remove:${id}`) }) },
    '@main/features/profiles/window-manager/profile-window-manager': { getProfileWindowManager: () => ({ getWindowsForProfile: () => [{ close: () => events.push('close-existing') }] }) },
    '@main/lib/observability/browser-import-sentry-adapter': { captureBrowserImportFlowEvent: (stage: string, outcome: string, attributes?: object) => {
      telemetry.push(outcome)
      if (stage === 'wizard') wizardEvents.push({ outcome, ...attributes })
    } },
    '@main/features/nux/nux-import-outcome': outcomeHelpers,
    '@main/lib/observability/native-modal-interval': { duringNativeModal: <T,>(run: () => T) => run() },
    '@shared/profiles/import-sources': importSources,
  }
  const exports = {} as { runBrowserImportWizard: typeof runBrowserImportWizard; runBrowserImportWizardWithOutcome: typeof runBrowserImportWizardWithOutcome;
    buildCards: (profiles: DiscoveredBrowserImportProfile[], access: boolean, metadataOnly: boolean) => Array<{ profiles: Array<{ previewItems: unknown[]; folderNames: string[] }> }> }
  runInNewContext(code, {
    exports, process: {}, console, URL,
    require: (name: string) => { assert.ok(name in dependencies, `Unmocked dependency ${name}`); return dependencies[name] },
    setTimeout: (callback: () => void) => setImmediate(() => { invalidateAt('paint'); callback() }),
  })
  return { events, flowEvents, telemetry, wizardEvents, messages, importInputs, published, dialogData, workspaces, sourceLook,
    previewCards: (profiles: DiscoveredBrowserImportProfile[]) => exports.buildCards(profiles, false, true),
    typed: () => exports.runBrowserImportWizardWithOutcome({ presentationMode: 'nux', discovered, isCurrent: () => current,
      onPreparedWorkspace: workspace => workspaces.push(workspace) }),
    legacy: () => exports.runBrowserImportWizard({ presentationMode: 'standalone', discovered }),
  }
}

test('NUX explicit Import includes supported passwords even when an older native flag is false; standalone stays opt-in', async () => {
  const nux = harness({ passwordSupport: true })
  await nux.typed()
  const standalone = harness({ passwordSupport: true })
  await standalone.legacy()
  const passwords = (h: typeof nux) => (h.importInputs[0] as { profiles: Array<{ importOptions: { passwords: boolean } }> }).profiles[0].importOptions.passwords
  assert.equal(passwords(nux), true)
  assert.equal(passwords(standalone), false)
  const unsupported = harness()
  await unsupported.typed()
  assert.equal(passwords(unsupported), false, 'NUX never invents unsupported password import capability')
})

test('a staged Arc account with no destination Spaces never reaches review or appearance', async () => {
  const h = harness({ result: { profiles: [{ ...successful.profiles[0], spaceId: undefined, tabsReady: false }], warnings: [] } })
  const result = await h.typed()
  assert.equal(result.outcome.status, 'failed')
  assert.equal(result.profiles.length, 0)
  assert.equal(h.published.length, 0)
  assert.equal(h.workspaces.length, 0)
  assert.ok(!h.flowEvents.includes('review'))
})

test('reviewing good Spaces retains failures from other selected Spaces in the outcome', async () => {
  const ids = ['one', 'two']
  const h = harness({ preparedIds: ids, result: { profiles: [
    { ...successful.profiles[0], profile: { ...imported, id: 'one' }, spaceId: 'one' },
    { ...successful.profiles[0], profile: null, spaceId: undefined,
      summary: { success: false, imported: [], warnings: ['Native session failed'] } },
  ], warnings: ['Native session failed'] } })
  const result = await h.typed()
  assert.equal(result.outcome.status, 'partial')
  assert.equal('failedProfileCount' in result.outcome && result.outcome.failedProfileCount, 1)
  assert.equal(result.profiles.length, 1)
  assert.deepEqual(h.published, ['one'])
  assert.equal(h.workspaces[0].spaces.length, 1)
})

test('NUX finishes slow import before review and publishes only after review', async () => {
  const h = harness()
  await h.typed()
  assert.deepEqual(h.flowEvents, ['progress', 'refresh-tabs', 'read-favicons', 'prepare-preview', 'review'])
  assert.equal(h.importInputs.length, 1)
  assert.deepEqual(h.published, ['destination'])
})

test('review and customization receive identical prepared Looks and tab artwork', async () => {
  const h = harness({ preparedIds: ['personal', 'work'], reviewSelected: ['work'] })
  await h.typed()
  const cards = h.dialogData.find(data => data.reviewPreparedImport)?.browserCards as Array<{
    profiles: Array<{ id: string; look: unknown; previewItems: unknown[] }>
  }>
  assert.ok(cards)
  const review = cards.flatMap(card => card.profiles).find(profile => profile.id === 'work')
  assert.deepEqual(review?.look, h.sourceLook)
  assert.equal(h.workspaces.length, 1)
  assert.deepEqual(h.workspaces[0].spaces.map(space => space.id), ['work'])
  assert.deepEqual(h.workspaces[0].spaces[0].look, review?.look)
  assert.deepEqual(h.workspaces[0].spaces[0].previewItems, review?.previewItems)
  const cancelled = harness({ reviewConfirmed: false })
  await cancelled.typed()
  assert.equal(cancelled.workspaces.length, 0, 'cancelled imports cannot seed customization')
})

test('cancelled, empty or unknown review selections never publish a prepared destination', async () => {
  for (const options of [{ reviewConfirmed: false }, { reviewSelected: [] }, { reviewSelected: ['unknown'] }]) {
    const h = harness(options)
    await h.typed()
    assert.equal(h.importInputs.length, 1)
    assert.equal(h.published.length, 0)
    assert.equal(h.events.includes('remove:existing'), false)
    assert.deepEqual(h.flowEvents, ['progress', 'refresh-tabs', 'read-favicons', 'prepare-preview', 'review'])
  }
})

test('review shows all prepared spaces and tabs but commits only retained spaces', async () => {
  const h = harness({ preparedIds: ['engineering', 'gtm'], reviewSelected: ['gtm'] })
  await h.typed()
  const review = h.dialogData.find(data => data.reviewPreparedImport)
  const profiles = (review?.browserCards[0] as { profiles: Array<{ id: string; previewItems: Array<{ title: string; faviconDataUrl: string }> }> }).profiles
  assert.deepEqual(Array.from(profiles, profile => profile.id), ['engineering', 'gtm'])
  assert.equal(profiles[0].previewItems[0].title, 'engineering tab')
  assert.equal(profiles[1].previewItems[0].title, 'gtm tab')
  assert.equal(profiles[0].previewItems[0].faviconDataUrl, 'data:image/png;base64,YWJj')
  assert.equal(profiles[1].previewItems[0].faviconDataUrl, 'data:image/png;base64,YWJj')
  assert.equal(h.flowEvents.filter(event => event === 'read-favicons').length, 1, 'shared profile icon database is read once')
  const prepared = (h.importInputs[0] as { profiles: Array<{ sourceWorkspaceId: string }> }).profiles
  assert.deepEqual(Array.from(prepared, profile => profile.sourceWorkspaceId), ['engineering', 'gtm'])
  assert.deepEqual(h.published, ['gtm'])
})

test('NUX workspace previews use only discovered source tabs and folders, with empty metadata left empty', () => {
  const h = harness()
  for (const browser of ['chrome', 'arc', 'dia', 'brave', 'safari'] as const) {
    const profile: DiscoveredBrowserImportProfile = {
      id: 'source', browser, browserName: browser, profileName: 'Real source name', profilePath: '/must-not-read',
      supportedSurfaces: ['tabs'], availability: [], warnings: [],
      pendingImportedTabsSnapshot: {
        tabs: [{ url: 'https://source.invalid/task', title: 'Source task', pinned: true }],
        groups: [{ name: 'Source folder' }],
      } as DiscoveredBrowserImportProfile['pendingImportedTabsSnapshot'],
    }
    const card = h.previewCards([profile])[0]
    assert.equal(card.profiles[0].previewItems.length, 1)
    assert.deepEqual(JSON.parse(JSON.stringify(card.profiles[0].previewItems[0])), {
      url: 'https://source.invalid/task', title: 'Source task', domain: 'source.invalid', pinned: true,
    })
    assert.deepEqual([...card.profiles[0].folderNames], ['Source folder'])
    delete profile.pendingImportedTabsSnapshot
    assert.equal(h.previewCards([profile])[0].profiles[0].previewItems.length, 0)
  }
})

test('NUX Chrome folder grant rescans and reopens spaces instead of authorizing an import', async () => {
  const h = harness({ chromeAccessGranted: true, passwordSupport: true })
  await h.typed()
  assert.equal(h.dialogData.length, 3)
  assert.equal(h.dialogData[0].resumeChromeImport, false)
  assert.equal(h.dialogData[1].resumeChromeImport, true)
  assert.equal(h.dialogData[2].reviewPreparedImport, true)
  assert.equal(h.importInputs.length, 1)
})

test('Chrome Keychain explanation stays visible until authorization resolves, then transfer and review', async () => {
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  const h = harness({ passwordSupport: true, keyWait: wait, lockedTabs: true })
  const run = h.typed()
  while (!h.flowEvents.includes('keychain-request')) await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(h.flowEvents, ['keychain-page', 'keychain-request'])
  assert.equal(h.importInputs.length, 0)
  release()
  await run
  assert.deepEqual(h.flowEvents.slice(0, 5), ['keychain-page', 'keychain-request', 'keychain-resolved', 'unlock-tabs', 'progress'])
  assert.equal(h.flowEvents.filter(event => event === 'keychain-request').length, 1)
  assert.ok(h.flowEvents.indexOf('review') > h.flowEvents.indexOf('progress'))
})

test('Chrome Keychain denial can continue without secrets, or cancel before import', async () => {
  for (const cancelAfterDenial of [false, true]) {
    const h = harness({ passwordSupport: true, lockedTabs: true, keyDenied: true, cancelAfterDenial })
    const result = await h.typed()
    assert.equal(h.messages[0].message, 'Continue without Chrome’s encrypted data?')
    assert.equal(h.flowEvents.includes('unlock-tabs'), false)
    assert.equal(h.flowEvents.filter(event => event === 'keychain-request').length, 1)
    if (cancelAfterDenial) {
      assert.equal(result.outcome.status, 'cancelled')
      assert.equal(h.importInputs.length, 0)
      assert.equal(h.flowEvents.includes('progress'), false)
    } else {
      const input = h.importInputs[0] as { profiles: Array<{ importOptions: { cookies: boolean; passwords: boolean; creditCards: boolean }; sourceWarnings: string[] }> }
      assert.equal(input.profiles[0].importOptions.cookies, false)
      assert.equal(input.profiles[0].importOptions.passwords, false)
      assert.equal(input.profiles[0].importOptions.creditCards, false)
      assert.ok(input.profiles[0].sourceWarnings.some(warning => warning.includes('Keychain access was not granted')))
    }
    assert.ok(h.events.includes('dispose'))
  }
})

test('a superseded Chrome key request cannot advance, import, or close the current NUX', async () => {
  for (const keyDenied of [false, true]) {
    const h = harness({ passwordSupport: true, keyDenied, invalidateAt: 'keychain' })
    await assert.rejects(h.typed(), /no longer active/)
    assert.equal(h.flowEvents.includes('progress'), false)
    assert.equal(h.messages.length, 0)
    assert.equal(h.importInputs.length, 0)
  }
})

test('typed wizard retains counts while Settings still receives the same profile array', async () => {
  const h = harness()
  const result = await h.typed()
  assert.equal(result.outcome.status, 'completed')
  assert.equal(result.profiles[0], imported)
  if (result.outcome.status !== 'completed') return assert.fail('expected completed')
  assert.equal(result.outcome.categories[0].importedCount, 4)
  const legacy = await harness().legacy()
  assert.equal(Array.isArray(legacy), true)
  assert.equal(legacy[0], imported)
  assert.deepEqual(h.events, ['import', 'dispose'])
})

test('cancel, explicit empty selection, and no discovered profiles are distinct without import effects', async () => {
  for (const [options, status] of [[{ confirmed: false }, 'cancelled'], [{ confirmed: false, chromeAccessGranted: true }, 'cancelled'], [{ selected: false }, 'skipped'], [{ empty: true }, 'skipped']] as const) {
    const h = harness(options)
    assert.equal((await h.typed()).outcome.status, status)
    assert.equal(h.events.includes('import'), false)
    assert.equal(h.events.at(-1), 'dispose')
  }
})

test('same-name profiles import additively without asking to replace existing data', async () => {
  const h = harness({ duplicate: true })
  assert.equal((await h.typed()).outcome.status, 'completed')
  assert.deepEqual(h.events, ['import', 'dispose'])
})

test('even a complete import cannot remove a same-name existing profile', async () => {
  const h = harness({ duplicate: true, overwrite: true })
  assert.equal((await h.typed()).outcome.status, 'completed')
  assert.deepEqual(h.events, ['import', 'dispose'])
})

test('partial, failed, and unsuccessful non-null replacements retain existing profiles', async () => {
  const cases: BrowserImportRunResult[] = [
    { ...successful, warnings: ['optional store unavailable'] },
    { profiles: [], warnings: ['no import results'] },
    { profiles: [{ ...successful.profiles[0], summary: { ...successful.profiles[0].summary, success: false } }], warnings: [] },
  ]
  for (const result of cases) {
    const h = harness({ duplicate: true, overwrite: true, result })
    const response = await h.typed()
    assert.ok(response.outcome.status === 'partial' || response.outcome.status === 'failed')
    assert.equal(response.outcome.preservedProfileCount, undefined, 'No replacement was attempted')
    assert.deepEqual(h.events, ['import', 'dispose'])
  }
})

test('Settings preserves incomplete replacements and explains retention without changing its array API', async () => {
  const h = harness({ duplicate: true, overwrite: true, result: { ...successful, warnings: ['optional store unavailable'] } })
  const profiles = await h.legacy()
  assert.equal(profiles[0], imported)
  assert.deepEqual(h.events, ['import', 'message', 'dispose'])
  assert.match(h.messages[0].detail, /optional store unavailable/)
})

for (const stage of ['selection', 'review', 'refresh', 'paint', 'import'] as const) {
  test(`ownership lost during ${stage} prevents subsequent import/UI/replacement effects`, async () => {
    const h = harness({ duplicate: true, overwrite: true, invalidateAt: stage })
    await assert.rejects(h.typed(), /no longer active/)
    assert.equal(h.events.includes('import'), stage === 'import' || stage === 'review')
    assert.equal(h.published.length, 0)
    assert.equal(h.events.includes('close-existing'), false)
    assert.equal(h.events.includes('remove:existing'), false)
    assert.equal(h.events.includes('message'), false)
    assert.equal(h.events.at(-1), 'dispose')
    assert.equal(h.telemetry.includes('completed'), false)
    assert.equal(h.telemetry.includes('failed'), false, 'abandonment is not import failure')
  })
}

test('all failed or missing results are failed, never completed/partial or skipped', async () => {
  for (const result of [
    { profiles: [], warnings: [] },
    { profiles: [{ ...successful.profiles[0], profile: null, summary: { success: false, imported: [], warnings: ['fixture failure'] } }], warnings: ['fixture failure'] },
  ]) {
    const h = harness({ result })
    const response = await h.typed()
    assert.equal(response.outcome.status, 'failed')
    assert.equal(response.profiles.length, 0)
    assert.equal(h.telemetry.at(-1), 'failed')
    assert.equal(h.events.includes('message'), false, 'NUX coordinator owns acknowledgement')
  }
})

test('Dia tab warnings never interrupt either import flow with a technical popup', async () => {
  for (const standalone of [false, true]) {
    const h = harness({ diaWarning: true })
    if (standalone) assert.equal((await h.legacy())[0], imported)
    else {
      const result = await h.typed()
      assert.equal(result.profiles[0], imported)
      assert.equal(result.outcome.status, 'partial', 'Keep the true outcome instead of claiming a complete import')
    }
    assert.equal(h.messages.length, 0)
    assert.deepEqual(h.events, ['import', 'dispose'])
  }
})

test('optional-store and pre-import warnings survive the wizard array boundary', async () => {
  const h = harness({ result: { ...successful, warnings: ['optional store unavailable'] } })
  assert.equal((await h.typed()).outcome.status, 'partial')
  assert.equal(h.telemetry.at(-1), 'partial')
  assert.equal((await harness({ diaWarning: true }).typed()).outcome.status, 'partial')
})

test('Sentry learns what kind of warnings an import had, while the outcome the user sees stays partial', async () => {
  const note = 'chromium-session-command-unsupported: Session command 14 is not supported; associated metadata may be absent.'
  const loss = 'Some sign-ins were rejected by the browser.'
  const entry = successful.profiles[0]
  // Two Spaces of one account: the second repeats the account's warnings.
  const run = (warnings: string[], expectedWarnings: string[], secondFails = false): BrowserImportRunResult => {
    const summary = { ...entry.summary, warnings, expectedWarnings }
    const profiles = [{ ...entry, spaceId: 'a', profile: { ...imported, id: 'a' }, summary }, secondFails
      ? { ...entry, spaceId: undefined, profile: null, summary: { success: false, imported: [], warnings: [] } }
      : { ...entry, spaceId: 'b', profile: { ...imported, id: 'b' }, summary }]
    return { profiles, warnings: profiles.flatMap(profile => profile.summary.warnings),
      expectedWarnings: secondFails ? expectedWarnings : [...expectedWarnings, ...expectedWarnings] }
  }
  const cases = [
    { name: 'notes only', result: run([note, 'windows merged'], [note, 'windows merged']), sentry: 'completed', failed: 0,
      counts: { warningCount: 4, expectedWarningCount: 4, lossWarningCount: 0, uniqueWarningCount: 2, uniqueLossWarningCount: 0 } },
    { name: 'one real loss', result: run([note, loss], [note]), sentry: 'partial', failed: 0,
      counts: { warningCount: 4, expectedWarningCount: 2, lossWarningCount: 2, uniqueWarningCount: 2, uniqueLossWarningCount: 1 } },
    { name: 'a failed profile', result: run([note], [note], true), sentry: 'partial', failed: 1,
      counts: { warningCount: 1, expectedWarningCount: 1, lossWarningCount: 0, uniqueWarningCount: 1, uniqueLossWarningCount: 0 } },
  ]
  for (const { name, result, sentry, counts, failed } of cases) {
    const h = harness({ result, preparedIds: ['a', 'b'] })
    const response = await h.typed()
    assert.equal(response.outcome.status, 'partial', `${name}: the user-facing outcome is unchanged`)
    if (response.outcome.status !== 'partial') return assert.fail('expected partial')
    assert.equal(response.outcome.failedProfileCount, failed, name)
    assert.equal(response.outcome.warningCount, counts.warningCount, `${name}: every warning still counts for the user`)
    assert.match(outcomeHelpers.nuxImportResultMessage(response.outcome).message, /partially/, name)
    assert.deepEqual(h.wizardEvents.at(-1), { outcome: sentry, presentationMode: 'nux', profileCount: 2 - failed, failedProfileCount: failed, ...counts }, name)
    assert.doesNotMatch(JSON.stringify(h.wizardEvents), /Session command|sign-ins|windows merged|synthetic/i, `${name}: counts only`)
    const settings = harness({ result, preparedIds: ['a', 'b'] })
    await settings.legacy()
    assert.equal(settings.messages.length, 1, `${name}: Settings still lists the warnings`)
    assert.equal(settings.wizardEvents.at(-1)?.outcome, sentry, name)
  }
})

test('thrown imports are not swallowed as cancellation; context is disposed', async () => {
  const h = harness({ error: true })
  await assert.rejects(h.typed(), /fixture failure/)
  assert.deepEqual(h.events, ['import', 'dispose'])
  assert.equal(h.telemetry.at(-1), 'failed')
})

test('main NUX handler uses typed acknowledgement before password setup and keeps the concurrency guard', () => {
  const main = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
  const handler = main.slice(main.indexOf("  if (action.type === 'start-import') {"), main.indexOf("  if (action.type === 'connect-harness') {", main.indexOf("  if (action.type === 'start-import') {")))
  assert.match(handler, /await nativeNuxImportLifecycle.begin\(\)/)
  assert.match(handler, /if \(!run\) return/)
  assert.match(handler, /if \(!isCurrent\(\) \|\| attempt.abandoned\) return/)
  assert.match(handler, /run.finish\(\)/)
  assert.match(handler, /runBrowserImportWizardWithOutcome/)
  assert.match(handler, /onPreparedWorkspace: workspace => \{ if \(isCurrent\(\)\) nativeNuxPreparedWorkspace = workspace \}/)
  assert.match(handler, /refreshSettingsWindow: \(\) => \{\}/, 'Continue must not build an unrelated Settings snapshot')
  assert.match(handler, /nativeNuxImportResultPage.show\(\(id\) => \{\s*if \(!isCurrent\(\)\) return false[\s\S]*?phase: 'import-result'/)
  assert.match(handler, /if \(attempt.advance\) break/)
  assert.ok(handler.indexOf('if (attempt.advance) break') < handler.indexOf("phase: 'appearance'"))
  assert.doesNotMatch(handler, /showMessageBox|showNuxConfirmation/)
  assert.doesNotMatch(handler, /phase: 'subscription'/)
  assert.doesNotMatch(handler, /importFromAnotherBrowser|result \? 'import_completed'/)
})
