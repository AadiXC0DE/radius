import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { metadataWithRadiusCoreSurfaceInstance } from '../../src/shared/radius-core-surfaces/surface-metadata'
import { buildRadiusCoreExtensionSurfaceUrl, RADIUS_CORE_EXTENSION_ID } from '../../src/shared/radius-core-surfaces'
import { canRetireNuxBootstrapProfile, nuxInitialBrowserSession, retireNuxBootstrapProfile } from '../../src/main/features/nux/nux-bootstrap-profile'

function fixture(): Parameters<typeof canRetireNuxBootstrapProfile>[0] {
  return {
    candidate: { id: 'default', createdAtMs: 123 },
    profile: { id: 'default', name: 'Default', avatar: '', partition: 'persist:profile-default', createdAtMs: 123 },
    spaces: [{ id: 'default', profileId: 'default', name: 'Default', color: 'blue', createdAtMs: 123 }],
    sessions: { version: 3, windows: [{ id: 'space:default:host', updatedAt: 1, groups: [],
      tabs: [{ id: 'blank', url: 'radius://newtab' }] }] },
    importedProfileIds: ['personal', 'work'], activeProfileId: 'personal',
  }
}

test('fresh setup uses an inert native placeholder, never a live hidden Chat surface', () => {
  const f = fixture()
  const snapshot = nuxInitialBrowserSession(undefined, f.candidate, f.profile)!
  assert.deepEqual(snapshot.tabs.map(tab => tab.url), ['about:blank'])
  f.sessions!.windows[0] = { ...snapshot, id: 'bootstrap', updatedAt: 1 }
  assert.equal(canRetireNuxBootstrapProfile(f), true)
  assert.equal(nuxInitialBrowserSession(undefined, null, f.profile), undefined)
  assert.equal(nuxInitialBrowserSession(undefined, f.candidate, { ...f.profile!, id: 'imported' }), undefined)
  assert.equal(nuxInitialBrowserSession(undefined, f.candidate, { ...f.profile!, createdAtMs: 999 }), undefined)
  const saved = { ...snapshot, tabs: [{ id: 'keep', url: 'radius://chat/?id=real-conversation' }] }
  assert.equal(nuxInitialBrowserSession(saved, f.candidate, f.profile), saved)
})

test('native Core extension history for an untouched blank tab does not retain the bootstrap Profile', () => {
  for (const surface of ['chat', 'newtab'] as const) {
    const f = fixture(), tab = f.sessions!.windows[0].tabs[0]
    const url = buildRadiusCoreExtensionSurfaceUrl(surface, { query: { radiusColorHex: '#7DAFEF' } })
    tab.url = 'radius://chat/'
    tab.metadata = metadataWithRadiusCoreSurfaceInstance({ radius: { tabExtras: { profileId: 'default' } } }, tab.url)
    tab.navigationHistory = { activeIndex: 0, entries: [{ url }] }
    assert.equal(canRetireNuxBootstrapProfile(f), true)
    for (const unsafe of [url.replace(RADIUS_CORE_EXTENSION_ID, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
      `${url}&id=conversation`, `${url}&draft=keep`, `${url}#content`,
      buildRadiusCoreExtensionSurfaceUrl('terminal'), `chrome-extension://user@${RADIUS_CORE_EXTENSION_ID}/pages/chat/index.html`]) {
      tab.navigationHistory.entries[0].url = unsafe
      assert.equal(canRetireNuxBootstrapProfile(f), false, unsafe)
    }
  }
})

test('only a fresh, untouched onboarding profile can retire after an imported profile is active', () => {
  assert.equal(canRetireNuxBootstrapProfile(fixture()), true)
  const edits: Array<(f: ReturnType<typeof fixture>) => void> = [
    f => { f.candidate = null }, // Existing installation or replay.
    f => { f.profile = null },
    f => { f.candidate!.createdAtMs++ },
    f => { f.importedProfileIds = [] }, // Skip, cancellation, or failed import.
    f => { f.activeProfileId = 'default' }, // Handoff not complete.
    f => { f.activeProfileId = 'unrelated' },
    f => { f.profile!.name = 'My profile' },
    f => { f.spaces = [...f.spaces, { ...f.spaces[0], id: 'another' }] },
    f => { f.spaces = [{ ...f.spaces[0], name: 'Personal' }] },
    f => { f.sessions!.windows[0].tabs[0].url = 'https://example.test' },
    f => { f.sessions!.windows[0].tabs[0].pinned = true },
    f => { f.sessions!.windows[0].tabs[0].navigationHistory = { activeIndex: 1, entries: [
      { url: 'https://example.test' }, { url: 'radius://newtab' },
    ] } },
    f => { f.sessions!.windows[0].groups = [{ id: 'g', name: 'Work', collapsed: false, createdAt: 1, tabIds: [] }] },
  ]
  for (const edit of edits) { const f = fixture(); edit(f); assert.equal(canRetireNuxBootstrapProfile(f), false) }
})

test('native host closes before deregistration; veto and changed eligibility retain the profile', async () => {
  for (const scenario of ['success', 'ineligible', 'veto', 'changed', 'error']) {
    const calls: string[] = []
    let eligible = scenario !== 'ineligible'
    const run = retireNuxBootstrapProfile({ eligible: () => eligible,
      close: async () => {
        calls.push('close-native-member')
        if (scenario === 'error') throw new Error('native close failed')
        if (scenario === 'changed') eligible = false
        return scenario !== 'veto'
      },
      unregister: () => { calls.push('unregister') },
    })
    if (scenario === 'error') await assert.rejects(run, /native close failed/)
    else assert.equal(await run, scenario === 'success')
    assert.deepEqual(calls, scenario === 'ineligible' ? [] : scenario === 'success'
      ? ['close-native-member', 'unregister'] : ['close-native-member'])
  }
})

test('actual onboarding chat URL and its bare navigation entry are recognized as blank', () => {
  const f = fixture()
  const tab = f.sessions!.windows[0].tabs[0]
  const seed = encodeURIComponent(JSON.stringify({ schemaVersion: 1, profile: { id: 'default' } }))
  for (const url of ['radius://chat', 'radius://chat/',
    `radius://chat/?radiusPresentationSeed=${seed}&radiusColorHex=%237DAFEF&radiusOffTheRecord=0`,
    'radius://newtab/?radiusColorHex=%237DAFEF']) {
    tab.url = url
    tab.navigationHistory = { activeIndex: 0, entries: [{ url: 'radius://chat/' }] }
    assert.equal(canRetireNuxBootstrapProfile(f), true, url)
  }
})

test('chat content, unknown parameters and prior navigation cannot be mistaken for presentation', () => {
  for (const url of ['radius://chat/conversation/123', 'radius://chat/?conversationId=123',
    'radius://chat/?chatId=123', 'radius://chat/?draft=hello', 'radius://chat/#conversation',
    'radius://chat/?radiusColorHex=%237DAFEF&prompt=hello', 'radius://chat/?unknown=1',
    'https://chat/', 'radius://user@chat/', 'not a URL']) {
    const f = fixture(), tab = f.sessions!.windows[0].tabs[0]
    tab.url = url
    assert.equal(canRetireNuxBootstrapProfile(f), false, url)
    tab.url = 'radius://chat/'
    tab.navigationHistory = { activeIndex: 1, entries: [{ url }, { url: tab.url }] }
    assert.equal(canRetireNuxBootstrapProfile(f), false, `history: ${url}`)
  }
  const f = fixture(), tab = f.sessions!.windows[0].tabs[0]
  tab.url = 'radius://chat/'
  tab.metadata = { radius: { conversationId: 'real-chat' } }
  assert.equal(canRetireNuxBootstrapProfile(f), false)
})

test('Dia reproduction: automatic native blank-chat routing metadata is disposable', () => {
  const f = fixture(), tab = f.sessions!.windows[0].tabs[0]
  tab.url = 'radius://chat/'
  tab.navigationHistory = { activeIndex: 0, entries: [{ url: tab.url }] }
  tab.metadata = metadataWithRadiusCoreSurfaceInstance({ radius: { tabExtras: { profileId: 'default' } } }, tab.url)
  assert.equal(canRetireNuxBootstrapProfile(f), true)
})

test('blank routing metadata never authorizes deletion of user data or unknown metadata', () => {
  const valid = metadataWithRadiusCoreSurfaceInstance({ radius: { tabExtras: { profileId: 'default' } } }, 'radius://chat/') as {
    radius: { coreSurface: Record<string, unknown>, tabExtras: Record<string, unknown>, [key: string]: unknown },
    [key: string]: unknown,
  }
  const mutations: Array<(m: typeof valid) => void> = [
    m => { m.draft = 'keep' },
    m => { m.radius.chat = { conversationId: 'keep' } },
    m => { m.radius.draft = 'keep' },
    m => { m.radius.coreSurface.draft = 'keep' },
    m => { m.radius.coreSurface.extensionId = 'unknown' },
    m => { m.radius.coreSurface.schemaVersion = 2 },
    m => { m.radius.coreSurface.surfaceName = 'terminal' },
    m => { m.radius.coreSurface.url = 'radius://chat/?conversationId=keep' },
    m => { m.radius.coreSurface.url = 'radius://chat/?draft=keep' },
    m => { m.radius.coreSurface.url = 'radius://chat/#keep' },
    m => { m.radius.tabExtras.profileId = 'other-profile' },
    m => { m.radius.tabExtras.workspaceId = 'keep' },
    m => { m.radius.tabExtras.projectPath = '/keep' },
    m => { m.radius.tabExtras.chatPageContext = { title: 'keep' } },
    m => { m.radius.tabExtras.futureField = false },
  ]
  for (const mutate of mutations) {
    const f = fixture(), metadata = structuredClone(valid)
    mutate(metadata)
    f.sessions!.windows[0].tabs[0].metadata = metadata
    assert.equal(canRetireNuxBootstrapProfile(f), false, JSON.stringify(metadata))
  }
  for (const metadata of [false, 'unknown', [], {}, { radius: [] }, { radius: {} },
    { radius: { coreSurface: null } }, { radius: { tabExtras: null } }]) {
    const f = fixture()
    f.sessions!.windows[0].tabs[0].metadata = metadata
    assert.equal(canRetireNuxBootstrapProfile(f), false)
  }
})

test('main cleanup is completion-only and never erases the Profile partition', () => {
  const main = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
  const cleanup = main.slice(main.indexOf('function retireCompletedNuxBootstrapProfile'), main.indexOf('function nativeNuxAppearanceSpaces'))
  assert.match(cleanup, /closeProfileSpaceMember\(windows\[0\]\)/)
  assert.doesNotMatch(cleanup, /clearStorageData|rmSync|\.destroy\(/)
  assert.match(cleanup, /recoverNuxBootstrapProfile\(store, activeProfileId/)
  assert.match(cleanup, /spaceRegistry.snapshotForImport\(\)/)
  assert.match(main, /if \(!hasStoredProfilesBeforeBootstrap && shouldPlayNativeNuxOnStartup\(false\)\)/)
  assert.match(main, /if \(completed\) \{[\s\S]*?markNativeNuxStartupCompleted\(\)[\s\S]*?retireCompletedNuxBootstrapProfile\(browserWindow\)/)
  const startup = main.slice(main.indexOf('async function restoreStartupNuxOrInitialBrowserWindows'), main.indexOf('function refreshApplicationMenu'))
  assert.ok(startup.indexOf('await retireCompletedNuxBootstrapProfile()') < startup.indexOf('await restoreInitialBrowserWindows('))
  assert.match(main, /nativeNuxBootstrapStore\(\).own\(bootstrapProfile\)/)
})
