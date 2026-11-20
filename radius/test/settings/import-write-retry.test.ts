import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import ts from 'typescript'
import { ImportProgress } from '../../src/main/features/settings/import-data/progress'
import type { ImportFlowDependencies, ImportJob } from '../../src/main/features/settings/import-data/flow'
import type { ImportBatch } from '../../src/main/features/settings/import-data/models'

const require = createRequire(import.meta.url)
function load<T>(name: string, dependencies: Record<string, unknown>): T {
  const path = resolve(import.meta.dirname, '../../src/main/features/settings/import-data', `${name}.ts`)
  const output = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const module = { exports: {} }
  runInNewContext(output, { module, exports: module.exports, Buffer, setImmediate, setTimeout, clearTimeout, performance,
    require(id: string) {
      if (Object.hasOwn(dependencies, id)) return dependencies[id]
      if (id.startsWith('node:')) return require(id)
      return {}
    },
  }, { filename: path })
  return module.exports as T
}
const bookmarkBatch: ImportBatch = { kind: 'bookmarks', entries: [
  { title: 'Empty folder', children: [] },
  { title: 'Research', children: [{ title: 'Example', url: 'https://example.invalid' }] },
] }
const writerDependencies = { electron: { app: { on() {}, removeListener() {} } } }
function writerFor(session: object) {
  const { ChromiumDestinationWriter } = load<typeof import('../../src/main/features/settings/import-data/writer')>('writer', writerDependencies)
  return new ChromiumDestinationWriter(session as Electron.Session)
}

test('empty bookmark folders are reported without offering a duplicate-producing retry', async () => {
  let calls = 0
  const writer = writerFor({ async importBookmarks(entries: unknown, options: unknown) {
    calls++
    assert.equal(entries, bookmarkBatch.entries)
    assert.equal(options, undefined, 'do not imply the native writer honors conflictPolicy')
    return { success: true, counts: { bookmarkUrls: 1 }, warnings: [], skipped: [{ reason: 'empty-node', count: 1 }] }
  } })
  const progress = new ImportProgress()
  const run = () => progress.stage('bookmarks', async () => ({ label: 'Bookmarks', ...await writer.write(bookmarkBatch) }))
  assert.equal(await run(), true)
  assert.equal(await run(), true)
  assert.equal(calls, 1)
  const outcome = progress.result('Import')
  assert.equal(outcome.count, 1)
  assert.equal(outcome.skipped, 1)
  assert.equal(outcome.warnings.length, 0)
  assert.match(outcome.notes!.join(' '), /empty bookmark folders/)
  assert.equal(outcome.retryable, false)
})

for (const failure of ['partial', 'rejection', 'synchronous-throw'] as const) {
  test(`bookmark ${failure} is not replayed while another store resumes`, async () => {
    let bookmarks = 0, passwords = 0
    const writer = writerFor({ importBookmarks() {
      bookmarks++
      if (failure === 'synchronous-throw') throw new Error('Native transport closed after a write')
      if (failure === 'rejection') return Promise.reject(new Error('Native store interrupted'))
      return Promise.resolve({ success: false, counts: { bookmarks: 1 }, warnings: ['Partial write'], skipped: [] })
    } })
    const progress = new ImportProgress()
    const run = async () => {
      await progress.stage('bookmarks', async () => ({ label: 'Bookmarks', ...await writer.write(bookmarkBatch) }))
      await progress.stage('passwords', async () => ({ label: 'Passwords', count: ++passwords === 1 ? 0 : 1,
        warnings: passwords === 1 ? ['Try again'] : [] }))
    }
    await run()
    assert.equal(progress.result('Import').retryable, true)
    await run()
    assert.equal(bookmarks, 1)
    assert.equal(passwords, 2)
    assert.equal(progress.result('Import').retryable, false)
    assert.equal(progress.result('Import').count, failure === 'partial' ? 2 : 1)
  })
}

test('failure before calling a missing native bookmark API remains safe to retry', async () => {
  const session: { importBookmarks?: () => Promise<object> } = {}
  const writer = writerFor(session)
  const progress = new ImportProgress()
  const run = () => progress.stage('bookmarks', async () => ({ label: 'Bookmarks', ...await writer.write(bookmarkBatch) }))
  assert.equal(await run(), false)
  assert.equal(progress.result('Import').retryable, true)
  session.importBookmarks = async () => ({ success: true, counts: { bookmarks: 1 } })
  assert.equal(await run(), true)
  assert.equal(progress.result('Import').count, 1)
})

function fileRuntime() {
  let profiles = 0, bookmarkCalls = 0, passwordCalls = 0
  const paths: string[] = [], partitions: string[] = []
  const source = Buffer.from('synthetic selected export')
  const native = {
    async importBookmarks() {
      bookmarkCalls++
      return { success: false, counts: { bookmarkUrls: 1 }, warnings: ['Partial native bookmark write'] }
    },
    async importPasswords() {
      passwordCalls++
      return { success: passwordCalls > 1, counts: { passwords: passwordCalls > 1 ? 1 : 0 }, warnings: passwordCalls === 1 ? ['Permission denied'] : [] }
    },
  }
  const spaces = load<typeof import('../../src/main/features/settings/import-data/space-writer')>('space-writer', {
    '@main/features/profiles/import/create-or-import-profile': { createProfile({ name }: { name: string }) {
      const id = `profile-${++profiles}`
      return { id, name, partition: `persist:${id}`, avatar: '', createdAtMs: 1 }
    } },
    '@main/features/profiles/import/browser-import-orchestrator': { runBrowserImport() { assert.fail('File import must not run live-browser import') } },
    '@main/features/profiles/registry/profile-registry': { getProfileRegistry() { assert.fail('Empty profilePath is not a reusable source identity') } },
  })
  const writer = load<typeof import('../../src/main/features/settings/import-data/writer')>('writer', {})
  const runtime = load<{ getSettingsImportFlow(): { deps: ImportFlowDependencies } }>('runtime', {
    './flow': { SettingsImportFlow: class { constructor(readonly deps: ImportFlowDependencies) {} } },
    './progress': { ImportProgress }, './space-writer': spaces, './writer': writer,
    './context': { ImportContext: class { async dispose() {} } },
    './safari': { parseSafariArchive(bytes: Buffer) { assert.ok(bytes.equals(source)); return [bookmarkBatch, { kind: 'passwords', entries: [{}] }] } },
    './file-parsers': { parseBookmarkFile: () => bookmarkBatch.entries },
    '@shared/settings/import-data': { importSourceName: (name: string) => name },
    '@main/features/profiles/registry/profile-registry': { getProfileRegistry: () => ({ getProfile: () => ({ partition: 'persist:existing' }) }) },
    electron: { session: { fromPartition(partition: string) { partitions.push(partition); return native } } },
    'node:fs/promises': {
      async stat(path: string) { paths.push(path); return { isFile: () => true, size: source.length } },
      async readFile(path: string, encoding?: string) { paths.push(path); return encoding ? 'synthetic bookmarks' : Buffer.from(source) },
    },
  })
  return { deps: runtime.getSettingsImportFlow().deps, paths, partitions,
    profiles: () => profiles, bookmarks: () => bookmarkCalls, passwords: () => passwordCalls }
}

test('Safari archive creates an empty destination, reads only the chosen archive, and resumes without duplicating bookmarks or profiles', async () => {
  const f = fileRuntime()
  const job: ImportJob = { id: 'safari-archive', kind: 'browser', file: '/synthetic/export.zip',
    candidate: { id: 'file', name: 'Safari', source: 'safari', profilePath: '' }, destination: 'new', includeOpenTabs: true }
  f.deps.begin!()
  try {
    const first = await f.deps.import(job)
    assert.equal(first.count, 1)
    assert.equal(first.retryable, true)
    const retry = await f.deps.import(job)
    assert.equal(retry.count, 2)
    assert.equal(retry.retryable, false)
    assert.equal(f.profiles(), 1)
    assert.equal(f.bookmarks(), 1)
    assert.equal(f.passwords(), 2)
    assert.ok(f.paths.length > 0 && f.paths.every(path => path === job.file))
    assert.deepEqual(f.partitions, ['persist:profile-1', 'persist:profile-1'])
    await f.deps.import({ ...job, id: 'separate-export', file: '/synthetic/other.zip' })
    assert.equal(f.profiles(), 2, 'another archive must not reuse an empty source path')
  } finally { await f.deps.end!() }
})

test('standalone bookmark file imports retain a terminal partial stage on retry', async () => {
  const f = fileRuntime()
  const job: ImportJob = { id: 'bookmarks', kind: 'bookmarks', file: '/synthetic/bookmarks.html',
    candidate: { id: 'file', name: 'Bookmarks', source: 'bookmark-file', profilePath: '' }, destination: 'existing', includeOpenTabs: true }
  f.deps.begin!()
  try {
    for (let i = 0; i < 2; i++) {
      const result = await f.deps.import(job)
      assert.equal(result.count, 1)
      assert.equal(result.retryable, false)
    }
    assert.equal(f.bookmarks(), 1)
    assert.equal(f.profiles(), 0)
  } finally { await f.deps.end!() }
})

function cookieSession(reject: (name: string) => boolean = () => false) {
  return { cookies: {
    async set(details: { name: string }) { if (reject(details.name)) throw new Error('Failed to parse cookie') },
    async flushStore() {},
  } }
}
const cookie = (name: string) => ({ url: 'https://example.invalid/', name, value: 'source', path: '/' })

test('refused cookies are a terminal partial result; an unfinished save can be retried', async () => {
  const partial = await writerFor(cookieSession(name => name === 'bad')).write({ kind: 'cookies', entries: [cookie('good'), cookie('bad')] } as ImportBatch)
  assert.equal(partial.count, 1)
  assert.equal(partial.skipped, 1)
  assert.equal(partial.warnings.join('|'), 'Some sign-ins were rejected by the browser.')
  assert.equal(partial.retryable, false)
  const unsaved = cookieSession()
  unsaved.cookies.flushStore = async () => { throw new Error('disk') }
  const retry = await writerFor(unsaved).write({ kind: 'cookies', entries: [cookie('good')] } as ImportBatch)
  assert.equal(retry.retryable, undefined)
  assert.match(retry.warnings.join(' '), /Try again/)
})
