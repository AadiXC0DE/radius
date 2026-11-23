import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { SpaceRegistry } from '../../src/main/features/profiles/registry/space-registry'
import * as startup from '../../src/shared/profiles/imported-tabs-startup'
import * as importedSession from '../../src/shared/profiles/imported-tabs-session'
import { mapArcImportPresentation } from '../../src/main/features/profiles/import/arc-import-presentation'
import * as palette from '../../src/shared/profiles/palette'
import type { BrowserShellProfileRecord, ImportBrowserProfileInput } from '../../src/shared/profiles/contracts'
import type { BrowserShellProfileTabSessionSnapshot } from '../../src/shared/tabs/tab-session'
import type { attachImportedSpace, orderImportedSpaces } from '../../src/main/features/profiles/import/browser-import-spaces'

const profile: BrowserShellProfileRecord = { id: 'account', name: 'Account', avatar: '', partition: 'persist:account', createdAtMs: 1 }
const input: ImportBrowserProfileInput = { sourceBrowser: 'arc', sourceProfilePath: '/synthetic/Arc/Default',
  sourceWorkspaceId: 'space-b', sourceWorkspaceName: 'Work',
  pendingImportedTabsSnapshot: { version: 1, tabs: [{ url: 'https://example.test/' }], groups: [], activeTabIndex: 0 },
}

function fixture(options: { archive?: boolean; emptyCatalog?: boolean; input?: ImportBrowserProfileInput; writes?: Array<{ ok: boolean; apply: boolean }> } = {}) {
  let nextId = 0
  const profiles = [profile]
  const registry = new SpaceRegistry({ profiles: () => profiles, load: () => options.emptyCatalog ? { version: 1, spaces: [] } : null, save() {}, uuid: () => `new-space-${++nextId}` })
  const before: BrowserShellProfileTabSessionSnapshot = { version: 3, windows: [{
    id: 'existing', updatedAt: 1, tabs: [{ id: 'existing-tab', url: 'https://before.test/' }], groups: [], activeTabId: 'existing-tab',
  }], lastActiveWindowId: 'existing' }
  let native: BrowserShellProfileTabSessionSnapshot | null = structuredClone(before)
  let writes = 0
  const archives: string[] = []
  const source = readFileSync(new URL('../../src/main/features/profiles/import/browser-import-spaces.ts', import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const dependencies: Record<string, unknown> = {
    '@shared/profiles/palette': palette,
    '@main/features/profiles/registry/profile-registry': { getProfileRegistry: () => ({ getProfile: () => profile }) },
    '@shared/profiles/imported-tabs-session': importedSession,
    '@shared/profiles/imported-tabs-startup': startup,
    '@main/features/profiles/registry/space-store': { getSpaceRegistry: () => registry },
    '@main/features/tabs/tab-session-store': {
      readTabSessionProfile: (id: string, strict: boolean) => { assert.equal(id, profile.id); assert.equal(strict, true); return structuredClone(native) },
      writeTabSessionProfileSnapshot: (id: string, next: typeof native) => {
        assert.equal(id, profile.id)
        const result = options.writes?.[writes++] ?? { ok: true, apply: true }
        if (result.apply) native = structuredClone(next)
        return result.ok
      },
    },
    './imported-tabs-archive-store': { writeImportedTabsArchive: (id: string) => { archives.push(id); return options.archive !== false } },
    './arc-import-presentation': { mapArcImportPresentation },
  }
  const exports = {} as { attachImportedSpace: typeof attachImportedSpace; orderImportedSpaces: typeof orderImportedSpaces }
  runInNewContext(code, { exports, require: (name: string) => { assert.ok(name in dependencies, name); return dependencies[name] } })
  return { registry, before, profiles, archives, attach: exports.attachImportedSpace, native: () => native,
    run: () => exports.attachImportedSpace(profile, options.input ?? input, false), order: exports.orderImportedSpaces }
}

test('17 same-account Arc Spaces retain separate native sessions and later-Space recovery archives', () => {
  const f = fixture()
  const ids = Array.from({ length: 17 }, (_, index) => f.attach(profile, {
    ...input, sourceWorkspaceId: `source-${index}`, sourceWorkspaceName: `Space ${index}`,
    pendingImportedTabsSnapshot: { version: 1, tabs: [{ url: `https://fixture.invalid/${index}` }], groups: [], activeTabIndex: 0 },
  }, index === 0))
  assert.equal(new Set(ids).size, 17)
  assert.equal(f.registry.list().length, 17)
  assert.equal(f.native()?.windows.length, 17)
  assert.equal(f.archives.length, 16, 'first archive belongs to account creation; each later Space gets its own')
  assert.equal(new Set(f.archives).size, 16)
  for (let index = 1; index < ids.length; index++) {
    const window = f.native()!.windows.find(window => f.registry.spaceForSession(profile.id, window.id)?.id === ids[index])
    assert.equal(window?.tabs[0].url, `https://fixture.invalid/${index}`)
  }
})

test('each new account explicitly creates its first Space in an authoritative catalog', () => {
  const f = fixture({ emptyCatalog: true })
  assert.equal(f.registry.list().length, 0)
  const first = f.attach(profile, input, true)
  assert.equal(first, profile.id)
  assert.equal(f.registry.spaceForSession(profile.id, 'imported-startup-window')?.id, first)
  const next = { ...profile, id: 'second-account', name: 'Second', partition: 'persist:second-account' }
  f.profiles.push(next)
  assert.equal(f.registry.list().length, 1, 'registration alone must not synthesize a Space')
  const second = f.attach(next, { ...input, sourceWorkspaceName: 'Second work' }, true)
  assert.equal(second, next.id)
  assert.equal(f.registry.spaceForSession(next.id, 'imported-startup-window')?.id, second)
  f.attach(next, { ...input, sourceWorkspaceName: 'Renamed' }, true)
  assert.deepEqual(f.registry.list().map(space => [space.id, space.name]), [[profile.id, 'Work'], [next.id, 'Renamed']])
})

test('a later Space containing only empty folders is archived and persisted through native session conversion', () => {
  const empty: ImportBrowserProfileInput = { ...input, sourceBrowser: 'dia', pendingImportedTabsSnapshot: {
    version: 1, tabs: [], activeTabIndex: null, groups: [
      { id: 'empty', name: 'Empty folder', collapsed: true, createdAt: 1, tabIndexes: [] },
    ],
  } }
  const f = fixture({ input: empty })
  f.run()
  assert.equal(f.native()?.windows.length, 2)
  assert.equal(f.native()?.windows[1].tabs.length, 0)
  assert.equal(f.native()?.windows[1].groups[0].preserveWhenEmpty, true)
  const failed = fixture({ input: empty, archive: false })
  assert.throws(failed.run, /archive could not be saved/)
  assert.deepEqual(failed.native(), failed.before)
  assert.equal(failed.registry.list().length, 1)
})

test('imported Space order follows the source without reordering unrelated Spaces', () => {
  const f = fixture()
  const existing = f.registry.list()[0]
  const first = f.registry.create({ profileId: profile.id, name: 'First imported', color: existing.color })
  const unrelated = f.registry.create({ profileId: profile.id, name: 'Existing unrelated', color: existing.color })
  const second = f.registry.create({ profileId: profile.id, name: 'Second imported', color: existing.color })
  f.order([second.id, first.id])
  assert.deepEqual(f.registry.list().map(space => space.id), [existing.id, unrelated.id, second.id, first.id])
})

test('space attachment preserves existing native windows and selected session in the same account', () => {
  const f = fixture()
  f.run()
  assert.equal(f.native()?.windows.length, 2)
  assert.deepEqual(f.native()?.windows[0], f.before.windows[0])
  assert.equal(f.native()?.lastActiveWindowId, 'existing')
  assert.equal(f.registry.spaceForSession(profile.id, f.native()?.windows[1].id)?.name, 'Work')
  assert.ok(f.registry.list().every(space => space.profileId === 'account'))
})

test('archive failure leaves the prior session and catalog intact', () => {
  const f = fixture({ archive: false })
  assert.throws(f.run, /archive could not be saved/)
  assert.deepEqual(f.native(), f.before)
  assert.equal(f.registry.list().length, 1)
})

test('an unverified native write restores the old session before removing the failed space', () => {
  const f = fixture({ writes: [{ ok: false, apply: true }, { ok: true, apply: true }] })
  assert.throws(f.run, /previous session was restored/)
  assert.deepEqual(f.native(), f.before)
  assert.equal(f.registry.list().length, 1)
})

test('failed rollback retains the recovery space instead of hiding accepted native tabs', () => {
  const f = fixture({ writes: [{ ok: false, apply: true }, { ok: false, apply: false }] })
  assert.throws(f.run, /retained for recovery/)
  assert.equal(f.native()?.windows.length, 2)
  assert.equal(f.registry.list().length, 2)
})
