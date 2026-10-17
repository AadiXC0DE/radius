/* global process, require, console */
/* eslint-disable @typescript-eslint/no-require-imports -- Electron smoke entrypoint must be CommonJS. */
const { app, safeStorage, session } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const dir = process.env.RADIUS_KEYCHAIN_TEST_DIR
if (!dir || !process.env.RADIUS_KEYCHAIN_AUDIT_PATH) throw new Error('Run with the Keychain audit harness')
const mode = process.argv[2]
app.setName('Radius Sentry Reproduction')
app.setPath('userData', path.join(dir, 'profile-' + mode))
const initialMock = app.commandLine.hasSwitch('use-mock-keychain')
if (mode === 'protected') {
  require(path.join(dir, 'development-keychain.cjs')).configureDevelopmentKeychain(app, {}, process.platform)
}
app.whenReady().then(async () => {
  app.dock?.hide()
  const available = safeStorage.isEncryptionAvailable()
  const roundtrip = available && safeStorage.decryptString(safeStorage.encryptString('synthetic-value')) === 'synthetic-value'
  let cookieCount = 0
  if (roundtrip) {
    const store = session.fromPartition('persist:synthetic').cookies
    const now = Date.now() / 1000
    await store.set({ url: 'https://fixture.test', name: 'fixture', value: 'synthetic', creationDate: now, lastAccessDate: now })
    await store.flushStore()
    cookieCount = (await store.get({})).length
  }
  fs.writeFileSync(path.join(dir, mode + '.json'), JSON.stringify({
    pid: process.pid, initialMock, mock: app.commandLine.hasSwitch('use-mock-keychain'),
    available, roundtrip, cookieCount, electron: process.versions.electron,
  }, null, 2))
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
