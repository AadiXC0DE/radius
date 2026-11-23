import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { app, session } from 'electron'
import { readSavedDataMetadata } from '../../../src/main/features/settings/saved-data-reader'

const root = process.env.RADIUS_PASSWORD_BASELINE_DIR
const phase = process.env.RADIUS_PASSWORD_BASELINE_PHASE
if (!root || !['seed', 'restart'].includes(phase ?? '')) throw new Error('Isolated test arguments required')
const userData = join(resolve(root), 'user-data')
mkdirSync(userData, { recursive: true, mode: 0o700 })
app.setPath('userData', userData)
app.setPath('sessionData', userData)
app.setActivationPolicy('accessory')
app.commandLine.appendSwitch('use-mock-keychain')
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('disable-component-update')
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND')
app.on('window-all-closed', () => {})
let stage = 'ready'

async function run() {
  await app.whenReady()
  assert.equal(process.versions.electron, process.env.RADIUS_EXPECTED_ELECTRON_VERSION)
  assert.ok(app.commandLine.hasSwitch('use-mock-keychain'))
  const source = session.fromPartition('persist:synthetic-password-source')
  const other = session.fromPartition('persist:synthetic-password-other')
  source.setChromeWebUIEnabled(true)
  other.setChromeWebUIEnabled(true)
  if (phase === 'seed') {
    stage = 'prepare'
    const prepared = await source.preparePasswordStoreForImport()
    assert.equal(prepared.success, true)
    stage = 'import'
    const imported = await source.importPasswords([
      { origin: 'https://login.example.test/', username: 'synthetic@example.test', password: 'SYNTHETIC-BASELINE-ONLY-not-a-real-secret' },
    ], { conflictPolicy: 'skip' })
    assert.equal(imported.success, true)
    assert.equal(imported.counts.passwords, 1)
    await source.flushProfileStores()
  }
  stage = 'read-source'
  const first = await readSavedDataMetadata('persist:synthetic-password-source', 'passwords')
  stage = 'read-other'
  const second = await readSavedDataMetadata('persist:synthetic-password-other', 'passwords')
  stage = 'check-counts'
  assert.equal(first.length, 1)
  assert.equal(second.length, 0, 'Legacy profile storage must not become a shared vault implicitly')
  for (const row of [...first, ...second]) assert.ok(!('password' in row))
  await source.flushProfileStores()
  await other.flushProfileStores()
  writeFileSync(join(root!, `${phase}.json`), JSON.stringify({
    passed: true, electron: process.versions.electron, phase,
    sourceCount: first.length, otherProfileCount: second.length,
    metadataOnly: true, mockKeychain: true,
    canonicalLibraryVerified: false,
  }, null, 2), { mode: 0o600 })
  app.quit()
}

run().catch(() => {
  // Do not serialize a native exception or credential-bearing values.
  writeFileSync(join(root!, `${phase}.json`), JSON.stringify({ passed: false, phase, stage, reason: 'baseline-assertion-or-native-operation-failed' }), { mode: 0o600 })
  app.exit(1)
})
