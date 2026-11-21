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
import * as identity from '../../src/main/features/settings/import-data/import-identity'
import { dirname } from 'node:path'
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
    let profileCreations = 0, sourceReads = 0, cookieReads = 0
    const cookieDestinations: string[] = []
    const deps = {
      electron: { app: { getPath: () => root }, BrowserWindow: { getAllWindows: () => [] },
        session: { fromPartition: (partition: string) => { cookieDestinations.push(partition); return {} } } },
      '@main/features/profiles/registry/profile-registry': { getProfileRegistry: () => ({ listProfiles: () => [profile] }) },
      '@main/features/profiles/registry/space-store': { getSpaceRegistry: () => disk.registry },
      '@main/features/tabs/tab-session-store': { readTabSessionProfile: disk.readSession, writeTabSessionProfileSnapshot: disk.deps.writeSession,
        getTabSessionWindowId: () => null },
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
        './import-identity': identity,
        // A destination that already exists is topped up: its cookies are read
        // again, and the writer leaves every one this profile already has.
        './chromium-reader': { ChromiumImportReader: class {
          async read() { cookieReads++; return { batch: { kind: 'cookies', entries: [{ name: 'session' }] }, skipped: 0 } }
        } },
        './writer': { ChromiumDestinationWriter: class {
          async write() { return { count: 0, skipped: 0, warnings: [], notes: ['1 sign-ins were already here and were left as they are.'] } }
          async close() {}
        } },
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
    return { disk, recovery, writer, context, job, profileCreations: () => profileCreations, sourceReads: () => sourceReads,
      cookieReads: () => cookieReads, cookieDestinations }
  }
  return { f, freshModules }
}

test('real Settings writer recovers an interrupted native success before Profile lookup, then tops the destination up', async t => {
  const { f, freshModules } = setup(t)
  assert.throws(() => f.run(point => { if (point === 'native-confirmed') throw new Error('crash') }))
  const runtime = freshModules()
  const selected = await runtime.writer.ensureImportedProfile(runtime.job)
  assert.equal(selected.id, profile.id)
  assert.equal(runtime.disk.journal.entries()[0].phase, 'committed')
  const signIns = await runtime.writer.importSpaceProfileSession(runtime.job, runtime.context)
  assert.equal(signIns.count, 0, 'sign-ins this profile already has are never replaced by the source’s copy')
  assert.match(signIns.notes!.join(' '), /already here/)
  assert.equal(runtime.cookieReads(), 1)
  assert.deepEqual(runtime.cookieDestinations, [profile.partition], 'into the recorded destination, not a new profile')
  const result = await runtime.writer.writeImportedSpaces(runtime.job, runtime.context)
  assert.equal(result.count, 1)
  assert.match(result.notes.join(' '), /1 new tab was added to a Space that was already here/)
  assert.equal(runtime.disk.writes(), 1, 'only the tab the Space did not have yet')
  assert.equal(runtime.disk.catalog().spaces.length, 2, 'no second Space for the same source')
  assert.equal(runtime.disk.journal.entries().length, 1)
  assert.equal(runtime.profileCreations(), 0)
  assert.equal(runtime.sourceReads(), 0)
})

test('a source whose recorded destination Profile was deleted can be brought in again', async t => {
  const { f, freshModules } = setup(t)
  f.run()
  const deps = {
    electron: { app: { getPath: () => root(f) } },
    '@main/features/profiles/registry/profile-registry': { getProfileRegistry: () => ({ listProfiles: () => [{ ...profile, id: 'another-profile' }] }) },
    '@main/features/profiles/registry/space-store': { getSpaceRegistry: () => f.registry },
    '@main/features/tabs/tab-session-store': { readTabSessionProfile: f.readSession },
    './space-catalog-transaction': catalog, './space-import-journal': journal, './space-import-reconciliation': reconciliation,
  }
  const recovery = load<typeof import('../../src/main/features/settings/import-data/space-import-recovery')>(
    'src/main/features/settings/import-data/space-import-recovery.ts', deps)
  assert.equal(recovery.recordedSpaceImportProfile(freshModules().job.candidate), undefined,
    'previously: “The recorded import destination is missing or ambiguous”')
  assert.deepEqual(f.journal.entries(), [], 'the receipt for the deleted Profile is gone')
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

test('unreadable source sign-ins are a terminal partial result', async t => {
  const { freshModules } = setup(t)
  const runtime = freshModules({
    '@main/features/profiles/registry/profile-registry': { getProfileRegistry: () => ({ listProfiles: () => [
      { ...profile, importedFromBrowser: 'chrome', importedFrom: '/private/source/path' },
    ] }) },
    './chromium-reader': { ChromiumImportReader: class {
      async read() { return { batch: { kind: 'cookies', entries: [] }, skipped: 47 } }
    } },
  })
  const result = await runtime.writer.importSpaceProfileSession(runtime.job, runtime.context)
  assert.equal(result.warnings.join('|'), '47 sign-in records could not be read.')
  assert.equal(result.retryable, false)
})

function root(f: ReturnType<typeof openFixture>): string {
  return dirname(f.journal.path)
}
