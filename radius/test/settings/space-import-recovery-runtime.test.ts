import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test, { type TestContext } from 'node:test'
import ts from 'typescript'
import * as catalog from '../../src/main/features/settings/import-data/space-catalog-transaction'
import * as journal from '../../src/main/features/settings/import-data/space-import-journal'
import * as reconciliation from '../../src/main/features/settings/import-data/space-import-reconciliation'
import * as sourceKinds from '../../src/shared/profiles/import-sources'
import * as conversion from '../../src/shared/profiles/imported-tabs-session'
import * as plan from '../../src/main/features/settings/import-data/plan'
import { ImportContext } from '../../src/main/features/settings/import-data/context'
import { acknowledgeSpaceImportRecovery } from '../../src/main/features/settings/import-data/space-import-startup'
import { imported, openFixture, profile } from './fixtures/space-import-journal-fixture'
import type { ImportJob } from '../../src/main/features/settings/import-data/flow'

const require = createRequire(import.meta.url)
function load<T>(path: string, dependencies: Record<string, unknown>): T {
  const output = ts.transpileModule(readFileSync(resolve(import.meta.dirname, '../..', path), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const module = { exports: {} }
  runInNewContext(output, { module, exports: module.exports, Buffer, console,
    require(id: string) {
      if (Object.hasOwn(dependencies, id)) return dependencies[id]
      if (id.startsWith('node:')) return require(id)
      return {} // Unused source adapters must never be reached by these fixtures.
    },
  }, { filename: path })
  return module.exports as T
}
function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'radius-space-runtime-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const f = openFixture(root)
  const freshModules = (overrides: Record<string, unknown> = {}) => {
    const disk = openFixture(root)
    let profileCreations = 0, sourceReads = 0
    const deps = {
      electron: { app: { getPath: () => root } },
      '@main/features/profiles/registry/profile-registry': { getProfileRegistry: () => ({ listProfiles: () => [profile] }) },
      '@main/features/profiles/registry/space-store': { getSpaceRegistry: () => disk.registry },
      '@main/features/tabs/tab-session-store': { readTabSessionProfile: disk.readSession, writeTabSessionProfileSnapshot: disk.deps.writeSession },
      './space-catalog-transaction': catalog, './space-import-journal': journal, './space-import-reconciliation': reconciliation,
    }
    const recovery = load<typeof import('../../src/main/features/settings/import-data/space-import-recovery')>(
      'src/main/features/settings/import-data/space-import-recovery.ts', deps)
    const writer = load<typeof import('../../src/main/features/settings/import-data/space-writer')>(
      'src/main/features/settings/import-data/space-writer.ts', {
        ...deps, './space-import-recovery': recovery,
        '@shared/profiles/import-sources': sourceKinds,
        '@shared/profiles/imported-tabs-session': conversion,
        './plan': plan,
        './chromium-reader': { ChromiumImportReader: class { constructor() { sourceReads++; throw new Error('Must not reread cookies') } } },
        '@main/features/profiles/import/browser-import-orchestrator': { runBrowserImport() { profileCreations++; throw new Error('Must not duplicate Profile') } },
        '@main/features/profiles/import/lib/source-favicon-maps': { createSourceFaviconLookup: () => ({}), faviconForImportedTab: () => undefined },
        '@main/features/profiles/import/chromium-session-import': { readChromiumLastTabsSnapshot() { sourceReads++; throw new Error('Must use supplied source snapshot') } },
        ...overrides,
      })
    const context = new ImportContext(async () => { sourceReads++; throw new Error('Must not unlock a real source') })
    const candidate = imported()[0].candidate
    const job: ImportJob = { id: 'fresh-job', kind: 'tabs', candidate: { ...candidate, data: {
      pendingImportedTabsSnapshot: { version: 1, tabs: [{ url: 'https://synthetic.invalid', pinned: true }], groups: [], activeTabIndex: 0 },
    } }, destination: 'new', includeOpenTabs: true }
    return { disk, recovery, writer, context, job, profileCreations: () => profileCreations, sourceReads: () => sourceReads }
  }
  return { f, freshModules }
}

test('real Settings writer recovers an interrupted native success before Profile lookup and deduplicates a new job', async t => {
  const { f, freshModules } = setup(t)
  assert.throws(() => f.run(point => { if (point === 'native-confirmed') throw new Error('crash') }))
  const runtime = freshModules()
  const selected = await runtime.writer.ensureImportedProfile(runtime.job)
  assert.equal(selected.id, profile.id)
  assert.equal(runtime.disk.journal.entries()[0].phase, 'committed')
  const signIns = await runtime.writer.importSpaceProfileSession(runtime.job, runtime.context)
  assert.equal(signIns.count, 0, 'restart must not overwrite current sign-ins with source cookies again')
  const result = await runtime.writer.writeImportedSpaces(runtime.job, runtime.context)
  assert.equal(result.count, 1)
  assert.equal(runtime.disk.writes(), 0)
  assert.equal(runtime.profileCreations(), 0)
  assert.equal(runtime.sourceReads(), 0)
})

test('real sign-in and tab entry points refuse uncertain recovery before source access', async t => {
  const { f, freshModules } = setup(t)
  f.mode('false-dirty')
  assert.throws(() => f.run())
  const runtime = freshModules()
  await assert.rejects(runtime.writer.importSpaceProfileSession(runtime.job, runtime.context), /recovery review/)
  await assert.rejects(runtime.writer.writeImportedSpaces(runtime.job, runtime.context), /recovery review/)
  assert.equal(runtime.sourceReads(), 0)
  assert.equal(runtime.profileCreations(), 0)
  assert.equal(runtime.disk.writes(), 0)
  assert.equal(runtime.recovery.recoverSettingsSpaceImports()[0].reason, 'native-uncertain')
})

test('bootstrap recovery executes safe catalog compensation without secret or native writes', t => {
  const { f, freshModules } = setup(t)
  assert.throws(() => f.run(point => { if (point === 'catalog-published') throw new Error('crash') }))
  const runtime = freshModules()
  assert.equal(runtime.recovery.recoverSettingsSpaceImports()[0].state, 'rolled-back')
  assert.equal(runtime.disk.catalog().spaces.length, 1)
  assert.equal(runtime.disk.writes(), 0)
  assert.equal(runtime.sourceReads(), 0)
})

test('invalid on-disk journal phases reach the startup decision without catalog compensation or import success', async t => {
  const { f, freshModules } = setup(t)
  assert.throws(() => f.run(point => { if (point === 'catalog-published') throw new Error('crash') }))
  const entry = f.journal.entries()[0]
  const before = f.catalog()
  for (const phase of [['prepared'], 'future-phase', null]) {
    journal.writeImportJournalAtomic(f.journal.path, { version: 1, entries: [{ ...entry, phase }] })
    const runtime = freshModules()
    let acknowledgments = 0
    assert.equal(await acknowledgeSpaceImportRecovery({
      recover: runtime.recovery.recoverSettingsSpaceImports,
      acknowledge: async issue => {
        acknowledgments++
        assert.equal(issue.reason, 'journal-unreadable')
        return false
      },
    }), false)
    assert.equal(acknowledgments, 1)
    assert.deepEqual(runtime.disk.catalog(), before)
    await assert.rejects(runtime.writer.ensureImportedProfile(runtime.job), /Invalid Space import journal/)
    assert.equal(runtime.profileCreations(), 0)
    assert.equal(runtime.sourceReads(), 0)
    assert.equal(runtime.disk.writes(), 0)
  }
})

test('a native write without durable acknowledgement reaches startup as unresolved, not successful', async t => {
  const { f, freshModules } = setup(t)
  f.mode('false-dirty')
  assert.throws(() => f.run(point => { if (point === 'native-written') throw new Error('crash') }))
  const runtime = freshModules()
  let acknowledgments = 0
  assert.equal(await acknowledgeSpaceImportRecovery({
    recover: runtime.recovery.recoverSettingsSpaceImports,
    acknowledge: async issue => {
      acknowledgments++
      assert.equal(issue.reason, 'recovery-needs-attention')
      assert.equal(issue.pendingCount, 1)
      return true
    },
  }), true)
  assert.equal(acknowledgments, 1)
  assert.equal(runtime.disk.journal.entries()[0].phase, 'writing-native', 'Continue is not an import completion receipt')
  await assert.rejects(runtime.writer.writeImportedSpaces(runtime.job, runtime.context), /recovery review/)
  assert.equal(runtime.disk.writes(), 0)
  assert.equal(runtime.sourceReads(), 0)
})

test('a sign-in retry owed from this run is replayed after its tabs were published', async t => {
  const { f, freshModules } = setup(t)
  let reads = 0
  const runtime = freshModules({
    electron: { session: { fromPartition: () => ({}) } },
    '@main/features/profiles/registry/profile-registry': { getProfileRegistry: () => ({ listProfiles: () => [
      { ...profile, importedFromBrowser: 'chrome', importedFrom: '/private/source/path' },
    ] }) },
    './chromium-reader': { ChromiumImportReader: class {
      async read() { reads++; return { batch: { kind: 'cookies', entries: [] }, skipped: 0 } }
    } },
    './writer': { ChromiumDestinationWriter: class {
      async write() { return reads === 1
        ? { count: 0, skipped: 2, warnings: ['The browser stopped responding while saving sign-ins. Try again.'] }
        : { count: 2, skipped: 0, warnings: [] } }
      async close() {}
    } },
  })
  const interrupted = await runtime.writer.importSpaceProfileSession(runtime.job, runtime.context)
  assert.equal(interrupted.warnings.length, 1)
  f.run() // Sign-ins no longer gate tabs: the Spaces are published while the retry is owed.
  assert.equal(runtime.disk.journal.entries()[0].phase, 'committed')
  const retried = await runtime.writer.importSpaceProfileSession(runtime.job, runtime.context)
  assert.equal(reads, 2, 'the retry reads the source again instead of reporting the destination as already imported')
  assert.equal(retried.count, 2)
  assert.equal(retried.warnings.length, 0)
  const later = freshModules()
  assert.equal((await later.writer.importSpaceProfileSession(later.job, later.context)).count, 0,
    'a later run still leaves an imported destination’s sign-ins alone')
})

test('unreadable source sign-ins are a terminal partial result', async t => {
  const { freshModules } = setup(t)
  const runtime = freshModules({
    electron: { session: { fromPartition: () => ({}) } },
    '@main/features/profiles/registry/profile-registry': { getProfileRegistry: () => ({ listProfiles: () => [
      { ...profile, importedFromBrowser: 'chrome', importedFrom: '/private/source/path' },
    ] }) },
    './chromium-reader': { ChromiumImportReader: class {
      async read() { return { batch: { kind: 'cookies', entries: [] }, skipped: 47 } }
    } },
    './writer': { ChromiumDestinationWriter: class {
      async write() { return { count: 0, skipped: 0, warnings: [] } }
      async close() {}
    } },
  })
  const result = await runtime.writer.importSpaceProfileSession(runtime.job, runtime.context)
  assert.equal(result.warnings.join('|'), '47 sign-in records could not be read.')
  assert.equal(result.retryable, false)
})
