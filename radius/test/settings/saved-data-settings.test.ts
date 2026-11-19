import assert from 'node:assert/strict'
import test from 'node:test'
import { buildSavedDataLibraryPane, buildSavedDataPane, type SavedDataState } from '../../src/main/features/settings/saved-data-settings'
import { settingsImportSection } from '../../src/shared/settings/import-presentation'
import { normalizeSettingsSection } from '../../src/shared/settings/registry'
import { SavedDataLibrary } from '../../src/main/features/settings/saved-data-library'
import type { BrowserShellProfileRecord } from '../../src/shared/profiles/contracts'

const state: SavedDataState = { kind: 'passwords', loaded: true, busy: false, errors: [], query: '', page: 0, items: [
  { id: 'one', kind: 'password', title: 'example.com', subtitle: 'personal@example.com', profileId: 'personal', profileName: 'Personal' },
  { id: 'two', kind: 'password', title: 'example.com', subtitle: 'work@example.com', profileId: 'work', profileName: 'Work' },
] }
test('saved library presents accounts across Profiles without combining same-site identities', () => {
  const pane = buildSavedDataLibraryPane(state)
  const items = pane.rows!.filter(row => row.id === 'saved-one' || row.id === 'saved-two')
  assert.equal(items.length, 2)
  assert.deepEqual(items.map(row => row.actionPayload?.type === 'open-profile-url' && row.actionPayload.profileId), ['personal', 'work'])
  assert.equal(pane.parentPaneId, 'passwords')
  assert.equal(buildSavedDataLibraryPane({ ...state, query: 'work@' }).rows!.filter(row => row.buttonLabel === 'Manage').length, 1)
})
test('Autofill owns cards and addresses while Passwords and imports have independent routes', () => {
  assert.equal(settingsImportSection('passwords'), 'passwords')
  assert.equal(settingsImportSection('autofill'), 'autofill')
  assert.equal(normalizeSettingsSection('passwords'), 'passwords')
  assert.equal(normalizeSettingsSection('cards'), 'autofill')
  assert.equal(normalizeSettingsSection('addresses'), 'autofill')
  assert.equal(buildSavedDataPane('autofill', []).rows![0].label, 'Cards and addresses')
})

test('Password settings distinguish profile storage from a canonical vault and never offer unverified connections', () => {
  const pane = buildSavedDataPane('passwords', [])
  assert.match(pane.rows!.find(row => row.id === 'password-storage-status')!.description!, /original browser Profiles/)
  const providers = pane.rows!.filter(row => row.id.startsWith('password-provider-') && row.value === 'Not available')
  assert.equal(providers.length, 4)
  for (const provider of providers) {
    assert.equal(provider.actionPayload, undefined)
    assert.equal(provider.buttonLabel, undefined)
    assert.match(provider.description!, /no verified connection/)
    assert.match(provider.description!, /Importing saved logins is a separate action/)
    assert.doesNotMatch(provider.description!, /passwords have not been imported/)
  }
  assert.match(pane.rows!.find(row => row.id === 'password-provider-import-note')!.description!, /does not connect/)
  assert.ok(!buildSavedDataPane('autofill', []).rows!.some(row => row.id.startsWith('password-provider-')))
})
test('large libraries paginate without silently dropping records and failures are not empty successes', () => {
  const items = Array.from({ length: 123 }, (_, i) => ({ ...state.items[0], id: String(i) }))
  const last = buildSavedDataLibraryPane({ ...state, items, page: 2 })
  assert.equal(last.rows!.filter(row => row.buttonLabel === 'Manage').length, 23)
  assert.equal(last.rows!.find(row => row.id === 'saved-data-pages')!.menuOptions!.length, 3)
  const failed = buildSavedDataLibraryPane({ ...state, items: [], errors: ['Couldn’t load Work.'] })
  assert(!failed.rows!.some(row => row.id === 'saved-data-empty'))
  assert(failed.rows!.some(row => row.label === 'Couldn’t load Work.'))
})

const profiles = ['personal', 'work', 'private'].map(id => ({ id, name: id, partition: id, offTheRecord: id === 'private' }) as BrowserShellProfileRecord)
test('opening the library reads all regular profiles only; search never reads stores', async () => {
  const reads: string[] = []
  const library = new SavedDataLibrary({ profiles: () => profiles, read: async partition => {
    reads.push(partition)
    return [{ id: 'same-id', kind: 'password', title: 'example.com', subtitle: 'account' }]
  } })
  assert.deepEqual(reads, [])
  await library.handle({ type: 'saved-data', operation: 'open', kind: 'passwords' }, () => {})
  assert.deepEqual(reads, ['personal', 'work'])
  assert.equal(new Set(library.state.items.map(item => item.id)).size, 2)
  await library.handle({ type: 'saved-data', operation: 'search', kind: 'passwords', value: 'work' }, () => {})
  assert.deepEqual(reads, ['personal', 'work'])
  library.leave()
  assert.deepEqual(library.state.items, [])
})

test('leaving aborts current work, stops queued profile reads and ignores stale metadata', async () => {
  let finish!: (items: []) => void
  let signal!: AbortSignal
  let reads = 0
  const library = new SavedDataLibrary({ profiles: () => profiles, read: async (_partition, _kind, current) => {
    reads++; signal = current
    return new Promise<[]>(resolve => { finish = resolve })
  } })
  const loading = library.handle({ type: 'saved-data', operation: 'open', kind: 'passwords' }, () => {})
  library.leave()
  assert.equal(signal.aborted, true)
  finish([])
  await loading
  assert.equal(reads, 1)
  assert.equal(library.state.loaded, false)
  assert.equal(library.state.busy, false)
  assert.deepEqual(library.state.items, [])
})

test('switching libraries cannot be overwritten by an older request and failures stay local', async () => {
  let finish!: (items: []) => void
  const library = new SavedDataLibrary({ profiles: () => profiles, read: async (partition, kind) => {
    if (kind === 'passwords') return new Promise<[]>(resolve => { finish = resolve })
    if (partition === 'work') throw new Error('private internal diagnostic')
    return [{ id: 'card', kind: 'card', title: 'Visa', subtitle: '1234' }]
  } })
  const old = library.handle({ type: 'saved-data', operation: 'open', kind: 'passwords' }, () => {})
  await library.handle({ type: 'saved-data', operation: 'open', kind: 'autofill' }, () => {})
  finish([]); await old
  assert.equal(library.state.kind, 'autofill')
  assert.equal(library.state.items.length, 1)
  assert.deepEqual(library.state.errors, ['Couldn’t load saved items from work.'])
  assert.equal(library.state.loaded, true)
})
