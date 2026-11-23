/* eslint-disable @typescript-eslint/no-require-imports -- Electron main-process CommonJS fixture. */
/* global require */
const process = require('node:process')
const assert = require('node:assert/strict')
const { mkdirSync, realpathSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { app, session } = require('electron')
const { observeNativeLoginFill } = require('./native-contentview-login.cjs')

const directory = process.env.RADIUS_LIBRARY_TEST_DIR
const phase = process.env.RADIUS_LIBRARY_TEST_PHASE
const loginUrl = process.env.RADIUS_LIBRARY_TEST_URL
if (!directory || !['seed', 'restart', 'source-deleted'].includes(phase) || !/^http:\/\/127\.0\.0\.1:\d+\/login$/.test(loginUrl || '')) {
  throw new Error('Isolated canonical-library fixture arguments required')
}
const userData = join(resolve(directory), 'user-data')
mkdirSync(userData, { recursive: true, mode: 0o700 })
app.setPath('userData', userData)
app.setPath('sessionData', userData)
app.setActivationPolicy('accessory')
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('disable-component-update')
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1')
app.on('window-all-closed', () => {})
let stage = 'ready'
let diagnostic
const syntheticPassword = 'SYNTHETIC-CANONICAL-LIFECYCLE-ONLY'

async function run() {
  await app.whenReady()
  assert.equal(realpathSync(process.execPath), realpathSync(process.env.RADIUS_CREDENTIAL_LIBRARY_ELECTRON))
  assert.equal(process.versions.electron, process.env.RADIUS_EXPECTED_ELECTRON_VERSION)
  stage = 'capability'
  assert.equal(typeof app.getCredentialLibraryState, 'function')
  const state = app.getCredentialLibraryState()
  assert.equal(state.available, true)
  assert.equal(state.mode, 'testing-only')
  assert.equal(state.productionReady, false)
  assert.equal(state.secureAuthorization, false)
  assert.equal(state.browserAccess, 'read-only-testing')
  let sourcePath
  if (phase === 'seed') {
    stage = 'seed-source'
    const source = session.fromPartition('persist:canonical-source')
    sourcePath = source.storagePath
    assert.equal((await source.preparePasswordStoreForImport()).success, true)
    const imported = await source.importPasswords([
      { origin: loginUrl, username: 'synthetic@example.test', password: syntheticPassword },
    ], { conflictPolicy: 'skip' })
    assert.equal(imported.success, true)
    assert.equal(imported.counts.passwords, 1)
    await source.flushProfileStores()
    stage = 'native-migration'
    const migration = await source.migratePasswordsToCredentialLibrary()
    assert.equal(migration.outcome, 'completed')
    assert.equal(migration.imported, 1)
    assert.equal(migration.sourcePreserved, true)
    stage = 'idempotent-migration'
    const replay = await source.migratePasswordsToCredentialLibrary()
    assert.equal(replay.outcome, 'completed')
    assert.equal(replay.imported, 0)
    assert.equal(replay.duplicates, 1)
    stage = 'conflict-preserves-source'
    const conflictingSource = session.fromPartition('persist:canonical-conflict-source')
    assert.equal((await conflictingSource.preparePasswordStoreForImport()).success, true)
    const conflictSeed = await conflictingSource.importPasswords([
      { origin: loginUrl, username: 'synthetic@example.test', password: 'SYNTHETIC-CONFLICT-MUST-NOT-REPLACE' },
    ], { conflictPolicy: 'skip' })
    assert.equal(conflictSeed.success, true)
    assert.equal(conflictSeed.counts.passwords, 1)
    await conflictingSource.flushProfileStores()
    const conflict = await conflictingSource.migratePasswordsToCredentialLibrary()
    assert.equal(conflict.outcome, 'partial')
    assert.equal(conflict.imported, 0)
    assert.equal(conflict.conflicts, 1)
    assert.equal(conflict.sourcePreserved, true)
    // Never remove the conflicting source. Later native fill must still use
    // the original canonical password, not this differing incoming value.
  }
  stage = 'metadata'
  const list = await app.listCredentialLibrary()
  assert.equal(list.outcome, 'completed')
  assert.equal(list.entries.length, 1)
  assert.ok(list.libraryId)
  assert.ok(list.entries[0].id)
  assert.ok(!('password' in list.entries[0]))
  stage = 'private-denied'
  const privateSession = session.fromPartition('canonical-private')
  assert.equal(privateSession.setCredentialLibraryEnabled(true).outcome, 'failed')
  assert.equal((await privateSession.migratePasswordsToCredentialLibrary()).outcome, 'failed')
  stage = 'bind-destination'
  const destination = session.fromPartition('persist:canonical-destination')
  assert.equal(destination.setCredentialLibraryEnabled(true).outcome, 'completed')
  // Ordinary BrowserWindows only attach the datalist autofill client, not the
  // browser password-manager client. Exercise the real native ContentView path
  // used by browser tabs; never attach a manager just for this test.
  stage = 'cross-profile-fill'
  assert.equal(await observeNativeLoginFill({ url: loginUrl,
    partition: 'persist:canonical-destination', username: 'synthetic@example.test',
    password: syntheticPassword, onDiagnostic: value => { diagnostic = value } }), true)
  writeFileSync(join(directory, `${phase}.json`), JSON.stringify({ passed: true,
    phase, electron: process.versions.electron, libraryId: list.libraryId,
    credentialId: list.entries[0].id, sourcePath,
    crossProfileFill: true, productionReady: false, secureEditorVerified: false,
    nativeSemanticPathsDenied: true,
  }, null, 2), { mode: 0o600 })
  app.quit()
}
run().catch(error => {
  // Record only bounded fixture checkpoints and stack locations, never error
  // messages or assertion actual/expected values which may contain secrets.
  const locations = typeof error?.stack === 'string'
    ? error.stack.split('\n').filter(line => /^\s+at /.test(line)).slice(0, 4) : []
  writeFileSync(join(directory, `${phase}.json`), JSON.stringify({ passed: false, phase, stage,
    diagnostic, assertion: error?.code === 'ERR_ASSERTION', locations }), { mode: 0o600 })
  app.exit(1)
})
