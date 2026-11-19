import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { ApplePasswordImportService } from '../../src/main/features/nux/apple-password-import-service'

test('Apple import cannot collect a file or confirm a write without a canonical backend', () => {
  const service = new ApplePasswordImportService()
  const before = service.snapshot()
  for (let attempt = 0; attempt < 3; attempt++) {
    assert.deepEqual(service.chooseFile(), { outcome: 'unavailable', reason: 'canonical-import-unavailable' })
    assert.deepEqual(service.confirmImport(), { outcome: 'unavailable', reason: 'canonical-import-unavailable' })
    assert.deepEqual(service.snapshot(), before)
  }
  assert.equal(before.destination, 'radius-library')
  assert.equal(before.canChooseFile, false)
  assert.equal(before.canConfirmImport, false)
  assert.equal('importedCount' in before, false, 'Never report a fabricated import result')
})

test('service snapshots cannot be mutated to enable import or attach plaintext', () => {
  const service = new ApplePasswordImportService()
  Object.assign(service.snapshot(), { state: 'ready', canChooseFile: true, password: 'SYNTHETIC_SECRET' })
  assert.equal(service.snapshot().state, 'unavailable')
  assert.doesNotMatch(JSON.stringify(service.snapshot()), /SYNTHETIC_SECRET/)
})

test('the .34 installed declaration is profile-store import, not a canonical API', () => {
  // Read only package code/declarations. Never start Electron or inspect user data.
  const require = createRequire(import.meta.url)
  const root = dirname(require.resolve('@sandbox-technologies/electron/package.json'))
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }
  assert.equal(manifest.version, '44.2.0-sandbox.2.0.34', 'Re-audit the importer gate when changing the engine')
  const declarations = readFileSync(join(root, 'electron.d.ts'), 'utf8')
  assert.match(declarations, /Imports converted passwords into the session password store/)
  assert.match(declarations, /importPasswords\(entries: ImportedPassword\[\]/)
  assert.doesNotMatch(declarations, /getCredentialLibraryState|migratePasswordsToCredentialLibrary|listCredentialLibrary/)
})

test('the unavailable adapter has no runtime I/O or credential implementation dependency', () => {
  const require = createRequire(import.meta.url)
  const ts: typeof import('typescript') = require('typescript')
  const source = readFileSync(new URL('../../src/main/features/nux/apple-password-import-service.ts', import.meta.url), 'utf8')
  const emitted = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  assert.doesNotMatch(emitted, /require\(/)
  assert.doesNotMatch(emitted, /\.importPasswords\(|showOpenDialog\(|readFile\(|console\./)
})
