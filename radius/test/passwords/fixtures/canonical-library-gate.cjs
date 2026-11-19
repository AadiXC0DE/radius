/* eslint-disable @typescript-eslint/no-require-imports -- Electron main-process CommonJS fixture. */
/* global require */
const process = require('node:process')
const assert = require('node:assert/strict')
const { mkdirSync, realpathSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { app, session } = require('electron')

const directory = process.env.RADIUS_LIBRARY_TEST_DIR
if (!directory) throw new Error('Isolated library gate fixture directory required')
const gateMode = process.env.RADIUS_LIBRARY_GATE_MODE || 'late-all'
if (!['late-all', 'late-session', 'captured-session-invalid-display'].includes(gateMode)) throw new Error('Unknown library gate fixture mode')
const capturedSession = gateMode === 'captured-session-invalid-display'
const userData = join(resolve(directory), 'user-data')
mkdirSync(userData, { recursive: true, mode: 0o700 })
app.setPath('userData', userData)
app.setPath('sessionData', userData)
app.setActivationPolicy('accessory')
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('disable-component-update')
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND')
let stage = 'ready'

app.whenReady().then(async () => {
  assert.equal(realpathSync(process.execPath), realpathSync(process.env.RADIUS_CREDENTIAL_LIBRARY_ELECTRON))
  assert.equal(process.versions.electron, process.env.RADIUS_EXPECTED_ELECTRON_VERSION)
  stage = 'initial-switches'
  assert.equal(app.commandLine.hasSwitch('credential-library-testing'), gateMode !== 'late-all')
  assert.equal(app.commandLine.hasSwitch('use-mock-keychain'), true)
  assert.equal(app.commandLine.hasSwitch('credential-library-session-testing'), capturedSession)
  // Never attempt Show for a captured session without the deliberately invalid
  // placement guard: native must refuse it before creating any physical window.
  if (capturedSession) assert.equal(process.env.CODEX_VIRTUAL_DISPLAY_ID, '0')
  stage = 'late-switches-before-lazy-service'
  // Do not touch the lazy service before mutation: constructing a disabled
  // instance first would mask a mutable-switch activation bug.
  if (gateMode === 'late-all') {
    app.commandLine.appendSwitch('credential-library-testing')
    app.commandLine.appendSwitch('use-mock-keychain')
  }
  if (!capturedSession) app.commandLine.appendSwitch('credential-library-session-testing')
  stage = 'captured-state'
  const state = app.getCredentialLibraryState()
  assert.equal(state.available, gateMode !== 'late-all')
  assert.equal('session' in state, capturedSession)
  assert.equal(state.productionReady, false)
  if (gateMode !== 'late-all') assert.equal(state.mode, 'testing-only')
  if (capturedSession) {
    stage = 'captured-session-starts-locked'
    assert.equal(state.session.state, 'locked')
    assert.equal(state.session.accessAvailable, false)
    assert.equal(state.session.fillAvailable, false)
    assert.equal(state.migrationAllowed, false)
    stage = 'locked-list-denied'
    const list = await app.listCredentialLibrary()
    assert.equal(list.outcome, 'failed')
    assert.equal('entries' in list, false)
    stage = 'session-migration-and-binding-denied'
    const source = session.fromPartition('persist:gate-synthetic-empty')
    assert.equal((await source.migratePasswordsToCredentialLibrary()).outcome, 'failed')
    assert.equal(source.setCredentialLibraryEnabled(true).outcome, 'failed')
  }
  stage = 'native-window-denied'
  assert.equal(app.showCredentialLibrary(), false)
  if (capturedSession) {
    stage = 'invalid-display-keeps-session-locked'
    assert.equal(app.getCredentialLibraryState().session.state, 'locked')
    stage = 'lock-remains-locked'
    app.lockCredentialLibrary()
    const locked = app.getCredentialLibraryState()
    assert.equal(locked.session.state, 'locked')
    assert.equal(locked.session.accessAvailable, false)
    assert.equal(locked.session.fillAvailable, false)
  }
  stage = 'no-javascript-authorization-api'
  assert.equal(typeof app.unlockCredentialLibrary, 'undefined')
  assert.equal(typeof app.approveCredentialLibrary, 'undefined')
  // Also reject session-suffixed methods and authorization/approval setters,
  // including inherited bindings, without invoking any of them.
  for (let target = app; target && target !== Object.prototype; target = Object.getPrototypeOf(target)) {
    for (const name of Object.getOwnPropertyNames(target)) {
      assert.equal(/credential.*library/i.test(name) && /unlock|approv|authoriz/i.test(name), false)
    }
  }
  if (gateMode === 'late-all') {
    stage = 'late-foundation-switch-denied'
    assert.equal((await app.listCredentialLibrary()).outcome, 'failed')
    const source = session.fromPartition('persist:gate-synthetic-empty')
    assert.equal(source.setCredentialLibraryEnabled(true).outcome, 'failed')
    assert.equal((await source.migratePasswordsToCredentialLibrary()).outcome, 'failed')
  }
  writeFileSync(join(directory, 'gate.json'), JSON.stringify({ passed: true, gateMode,
    nativeWindowDenied: true, noJavaScriptAuthorization: true,
    ...(capturedSession ? { startsLocked: true, listDenied: true, migrationDenied: true,
      bindingDenied: true, invalidDisplayPlacement: true, lockRemainsLocked: true,
    } : { lateSwitchDenied: true, sessionAbsent: true }),
  }), { mode: 0o600 })
  app.quit()
}).catch(() => {
  writeFileSync(join(directory, 'gate.json'), JSON.stringify({ passed: false, stage }), { mode: 0o600 })
  app.exit(1)
})
