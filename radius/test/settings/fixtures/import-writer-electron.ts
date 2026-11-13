import assert from 'node:assert/strict'
import { app, BrowserWindow, session } from 'electron'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { CHROMIUM_IMPORT_SOURCES } from '../../../src/shared/profiles/import-sources'
import { ChromiumDestinationWriter } from '../../../src/main/features/settings/import-data/writer'
import { readSavedDataMetadata } from '../../../src/main/features/settings/saved-data-reader'
app.setPath('userData', process.env.RADIUS_IMPORT_FIXTURE_DATA!)
app.commandLine.appendSwitch('use-mock-keychain')
app.on('window-all-closed', () => {})
setTimeout(() => app.exit(2), 30000).unref()
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  const sourcePath = join(process.env.RADIUS_IMPORT_FIXTURE_DATA!, 'synthetic-source')
  mkdirSync(sourcePath)
  for (const sourceBrowser of Object.keys(CHROMIUM_IMPORT_SOURCES)) {
    const profile = session.createBrowserProfile({ id: 'fixture-' + sourceBrowser, name: 'Synthetic ' + sourceBrowser,
      sourceBrowser, browserProfilePath: sourcePath,
      importOptions: { tabs: false, tabGroups: false, cookies: false, passwords: false, creditCards: false, autofill: false, bookmarks: false, history: false, preferences: false, extensions: false, favicons: false, siteStorage: false, downloadHistory: false },
      allowChromeWebUI: true, allowChromeSettings: true,
    })
    assert.ok(profile)
  }
  const ses = session.fromPartition('persist:synthetic-import')
  ses.setChromeWebUIEnabled(true)
  ses.setChromeSettingsEnabled(true)
  ses.setChromeHistoryEnabled(true)
  const writer = new ChromiumDestinationWriter(ses)
  try {
    const cards = { kind: 'cards' as const, entries: [{ name: 'Synthetic Import', cardNumber: '4111111111111111', expirationMonth: '12', expirationYear: '2030' }] }
    assert.deepEqual(await writer.write(cards), { count: 1, skipped: 0, warnings: [] })
    assert.deepEqual(await writer.write(cards), { count: 0, skipped: 1, warnings: [] })
    const addresses = { kind: 'addresses' as const, entries: [{ languageCode: 'en', fields: [
      { type: 'NAME_FULL' as const, value: 'Synthetic Import' },
      { type: 'ADDRESS_HOME_STREET_ADDRESS' as const, value: '123 Test Street' },
      { type: 'ADDRESS_HOME_CITY' as const, value: 'San Francisco' },
      { type: 'ADDRESS_HOME_STATE' as const, value: 'CA' },
      { type: 'ADDRESS_HOME_ZIP' as const, value: '94105' },
      { type: 'ADDRESS_HOME_COUNTRY' as const, value: 'US' },
    ] }] }
    assert.deepEqual(await writer.write(addresses), { count: 1, skipped: 0, warnings: [] })
    assert.deepEqual(await writer.write(addresses), { count: 0, skipped: 1, warnings: [] })
    const cookie = { kind: 'cookies' as const, entries: [{ url: 'https://radius-import.invalid/', name: 'fixture', value: 'synthetic', secure: true, httpOnly: true }] }
    assert.equal((await writer.write(cookie)).count, 1)
    assert.equal((await ses.cookies.get({ url: 'https://radius-import.invalid/' }))[0]?.value, 'synthetic')
    const passwords = { kind: 'passwords' as const, entries: [{ origin: 'https://radius-import.invalid/', username: 'synthetic', password: 'test-only-value' }] }
    assert.equal((await writer.write(passwords)).count, 1)
    const passwordMetadata = await readSavedDataMetadata('persist:synthetic-import', 'passwords')
    assert.equal(passwordMetadata.length, 1)
    assert.equal(passwordMetadata[0].subtitle, 'synthetic')
    assert(!JSON.stringify(passwordMetadata).includes('test-only-value'))
    const autofillMetadata = await readSavedDataMetadata('persist:synthetic-import', 'autofill')
    assert.equal(autofillMetadata.filter(item => item.kind === 'card').length, 1)
    assert.equal(autofillMetadata.filter(item => item.kind === 'address').length, 1)
    assert(!JSON.stringify(autofillMetadata).includes('4111111111111111'))
    assert(autofillMetadata.find(item => item.kind === 'card')?.subtitle.includes('1111'))
    assert.equal((await writer.write({ kind: 'history', entries: [{ url: 'https://radius-import.invalid/', title: 'Synthetic', visitTime: Date.now() }] })).count, 1)
    assert.equal((await writer.write({ kind: 'bookmarks', entries: [{ title: 'Synthetic', url: 'https://radius-import.invalid/' }] })).count, 1)
  } finally { await writer.close() }
  assert.equal(BrowserWindow.getAllWindows().length, 0)
  console.log('Synthetic destination import checks passed')
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
