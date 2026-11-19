/* eslint-disable @typescript-eslint/no-require-imports -- Electron-only synthetic fixture. */
/* global require */
const assert = require('node:assert/strict')
const process = require('node:process')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { app, session } = require('electron')
const { observeNativeLoginFill } = require('./native-contentview-login.cjs')
const root = process.env.RADIUS_AUTOFILL_BASELINE_DIR
if (!root || !process.env.CODEX_VIRTUAL_DISPLAY_ID) throw new Error('Isolated fixture and display lease required')
const data = join(root, 'user-data')
mkdirSync(data, { recursive: true, mode: 0o700 })
app.setPath('userData', data)
app.setPath('sessionData', data)
app.setActivationPolicy('accessory')
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('disable-component-update')
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1')
app.on('window-all-closed', () => {})
let stage = 'ready'
let diagnostic
const write = value => writeFileSync(join(root, 'result.json'), JSON.stringify(value), { mode: 0o600 })
app.whenReady().then(async () => {
  assert.equal(process.versions.electron, '44.2.0-sandbox.2.0.34')
  stage = 'import-source'
  const source = session.fromPartition('persist:autofill-baseline')
  assert.equal((await source.preparePasswordStoreForImport()).success, true)
  const input = { origin: process.env.RADIUS_AUTOFILL_BASELINE_URL,
    username: 'synthetic@example.test', password: 'SYNTHETIC-CONTENTVIEW-FILL-ONLY' }
  const result = await source.importPasswords([input], { conflictPolicy: 'skip' })
  assert.equal(result.success, true)
  assert.equal(result.counts.passwords, 1)
  await source.flushProfileStores()
  stage = 'native-contentview-fill'
  assert.equal(await observeNativeLoginFill({ url: input.origin, partition: 'persist:autofill-baseline',
    username: input.username, password: input.password, onDiagnostic: value => { diagnostic = value } }), true)
  write({ passed: true, nativeContentViewFill: true, canonicalLibraryVerified: false })
  app.quit()
}).catch(error => {
  write({ passed: false, stage, diagnostic, assertion: error?.code === 'ERR_ASSERTION' ? 'assertion-failed' : 'fixture-failed' })
  app.exit(1)
})
