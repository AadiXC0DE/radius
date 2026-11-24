import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import test from 'node:test'

// Runs the real Safe Storage lookup with a fake `security` CLI, so no
// Keychain is touched. Dia's encrypted-tab reader and the secret importer both
// call this module; one shared cache means one Keychain prompt per browser.

const require = createRequire(import.meta.url)
const ts: typeof import('typescript') = require('typescript')
const root = resolve(import.meta.dirname, '../..')

type Module = typeof import('../../src/main/features/profiles/import/chromium-safe-storage')

function fixture(keychain: Record<string, string>) {
  const lookups: string[] = []
  const lookup = (args: string[]) => {
    const service = args[args.indexOf('-s') + 1] ?? ''
    lookups.push(service)
    if (!(service in keychain)) throw new Error(`no item for ${service}`)
    return keychain[service]
  }
  const childProcess = {
    execFileSync: (_command: string, args: string[]) => lookup(args),
    execFile: (_command: string, args: string[], callback: (error: unknown, value?: unknown) => void) => {
      try { callback(null, { stdout: lookup(args) }) } catch (error) { callback(error) }
    },
  }
  const output = ts.transpileModule(
    readFileSync(resolve(root, 'src/main/features/profiles/import/chromium-safe-storage.ts'), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText
  const module = { exports: {} as Module }
  runInNewContext(output, {
    module, exports: module.exports,
    require(id: string) {
      if (id === 'node:child_process') return childProcess
      if (id === 'node:util') return require('node:util')
      throw new Error(`Uninjected dependency: ${id}`)
    },
  }, { filename: 'chromium-safe-storage.ts' })
  return { safeStorage: module.exports, lookups, keychain }
}

test('Safe Storage is read from Keychain once per browser and shared by sync and async callers', async () => {
  const f = fixture({ 'Dia Safe Storage': 'dia-secret\n', 'Chrome Safe Storage': 'chrome-secret' })

  assert.equal(await f.safeStorage.getChromiumSafeStoragePassword('dia'), 'dia-secret')
  assert.equal(f.safeStorage.getChromiumSafeStoragePasswordSync('dia'), 'dia-secret')
  assert.equal(await f.safeStorage.getChromiumSafeStoragePassword('dia'), 'dia-secret')
  assert.deepEqual(f.lookups, ['Dia Safe Storage'])

  assert.equal(f.safeStorage.getChromiumSafeStoragePasswordSync('chrome'), 'chrome-secret')
  assert.deepEqual(f.lookups, ['Dia Safe Storage', 'Chrome Safe Storage'], 'each browser keeps its own key')
})

test('Dia falls back through its known Keychain service names in order', async () => {
  const f = fixture({ 'The Browser Company Dia Safe Storage': 'tbc-secret' })
  assert.equal(await f.safeStorage.getChromiumSafeStoragePassword('dia'), 'tbc-secret')
  assert.deepEqual(f.lookups, ['Dia Safe Storage', 'Dia Browser Safe Storage', 'The Browser Company Dia Safe Storage'])
})

test('a failed or empty lookup is not cached, so a later attempt can still succeed', async () => {
  const f = fixture({ 'Arc Safe Storage': '   ' })
  await assert.rejects(f.safeStorage.getChromiumSafeStoragePassword('arc'), /Could not retrieve arc Safe Storage password/)
  assert.throws(() => f.safeStorage.getChromiumSafeStoragePasswordSync('brave'), /Could not retrieve brave/)

  f.keychain['Arc Safe Storage'] = 'arc-secret'
  assert.equal(await f.safeStorage.getChromiumSafeStoragePassword('arc'), 'arc-secret')
})

test('sources without a Chromium Safe Storage key never query Keychain', async () => {
  const f = fixture({})
  await assert.rejects(f.safeStorage.getChromiumSafeStoragePassword('safari'))
  assert.deepEqual(f.lookups, [])
})
