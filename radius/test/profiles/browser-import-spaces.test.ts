import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { SpaceRegistry } from '../../src/main/features/profiles/registry/space-registry'
import * as startup from '../../src/shared/profiles/imported-tabs-startup'
import * as importedSession from '../../src/shared/profiles/imported-tabs-session'
import { mapArcImportPresentation } from '../../src/main/features/profiles/import/arc-import-presentation'
import type { BrowserShellProfileRecord, ImportBrowserProfileInput } from '../../src/shared/profiles/contracts'
import type { BrowserShellProfileTabSessionSnapshot } from '../../src/shared/tabs/tab-session'
import type { attachImportedSpace, orderImportedSpaces } from '../../src/main/features/profiles/import/browser-import-spaces'

const profile: BrowserShellProfileRecord = { id: 'account', name: 'Account', avatar: '', partition: 'persist:account', createdAtMs: 1 }
const input: ImportBrowserProfileInput = { sourceBrowser: 'arc', sourceProfilePath: '/synthetic/Arc/Default',
  sourceWorkspaceId: 'space-b', sourceWorkspaceName: 'Work',
  pendingImportedTabsSnapshot: { version: 1, tabs: [{ url: 'https://example.test/' }], groups: [], activeTabIndex: 0 },
}

function fixture(options: { archive?: boolean; writes?: Array<{ ok: boolean; apply: boolean }> } = {}) {
  let nextId = 0
  const registry = new SpaceRegistry({ profiles: () => [profile], load: () => null, save() {}, uuid: () => `new-space-${++nextId}` })
  const before: BrowserShellProfileTabSessionSnapshot = { version: 3, windows: [{
    id: 'existing', updatedAt: 1, tabs: [{ id: 'existing-tab', url: 'https://before.test/' }], groups: [], activeTabId: 'existing-tab',
  }], lastActiveWindowId: 'existing' }
  let native: BrowserShellProfileTabSessionSnapshot | null = structuredClone(before)
  let writes = 0
  const source = readFileSync(new URL('../../src/main/features/profiles/import/browser-import-spaces.ts', import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const dependencies: Record<string, unknown> = {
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
    './imported-tabs-archive-store': { writeImportedTabsArchive: () => options.archive !== false },
    './arc-import-presentation': { mapArcImportPresentation },
  }
  const exports = {} as { attachImportedSpace: typeof attachImportedSpace; orderImportedSpaces: typeof orderImportedSpaces }
  runInNewContext(code, { exports, require: (name: string) => { assert.ok(name in dependencies, name); return dependencies[name] } })
  return { registry, before, native: () => native, run: () => exports.attachImportedSpace(profile, input, false), order: exports.orderImportedSpaces }
}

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
