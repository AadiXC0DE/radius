import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

import type { importBrowserSecretsToProfile } from '../../src/main/features/profiles/import/browser-secret-import.ts'

// Runs the real importBrowserSecretsToProfile with a fake source reader and
// destination writer (same loading approach as browser-secret-import.test.ts).

const code = ts.transpileModule(
  readFileSync(new URL('../../src/main/features/profiles/import/browser-secret-import.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } },
).outputText

type Surface = 'cookies' | 'passwords' | 'cards'

function harness(failing: Surface[]) {
  const reads: Surface[] = []
  const written: unknown[] = []
  const lifecycle: string[] = []
  class ImportContext { async dispose() { lifecycle.push('context-disposed') } }
  class ChromiumImportReader {
    async read(surface: Surface) {
      reads.push(surface)
      if (failing.includes(surface)) throw new Error(`synthetic ${surface} keychain failure`)
      return { batch: { surface, items: [1, 2] }, skipped: 0 }
    }
  }
  class ChromiumDestinationWriter {
    async write(batch: unknown) { written.push(batch); return { count: 2, skipped: 0, warnings: [] } }
    async close() { lifecycle.push('writer-closed') }
  }
  const dependencies: Record<string, unknown> = {
    '@shared/profiles/import-sources': { isChromiumImportSource: (source: string) => source !== 'safari' && source !== 'firefox' },
    '@main/features/settings/import-data/context': { ImportContext },
    '@main/features/settings/import-data/chromium-reader': { ChromiumImportReader },
    '@main/features/settings/import-data/writer': { ChromiumDestinationWriter },
    'node:fs': { existsSync: () => true },
    'node:path': path,
    electron: { app: {}, session: { fromPartition: () => ({}) } },
    '@inspector/profile-extractor': {},
    './chromium-secret-codec': {},
    './chromium-safe-storage': {},
    './browser-sqlite': {},
  }
  const exports = {} as { importBrowserSecretsToProfile: typeof importBrowserSecretsToProfile }
  runInNewContext(code, {
    exports, Buffer, URL, Error, Date, setTimeout, clearTimeout,
    require: (name: string) => {
      assert.ok(name in dependencies, `Unexpected dependency: ${name}`)
      return dependencies[name]
    },
  })
  const run = (stores: { cookies?: boolean; passwords?: boolean; creditCards?: boolean }, allowKeychainPrompt?: boolean) =>
    exports.importBrowserSecretsToProfile({
      sourceBrowser: 'chrome',
      sourceProfilePath: '/synthetic/Default',
      profile: { partition: 'synthetic' } as Parameters<typeof importBrowserSecretsToProfile>[0]['profile'],
      stores,
      ...(allowKeychainPrompt === undefined ? {} : { allowKeychainPrompt }),
    })
  return { run, reads, written, lifecycle }
}

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value))

test('a protected store that cannot be read only loses that store; the other selected stores still import', async () => {
  const h = harness(['passwords'])
  const result = plain(await h.run({ cookies: true, passwords: true, creditCards: true }))

  assert.deepEqual(h.reads, ['cookies', 'passwords', 'cards'])
  assert.deepEqual(result.imported, ['cookies', 'creditCards'])
  assert.equal(result.counts.cookies, 2)
  assert.equal(result.counts.creditCards, 2)
  assert.equal(result.counts.passwords, undefined)
  assert.deepEqual(result.warnings, ['Couldn’t import passwords. Allow access to the source browser and try again.'])
})

test('only the stores the user selected are read', async () => {
  const h = harness([])
  await h.run({ cookies: false, passwords: true })
  assert.deepEqual(h.reads, ['passwords'])
})

test('the destination writer and the flow-owned import context are released even when every store fails', async () => {
  const h = harness(['cookies', 'passwords', 'cards'])
  const result = plain(await h.run({ cookies: true, passwords: true, creditCards: true }))
  assert.deepEqual(result.imported, [])
  assert.equal(result.warnings.length, 3)
  assert.deepEqual(h.lifecycle, ['writer-closed', 'context-disposed'])
})

test('without Bring In consent no protected store is read', async () => {
  const h = harness([])
  const result = plain(await h.run({ cookies: true, passwords: true }, false))
  assert.deepEqual(h.reads, [])
  assert.deepEqual(result.warnings, ['Confirm Bring In to unlock the selected browser data.'])
})
