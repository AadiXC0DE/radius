import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import * as timers from 'node:timers/promises'
import * as crypto from 'node:crypto'
import * as path from 'node:path'
import { SpaceRegistry } from '../../src/main/features/profiles/registry/space-registry'
import { nuxAppearancePreview } from '../../src/main/features/nux/nux-appearance-preview'
import type { BrowserShellProfileTabSessionSnapshot } from '../../src/shared/tabs/tab-session'

const ts = createRequire(import.meta.url)('typescript')
function moduleAt(path: string, dependencies: Record<string, unknown>) {
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports: Record<string, any> = {}
  runInNewContext(code, { exports, console, require: (name: string) => {
    assert.ok(name in dependencies, `Unexpected dependency: ${name}`)
    return dependencies[name]
  } })
  return exports
}
const { createProfileRegistry } = moduleAt('../../src/main/features/profiles/registry/profile-registry.ts', {
  '@shared/profiles/palette': {}, './profile-store': {},
  '@main/features/settings/profile-config': {},
})
function fixture(failPublish = false, observePublication = false) {
  let writes = 0
  const live = createProfileRegistry({ initialData: { version: 1, profiles: [] }, persist: () => {
    writes++
    if (failPublish) throw new Error('Disk unavailable')
    // Real profile preference writes synchronously notify UI subscribers,
    // which read Spaces while the new profiles are being published.
    if (observePublication) liveSpaces.list()
  } })
  const cleared: string[] = []
  const native = new Map<string, BrowserShellProfileTabSessionSnapshot>()
  let sessionReads = 0
  const liveSpaces = new SpaceRegistry({ profiles: () => live.listProfiles(), load: () => null, save() {} })
  const { createPreparedBrowserImport } = moduleAt('../../src/main/features/profiles/import/prepared-browser-import.ts', {
    'node:timers/promises': timers,
    'node:crypto': crypto, 'node:path': path,
    '../registry/space-registry': { SpaceRegistry },
    '../registry/space-store': { getSpaceRegistry: () => liveSpaces },
    './browser-import-receipts': { BrowserImportReceiptStore: class {} },
    '@main/features/nux/nux-appearance-preview': { nuxAppearancePreview },
    '@main/features/tabs/tab-session-store': {
      readTabSessionProfile: (id: string) => { sessionReads++; return native.get(id) ?? null },
      writeTabSessionProfileSnapshot: (id: string, snapshot: BrowserShellProfileTabSessionSnapshot) => { native.set(id, snapshot); return true },
    },
    electron: { app: { getPath: () => '/synthetic' }, session: { fromPartition: (partition: string) => ({
      extensions: { getAllExtensions: () => [] }, clearBrowserTabSession() {},
      clearStorageData: async () => { cleared.push(partition) },
    }) } },
    '../registry/profile-registry': { createProfileRegistry, getProfileRegistry: () => live },
  })
  const stage = createPreparedBrowserImport()
  const ids = ['nux-staged-00000000-0000-4000-8000-000000000001', 'nux-staged-00000000-0000-4000-8000-000000000002']
  ids.forEach(id => stage.registry.upsertProfile({ id, name: id, partition: `persist:profile-${id}`, createdAtMs: 1 }))
  return { stage, live, ids, cleared, native, liveSpaces, writes: () => writes, sessionReads: () => sessionReads }
}
test('preview session reads finish during preparation, never on Continue, including deselection', async () => {
  const f = fixture()
  const first = f.stage.spaces.get(f.ids[0])
  const second = f.stage.spaces.create({ profileId: first.profileId, name: 'Later', color: 'blue' })
  f.native.set(first.profileId, { version: 3, windows: [first, second].map(space => ({
    id: `space:${space.id}:import`, updatedAt: 1, groups: [],
    tabs: [{ id: space.id, url: 'https://example.test/', title: space.name }],
  })) })
  const preview = await f.stage.preparePreview(() => 'data:image/png;base64,YWJj')
  assert.equal(f.sessionReads(), 2)
  assert.equal(preview.spaces.find(space => space.id === second.id)?.previewItems.length, 1)
  f.stage.publish([second.id])
  assert.equal(f.sessionReads(), 2, 'Continue reuses the private snapshot when pruning discarded Spaces')
  assert.equal(f.native.get(first.profileId)?.windows.length, 1)
})
test('preparation stays private and Continue publishes only selected spaces', async () => {
  const f = fixture()
  assert.equal(f.live.listProfiles().length, 0)
  assert.equal(f.writes(), 0)
  f.stage.publish([f.ids[1]])
  assert.equal(f.writes(), 1)
  assert.equal(f.live.listProfiles()[0].id, f.ids[1])
  await f.stage.dispose()
  assert.deepEqual(f.cleared, [`persist:profile-${f.ids[0]}`])
})
test('Continue batches catalog persistence and repeated publication is idempotent', () => {
  const f = fixture()
  f.stage.publish(f.ids)
  f.stage.publish(f.ids)
  assert.equal(f.live.listProfiles().length, 2)
  assert.equal(f.writes(), 1)
  assert.equal(f.sessionReads(), 0, 'Keeping all Spaces needs no native session read')
})
test('profile preference observers cannot synthesize duplicate Spaces during publication', () => {
  const f = fixture(false, true)
  f.stage.spaces.update(f.ids[0], { name: 'Personal' })
  f.stage.spaces.update(f.ids[1], { name: 'Work' })
  f.stage.publish(f.ids)
  assert.deepEqual(f.liveSpaces.list().map(space => space.name), ['Personal', 'Work'])
  assert.equal(f.live.listProfiles().length, 2)
})
test('review-to-theme handoff retains every kept Space, tab and favicon across account layouts', () => {
  const f = fixture(false, true)
  const personal = f.stage.spaces.update(f.ids[0], { name: 'Personal' })
  const work = f.stage.spaces.update(f.ids[1], { name: 'Work' })
  const project = f.stage.spaces.create({ profileId: personal.profileId, name: 'Project', color: 'green' })
  const discarded = f.stage.spaces.create({ profileId: personal.profileId, name: 'Discarded', color: 'blue' })
  const icon = 'data:image/png;base64,YWJj'
  const window = (id: string, title: string, count: number) => ({ id, updatedAt: 1, groups: [],
    tabs: Array.from({ length: count }, (_, index) => ({ id: `${title}-${index}`, title: `${title} tab ${index}`,
      url: 'https://synthetic.invalid/', pinned: index === 0, favicons: [icon] })) })
  f.native.set(personal.profileId, { version: 3, windows: [
    window('imported-startup-window', 'Personal', 16),
    window(`space:${project.id}:import`, 'Project', 4),
    window(`space:${discarded.id}:import`, 'Discarded', 3),
  ] })
  f.native.set(work.profileId, { version: 3, windows: [window('imported-startup-window', 'Work', 2)] })
  f.stage.publish([personal.id, project.id, work.id])
  const spaces = f.liveSpaces.list()
  for (const selected of spaces) {
    const preview = nuxAppearancePreview(spaces, selected.id, space =>
      (f.native.get(space.profileId)?.windows ?? []).filter(saved =>
        f.liveSpaces.spaceForSession(space.profileId, saved.id)?.id === space.id))
    assert.equal(preview.selectedSpaceID, selected.id)
    assert.equal(preview.spaces.length, 3)
    assert.deepEqual(Object.fromEntries(preview.spaces.map(space => [space.name, space.previewItems.length])),
      { Personal: 16, Project: 4, Work: 2 })
    for (const space of preview.spaces) {
      assert.equal(space.previewItems[0].pinned, true)
      assert.ok(space.previewItems.every(tab => tab.faviconDataUrl === icon && tab.title.startsWith(space.name)))
    }
  }
})
test('an uncertain catalog write never clears possibly published sessions', async () => {
  const f = fixture(true)
  assert.throws(() => f.stage.publish(f.ids), /Disk unavailable/)
  await f.stage.dispose()
  assert.equal(f.cleared.length, 0)
})
test('invalid selection makes no live changes', async () => {
  const f = fixture()
  assert.throws(() => f.stage.publish([f.ids[0], 'unknown']), /no longer available/)
  assert.equal(f.writes(), 0)
  await f.stage.dispose()
  assert.equal(f.cleared.length, 2)
})

test('review keeps a later Space without publishing its deselected sibling or duplicating sign-ins', async () => {
  const f = fixture(false, true), id = f.ids[0]
  f.stage.spaces.list()
  const later = f.stage.spaces.create({ profileId: id, name: 'Later', color: 'blue' })
  const window = (sessionId: string) => ({ id: sessionId, updatedAt: 1, groups: [], activeTabId: null,
    tabs: [{ id: sessionId, url: 'https://synthetic.invalid/' }] })
  f.native.set(id, { version: 3, windows: [window('imported-startup-window'), window(`space:${later.id}:import`)], lastActiveWindowId: 'imported-startup-window' })
  f.stage.publish([later.id])
  assert.deepEqual(f.liveSpaces.list().map(space => space.id), [later.id])
  assert.equal(f.live.listProfiles().length, 1)
  assert.equal(f.native.get(id)?.windows.length, 1)
  assert.equal(f.native.get(id)?.lastActiveWindowId, `space:${later.id}:import`)
  await f.stage.dispose()
  assert.ok(!f.cleared.includes(`persist:profile-${id}`))
})
