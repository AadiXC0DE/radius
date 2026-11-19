import assert from 'node:assert/strict'
import test from 'node:test'
import { buildImportPlan } from '../../src/main/features/settings/import-data/plan'
import { previewSpaceImport } from '../../src/main/features/settings/import-data/space-import-preview'
import type { ImportCandidate } from '../../src/main/features/settings/import-data/flow'

const candidates: ImportCandidate[] = ['one', 'two', 'work'].map((id, index) => ({
  id, name: 'Same name', source: 'arc', profilePath: index < 2 ? '/synthetic/Personal' : '/synthetic/Work',
  data: { profileName: index < 2 ? 'Personal' : 'Work', pendingImportedTabsSnapshot: {
    version: 1, activeTabIndex: 0,
    tabs: [{ url: 'https://example.test', pinned: true }, { url: 'https://example.test' }],
    groups: [],
  } },
}))
const plan = (includeOpenTabs: boolean, source = candidates) => buildImportPlan({
  kind: 'tabs', candidates: source, selected: new Set(source.map(item => item.id)), destination: '', includeOpenTabs,
})

test('preview uses profile jobs without combining same-name Spaces or accounts', () => {
  const preview = previewSpaceImport(plan(true))
  assert.equal(preview.profiles, 2)
  assert.deepEqual(preview.spaces.map(space => space.id), ['one', 'two', 'work'])
  assert.deepEqual(preview.spaces.map(space => space.profileName), ['Personal', 'Personal', 'Work'])
  assert.deepEqual(preview.spaces[0].counts, { pinned: 1, other: 1, groups: 0 })
})

test('preview uses the same selected-tab normalization as execution and excludes unchecked candidates', () => {
  const jobs = plan(false)
  assert.deepEqual(previewSpaceImport(jobs).spaces[0].counts, { pinned: 1, other: 0, groups: 0 })
  assert.equal(previewSpaceImport(plan(true, [candidates[2]])).spaces.length, 1)
  assert.equal(previewSpaceImport([]).profiles, 0)
})

test('unavailable and deferred encrypted data are not represented as empty successful previews', () => {
  const missing = { ...candidates[0], data: undefined }
  const dia = { ...candidates[1], source: 'dia' as const }
  const preview = previewSpaceImport(plan(true, [missing, dia]))
  assert.equal(preview.spaces[0].counts, null)
  assert.equal(preview.spaces[0].deferred, false)
  assert.equal(preview.spaces[1].counts, null)
  assert.equal(preview.spaces[1].deferred, true)
})
