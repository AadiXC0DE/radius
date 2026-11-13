import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
function fixture() {
  let saved = {}, reject = false, diskFull = false
  const makeSession = (directory) => ({ prefs: { defaultDirectory: directory, promptForDownload: true },
    getDownloadPrefs() { return { ...this.prefs } },
    setDownloadPrefs(patch) { if (reject && patch.defaultDirectory === '/new') return false; Object.assign(this.prefs, patch); return true },
  })
  const first = makeSession('/first'), second = makeSession('/second')
  const profiles = [{ id: 'one', partition: 'one' }, { id: 'two', partition: 'two' }]
  const exports = {}
  const mocks = {
    electron: { app: { getPath: () => '/Downloads' }, session: { defaultSession: first, fromPartition: id => id === 'one' ? first : second } },
    'node:fs': { statSync: () => ({ isDirectory: () => true }), accessSync() {}, constants: { W_OK: 2 } },
    'node:path': path,
    '@main/features/profiles/registry/profile-registry': { getProfileRegistry: () => ({ listProfiles: () => profiles, getDefaultProfileId: () => 'one', getProfile: id => profiles.find(p => p.id === id) }) },
    './settings-preferences-store': { getNativeSettingsPreferenceOverrides: () => saved, updateNativeSettingsPreferences: updates => { if (diskFull) throw new Error('disk full'); Object.assign(saved, updates) } },
  }
  const source = readFileSync(new URL('../../src/main/features/settings/general-download-settings.ts', import.meta.url), 'utf8')
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require: id => { assert.ok(id in mocks, id); return mocks[id] } })
  return { api: exports, first, second, saved: () => saved, reject: () => { reject = true }, diskFull: () => { diskFull = true } }
}
test('General changes every Profile and persists defaults for future sessions', () => {
  const f = fixture()
  f.api.setGeneralDownloadSettings({ defaultDirectory: '/new', promptForDownload: false })
  assert.equal(f.first.prefs.defaultDirectory, '/new')
  assert.equal(f.second.prefs.promptForDownload, false)
  assert.equal(f.saved().defaultDownloadDirectory, '/new')
  let applied
  f.api.applyGeneralDownloadSettings({ setDownloadPrefs(patch) { applied = patch; return true } })
  assert.equal(applied.defaultDirectory, '/new')
  assert.equal(applied.promptForDownload, false)
})
test('managed preference rejection or persistence failure restores native preferences', () => {
  for (const failure of ['reject', 'diskFull']) {
    const f = fixture(); f[failure]()
    assert.throws(() => f.api.setGeneralDownloadSettings({ defaultDirectory: '/new' }))
    assert.equal(f.first.prefs.defaultDirectory, '/first')
    assert.equal(f.second.prefs.defaultDirectory, '/second')
    assert.deepEqual(f.saved(), {})
  }
})
test('startup preserves imported Chromium choices until General has an explicit override', () => {
  const f = fixture()
  f.api.applyGeneralDownloadSettings({ setDownloadPrefs() { assert.fail('no user override') } })
  assert.equal(f.api.defaultDownloadDirectory('two'), '/second')
})
