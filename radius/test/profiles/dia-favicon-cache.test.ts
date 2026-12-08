import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  createSourceFaviconLookup,
  diaFaviconCacheKeyForContentPaneId,
  diaFaviconsForImportedTabs,
  faviconForImportedTab,
  SOURCE_FAVICON_MAX_DATA_URL_LENGTH,
} from '../../src/main/features/profiles/import/lib/source-favicon-maps'
import { attachDiaTabFavicons } from '../../src/main/features/profiles/import/lib/dia-tab-favicons'
import type { DiscoveredBrowserImportProfile } from '../../src/shared/profiles/contracts'

// Synthetic content pane ids used to verify Dia's md5("content_" + id) cache naming.
const CALENDAR_PANE = '11111111-2222-4333-8444-555555555555'
const YOUTUBE_PANE = 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE'

/** The smallest bytes the reader accepts: a PNG signature and an IHDR chunk. */
function pngHeader(width: number, padding = 0): Buffer {
  const header = Buffer.alloc(33 + padding)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header)
  header.writeUInt32BE(13, 8)
  header.write('IHDR', 12, 'latin1')
  header.writeUInt32BE(width, 16)
  header.writeUInt32BE(width, 20)
  return header
}

function dataUrl(png: Buffer): string {
  return `data:image/png;base64,${png.toString('base64')}`
}

function diaFixture() {
  const root = mkdtempSync(join(tmpdir(), 'dia-favicon-cache-test-'))
  const userDataPath = join(root, 'Dia', 'User Data')
  const profilePath = join(userDataPath, 'Default')
  const cachePath = join(root, 'Dia', 'Favicons')
  mkdirSync(profilePath, { recursive: true })
  mkdirSync(cachePath, { recursive: true })
  const write = (paneId: string, png: Buffer) =>
    writeFileSync(join(cachePath, diaFaviconCacheKeyForContentPaneId(paneId)), png)
  return { root, userDataPath, profilePath, write }
}

test('Dia names a cached favicon md5("content_" + content pane id)', () => {
  assert.equal(diaFaviconCacheKeyForContentPaneId(CALENDAR_PANE), 'ed73c06f09802885cf61385ec4a63dbe')
  assert.equal(diaFaviconCacheKeyForContentPaneId(YOUTUBE_PANE), 'f5120d8c22d1669be849b38db1f7398f')
})

test('imported Dia tabs take their favicon from the content pane cache', () => {
  const dia = diaFixture()
  try {
    const calendar = pngHeader(64)
    dia.write(CALENDAR_PANE, calendar)
    dia.write('NOT-A-PNG', Buffer.from('<svg/>'))
    dia.write('TOO-LARGE', pngHeader(256, SOURCE_FAVICON_MAX_DATA_URL_LENGTH))
    const tab = (sourceId?: string) => ({ url: 'https://calendar.google.com', sourceId })

    const lookup = createSourceFaviconLookup({ browser: 'dia', profilePath: dia.profilePath, userDataPath: dia.userDataPath })
    assert.equal(faviconForImportedTab(tab(CALENDAR_PANE), lookup), dataUrl(calendar))
    assert.equal(faviconForImportedTab(tab(CALENDAR_PANE.toLowerCase()), lookup), dataUrl(calendar))
    for (const sourceId of ['NOT-A-PNG', 'TOO-LARGE', 'MISSING', undefined]) {
      assert.equal(faviconForImportedTab(tab(sourceId), lookup), undefined)
    }

    // The cache sits beside "User Data"; a profile path alone still finds it.
    const fromProfilePath = createSourceFaviconLookup({ browser: 'dia', profilePath: dia.profilePath })
    assert.equal(faviconForImportedTab(tab(CALENDAR_PANE), fromProfilePath), dataUrl(calendar))
    // Other sources never read Dia's cache.
    const chrome = createSourceFaviconLookup({ browser: 'chrome', profilePath: dia.profilePath, userDataPath: dia.userDataPath })
    assert.equal(faviconForImportedTab(tab(CALENDAR_PANE), chrome), undefined)
  } finally {
    rmSync(dia.root, { recursive: true, force: true })
  }
})

test('a 16 px Dia icon yields to a sharper Chromium bitmap and is kept when there is none', () => {
  const dia = diaFixture()
  try {
    const small = pngHeader(16)
    const sharp = pngHeader(32)
    dia.write(YOUTUBE_PANE, small)
    dia.write(CALENDAR_PANE, small)
    // SQL goes on stdin: an oversized icon's hex exceeds Linux's per-argument limit.
    execFileSync('sqlite3', [join(dia.profilePath, 'Favicons')], { input: `
      CREATE TABLE icon_mapping(page_url TEXT, icon_id INTEGER);
      CREATE TABLE favicons(id INTEGER);
      CREATE TABLE favicon_bitmaps(icon_id INTEGER, image_data BLOB, width INTEGER);
      INSERT INTO icon_mapping VALUES ('https://youtube.com/',1);
      INSERT INTO favicons VALUES (1);
      INSERT INTO favicon_bitmaps VALUES (1,x'${sharp.toString('hex')}',32);
    ` })

    const icons = diaFaviconsForImportedTabs({ profilePath: dia.profilePath, userDataPath: dia.userDataPath }, [
      { url: 'https://youtube.com', sourceId: YOUTUBE_PANE },
      { url: 'https://calendar.google.com', sourceId: CALENDAR_PANE },
      { url: 'https://example.invalid/' },
    ])
    assert.deepEqual(icons, [dataUrl(sharp), dataUrl(small), null])
  } finally {
    rmSync(dia.root, { recursive: true, force: true })
  }
})

test('a sharper Chromium bitmap too large for previews does not replace a usable Dia icon', () => {
  const dia = diaFixture()
  try {
    const small = pngHeader(16)
    dia.write(YOUTUBE_PANE, small)
    const oversizedSharp = pngHeader(64, SOURCE_FAVICON_MAX_DATA_URL_LENGTH)
    // SQL goes on stdin: an oversized icon's hex exceeds Linux's per-argument limit.
    execFileSync('sqlite3', [join(dia.profilePath, 'Favicons')], { input: `
      CREATE TABLE icon_mapping(page_url TEXT, icon_id INTEGER);
      CREATE TABLE favicons(id INTEGER);
      CREATE TABLE favicon_bitmaps(icon_id INTEGER, image_data BLOB, width INTEGER);
      INSERT INTO icon_mapping VALUES ('https://youtube.com/',1);
      INSERT INTO favicons VALUES (1);
      INSERT INTO favicon_bitmaps VALUES (1,x'${oversizedSharp.toString('hex')}',64);
    ` })

    const icons = diaFaviconsForImportedTabs({ profilePath: dia.profilePath, userDataPath: dia.userDataPath }, [
      { url: 'https://youtube.com', sourceId: YOUTUBE_PANE },
    ])
    assert.deepEqual(icons, [dataUrl(small)])
  } finally {
    rmSync(dia.root, { recursive: true, force: true })
  }
})

test('Dia Spaces from one source profile share a single favicon read', async () => {
  const space = (id: string, tabs: Array<{ url: string; sourceId?: string; favicons?: string[] }>): DiscoveredBrowserImportProfile => ({
    id,
    browser: 'dia',
    browserName: 'Dia',
    profileName: id,
    profilePath: '/synthetic/Dia/User Data/Default',
    userDataPath: '/synthetic/Dia/User Data',
    pendingImportedTabsSnapshot: { version: 1, tabs, groups: [], activeTabIndex: null },
    supportedSurfaces: ['tabs'],
    availability: [],
    warnings: [],
  })
  const profiles = [
    space('work', [{ url: 'https://calendar.google.com', sourceId: CALENDAR_PANE }, { url: 'https://only-work.test/' }]),
    space('home', [{ url: 'https://calendar.google.com', sourceId: CALENDAR_PANE }, { url: 'https://kept.test/', favicons: ['data:image/png;base64,kept'] }]),
    { ...space('chrome', [{ url: 'https://chrome.test/' }]), browser: 'chrome' as const, profilePath: '/synthetic/Chrome/Default' },
  ]
  const reads: Array<{ profilePath: string; tabs: Array<{ url: string; sourceId?: string }> }> = []
  let active = 0
  let maxActive = 0
  const result = await attachDiaTabFavicons(profiles, async (task) => {
    active += 1
    maxActive = Math.max(maxActive, active)
    reads.push({ profilePath: task.profilePath, tabs: task.tabs })
    await new Promise(resolve => setTimeout(resolve, 5))
    active -= 1
    return task.tabs.map(tab => (tab.sourceId === CALENDAR_PANE ? 'data:image/png;base64,calendar' : null))
  })

  assert.equal(reads.length, 1)
  assert.equal(maxActive, 1)
  assert.equal(reads[0]?.profilePath, '/synthetic/Dia/User Data/Default')
  assert.deepEqual(reads[0]?.tabs.map(tab => tab.url), ['https://calendar.google.com', 'https://only-work.test/', 'https://kept.test/'])
  assert.deepEqual(result[0]?.pendingImportedTabsSnapshot?.tabs.map(tab => tab.favicons), [['data:image/png;base64,calendar'], undefined])
  assert.deepEqual(result[1]?.pendingImportedTabsSnapshot?.tabs.map(tab => tab.favicons), [['data:image/png;base64,calendar'], ['data:image/png;base64,kept']])
  assert.equal(result[2], profiles[2])
})

test('a failed Dia favicon read leaves the imported tabs unchanged', async () => {
  const profile: DiscoveredBrowserImportProfile = {
    id: 'dia:default', browser: 'dia', browserName: 'Dia', profileName: 'Default',
    profilePath: '/synthetic/Dia/User Data/Default', userDataPath: '/synthetic/Dia/User Data',
    pendingImportedTabsSnapshot: { version: 1, tabs: [{ url: 'https://calendar.google.com', sourceId: CALENDAR_PANE }], groups: [], activeTabIndex: null },
    supportedSurfaces: ['tabs'], availability: [], warnings: [],
  }
  const [result] = await attachDiaTabFavicons([profile], async () => { throw new Error('worker unavailable') })
  assert.equal(result, profile)
})
