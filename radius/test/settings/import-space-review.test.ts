import assert from 'node:assert/strict'
import test from 'node:test'
import {
  SettingsImportFlow,
  type ImportCandidate,
  type ImportJob,
} from '../../src/main/features/settings/import-data/flow'
import type { SettingsImportAction } from '../../src/shared/settings/import-data'

const action = (operation: SettingsImportAction['operation'], rest: Partial<SettingsImportAction> = {}): SettingsImportAction =>
  ({ type: 'import-data', operation, ...rest })

async function review(candidates: ImportCandidate[]) {
  const writes: ImportJob[] = []
  const flow = new SettingsImportFlow({
    discover: async () => candidates,
    import: async job => { writes.push(job); return { label: job.candidate.name, count: 1, warnings: [] } },
    chooseFile: async () => undefined,
    trash: async () => { throw new Error('No export to trash') },
    openSafari: async () => { throw new Error('No real browser access') },
    exportBookmarks: async () => false,
    destinations: () => [],
    refresh: () => {},
  })
  await flow.handle(action('source', { kind: 'tabs', source: candidates[0]?.source ?? 'dia' }))
  return { flow, writes }
}

test('five Dia source profiles appear once each, in selectable rows, with truthful deferred previews', async () => {
  const names = ['Personal', 'Work', 'Research', 'Travel', 'Archive']
  const candidates = names.map((name, index): ImportCandidate => ({
    id: `dia-${index}`, name, source: 'dia', detail: 'Dia', profilePath: `/synthetic/dia/${index}`,
    data: { profileName: name },
  }))
  const { flow, writes } = await review(candidates)
  const rows = flow.snapshot().rows!
  for (const candidate of candidates) {
    assert.equal(rows.filter(row => row.label === candidate.name).length, 1, `${candidate.name} must not be repeated in a preview list`)
    const row = rows.find(row => row.id === `import-select-${candidate.id}`)!
    assert.equal(row.kind, 'selection')
    assert.equal(row.selected, true)
    assert.match(row.description!, /Dia/)
    assert.match(row.description!, /Preview after unlock/)
    assert.doesNotMatch(row.description!, /0 .*tabs/)
  }
  assert.equal(rows.find(row => row.id === 'import-space-isolation')?.label, '5 source Profiles')
  assert.match(rows.find(row => row.id === 'import-space-preview-note')!.label!, /after.*approve.*unlock/)
  assert.deepEqual(rows.filter(row => row.id?.startsWith('import-space-preview-')).map(row => row.id), ['import-space-preview-note'])
  assert.equal(writes.length, 0)
})

test('profile/space/tab-count matrix preserves one row per identity without mutating source snapshots', async () => {
  for (const profileCount of [1, 2]) for (const spacesPerProfile of [1, 2, 4]) {
    for (const tabCount of [1, 2, 10, 100]) for (const includeOpenTabs of [false, true]) {
      const candidates = Array.from({ length: profileCount * spacesPerProfile }, (_, index): ImportCandidate => ({
        id: `space-${index}`, name: index % 2 ? 'Work 日本語' : 'Same name', source: 'arc', detail: 'Arc',
        profilePath: `/synthetic/profile-${Math.floor(index / spacesPerProfile)}`,
        data: { profileName: `Profile ${Math.floor(index / spacesPerProfile)}`, pendingImportedTabsSnapshot: {
          version: 1, activeTabIndex: 0,
          tabs: Array.from({ length: tabCount }, (_, tabIndex) => ({ url: `https://tab-${tabIndex}.invalid`, pinned: tabIndex === 0 })),
          groups: [],
        } },
      }))
      const original = JSON.stringify(candidates)
      const { flow, writes } = await review(candidates)
      await flow.handle(action('open-tabs', { enabled: includeOpenTabs }))
      const rows = flow.snapshot().rows!
      assert.deepEqual(rows.filter(row => row.kind === 'selection').map(row => row.id), candidates.map(candidate => `import-select-${candidate.id}`))
      assert.equal(rows.find(row => row.id === 'import-space-isolation')?.label, `${profileCount} source ${profileCount === 1 ? 'Profile' : 'Profiles'}`)
      for (const row of rows.filter(row => row.kind === 'selection')) {
        assert.ok(row.description!.endsWith(`1 pinned · ${includeOpenTabs ? tabCount - 1 : 0} other · 0 groups`))
      }
      assert.equal(JSON.stringify(candidates), original)
      assert.equal(writes.length, 0)
    }
  }
})

test('same-name Arc spaces remain separate identities and inline counts follow Include open tabs', async () => {
  const candidates = ['one', 'two', 'work'].map((id, index): ImportCandidate => ({
    id, name: 'Same name', source: 'arc', detail: 'Arc', profilePath: index < 2 ? '/synthetic/Personal' : '/synthetic/Work',
    data: { profileName: index < 2 ? 'Personal' : 'Work', pendingImportedTabsSnapshot: {
      version: 1, activeTabIndex: 0,
      tabs: [{ url: 'https://pinned.invalid', pinned: true }, { url: 'https://open.invalid' },
        { url: 'https://grouped.invalid', groupId: 'group' }],
      groups: [{ id: 'group', title: 'Group', color: 'blue', tabIndexes: [2] }],
    } },
  }))
  const { flow, writes } = await review(candidates)
  let rows = flow.snapshot().rows!
  assert.equal(rows.filter(row => row.label === 'Same name').length, 3)
  assert.match(rows.find(row => row.id === 'import-select-one')!.description!, /Arc.*Personal.*1 pinned · 2 other · 1 group/)
  assert.match(rows.find(row => row.id === 'import-select-work')!.description!, /Work/)
  await flow.handle(action('open-tabs', { enabled: false }))
  rows = flow.snapshot().rows!
  assert.match(rows.find(row => row.id === 'import-select-one')!.description!, /1 pinned · 1 other · 1 group/)
  await flow.handle(action('select', { id: 'work' }))
  assert.equal(flow.snapshot().rows!.find(row => row.id === 'import-space-isolation')?.label, '1 source Profile')
  assert.equal(flow.snapshot().rows!.find(row => row.id === 'import-select-work')?.selected, false)
  await flow.handle(action('start'))
  assert.equal(writes.length, 1)
  assert.deepEqual(writes[0].spaces!.map(space => space.id), ['one', 'two'])
  assert.equal(writes[0].includeOpenTabs, false)
})

test('all-unchecked keeps one readable list for reselection without enabling import', async () => {
  const { flow, writes } = await review([{ id: 'one', name: 'Personal', detail: 'Chrome', source: 'chrome', profilePath: '/synthetic/Chrome' }])
  await flow.handle(action('select', { id: 'one' }))
  const rows = flow.snapshot().rows!
  assert.equal(rows.filter(row => row.label === 'Personal').length, 1)
  assert.match(rows.find(row => row.id === 'import-select-one')!.description!, /Preview unavailable/)
  assert.match(rows.find(row => row.id === 'import-space-preview-note')!.label!, /unavailable.*does not mean.*empty/i)
  assert.equal(rows.find(row => row.id === 'import-space-isolation')?.label, '0 source Profiles')
  assert.equal(rows.find(row => row.id === 'import-start')?.buttonEnabled, false)
  await flow.handle(action('start'))
  assert.equal(writes.length, 0)
})
