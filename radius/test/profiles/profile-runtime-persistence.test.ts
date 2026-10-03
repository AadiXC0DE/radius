import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import type { ProfileRegistry } from '../../src/main/features/profiles/registry/profile-registry'
import type { ProfileStoreData } from '../../src/main/features/profiles/registry/types'

test('markOpened persists runtime metadata without synchronizing profile preferences', () => {
  const source = readFileSync(new URL('../../src/main/features/profiles/registry/profile-registry.ts', import.meta.url), 'utf8')
  const executable = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const runtime: ProfileStoreData[] = []
  let preferenceWrites = 0
  const data: ProfileStoreData = { version: 1, defaultProfileId: 'work', profiles: [
    { id: 'work', name: 'Old cached name', avatar: '', partition: 'persist:work', createdAtMs: 1 },
    { id: 'personal', name: 'Personal', avatar: '', partition: 'persist:personal', createdAtMs: 2 },
  ] }
  const exports = {} as { createProfileRegistry: () => ProfileRegistry }
  vm.runInNewContext(executable, { exports, require: (name: string) => {
    if (name === './profile-store') return {
      loadProfiles: () => structuredClone(data),
      saveProfiles: () => { preferenceWrites++ },
      saveProfileRuntimeState: (value: ProfileStoreData) => runtime.push(structuredClone(value)),
    }
    if (name.endsWith('/profile-config')) return {
      configuredProfile: (profile: object) => ({ ...profile, name: 'Current config name' }),
      configuredDefaultProfile: () => 'work',
    }
    return { isProfileColorId: () => true }
  } })
  const registry = exports.createProfileRegistry()
  assert.equal(registry.markOpened('work', 123)?.name, 'Current config name')
  assert.equal(runtime.length, 1)
  assert.equal(runtime[0]?.profiles[0]?.lastOpenedAtMs, 123)
  assert.equal(runtime[0]?.profiles[1]?.lastOpenedAtMs, undefined)
  assert.equal(preferenceWrites, 0)
  assert.equal(registry.markOpened('missing', 456), null)
  registry.markOpened('work', 123)
  assert.equal(runtime.length, 1, 'unchanged metadata needs no write')
  registry.renameProfile('work', 'New name')
  assert.equal(preferenceWrites, 1, 'actual preference edits retain the normal save path')
})
