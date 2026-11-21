import assert from 'node:assert/strict'
import { app, BrowserWindow, session } from 'electron'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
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
    // Bringing the same source in again never replaces a sign-in already here.
    const partitioned = { url: 'https://radius-import.invalid/', name: 'partitioned', value: 'first', secure: true,
      sameSite: 'no_restriction' as const, partitionKey: { topLevelSite: 'https://top.invalid' } }
    const again = await writer.write({ kind: 'cookies', entries: [
      { ...cookie.entries[0], value: 'older-source-copy' },
      partitioned,
      { url: 'https://radius-import.invalid/', name: 'added-later', value: 'new', secure: true },
    ] })
    assert.equal(again.count, 2)
    assert.deepEqual(again.warnings, [])
    assert.match(again.notes!.join(' '), /1 sign-ins were already here/)
    assert.equal((await ses.cookies.get({ url: 'https://radius-import.invalid/', name: 'fixture' }))[0]?.value, 'synthetic')
    // The destination's whole jar is consulted, partitioned cookies included.
    const third = await writer.write({ kind: 'cookies', entries: [{ ...partitioned, value: 'second' }] })
    assert.equal(third.count, 0)
    assert.match(third.notes!.join(' '), /1 sign-ins were already here/)
    // One top-level site has two partitions; the existing one (cross-site
    // ancestor, the default) must not hide the other.
    const sameSiteAncestor = { ...partitioned, value: 'other-partition', partitionKey: { topLevelSite: 'https://top.invalid', hasCrossSiteAncestor: false } }
    const fourth = await writer.write({ kind: 'cookies', entries: [sameSiteAncestor,
      { ...partitioned, value: 'third', partitionKey: { topLevelSite: 'https://top.invalid', hasCrossSiteAncestor: true } }] })
    assert.equal(fourth.count, 1)
    assert.match(fourth.notes!.join(' '), /1 sign-ins were already here/)
    const fifth = await writer.write({ kind: 'cookies', entries: [{ ...sameSiteAncestor, value: 'replayed' }] })
    assert.equal(fifth.count, 0, 'the engine reports the ancestor value of a stored cookie')
    const passwords = { kind: 'passwords' as const, entries: [{ origin: 'https://radius-import.invalid/', username: 'synthetic', password: 'test-only-value' }] }
    assert.equal((await writer.write(passwords)).count, 1)
    const samePassword = await writer.write({ kind: 'passwords', entries: [{ ...passwords.entries[0], password: 'older-source-copy' }] })
    assert.equal(samePassword.count, 0)
    assert.deepEqual(samePassword.warnings, [], 'a login already here is skipped, not reported as a failure')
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
    // A second import merges into the folder the first one made.
    const link = { title: 'Synthetic', url: 'https://radius-import.invalid/in-folder' }
    assert.equal((await writer.write({ kind: 'bookmarks', entries: [{ title: 'Synthetic folder', children: [link] }] })).count, 1)
    const bookmarkFile = join(ses.getStoragePath()!, 'Bookmarks')
    const saved = async (text: string) => {
      // The engine writes its bookmark file a few seconds after a change.
      for (let i = 0; i < 100; i++) {
        if (existsSync(bookmarkFile) && readFileSync(bookmarkFile, 'utf8').includes(text)) return
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      assert.fail('The bookmark file was not saved: ' + text)
    }
    // No wait here: the writer itself holds off until the file has caught up
    // with the folder the import above just made.
    const merged = await writer.write({ kind: 'bookmarks', entries: [
      { title: 'Synthetic folder', children: [link, { title: 'Added later', url: 'https://radius-import.invalid/later' }] },
    ] })
    assert.equal(merged.count, 1)
    assert.deepEqual(merged.warnings, [])
    assert.match(merged.notes!.join(' '), /1 bookmarks were already here/)
    await saved('Added later')
    const other = JSON.parse(readFileSync(bookmarkFile, 'utf8')).roots.other.children as Array<{ name: string; children?: unknown[] }>
    const folders = other.filter(node => node.name === 'Synthetic folder')
    assert.equal(folders.length, 1, 'no second copy of the folder')
    assert.equal(folders[0].children?.length, 2)
  } finally { await writer.close() }
  assert.equal(BrowserWindow.getAllWindows().length, 0)
  console.log('Synthetic destination import checks passed')
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
