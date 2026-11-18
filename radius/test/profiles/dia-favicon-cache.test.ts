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

// Content pane ids and cache file names observed in a Dia 1.57.1 profile.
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
    execFileSync('sqlite3', [join(dia.profilePath, 'Favicons'), `
      CREATE TABLE icon_mapping(page_url TEXT, icon_id INTEGER);
      CREATE TABLE favicons(id INTEGER);
      CREATE TABLE favicon_bitmaps(icon_id INTEGER, image_data BLOB, width INTEGER);
      INSERT INTO icon_mapping VALUES ('https://youtube.com/',1);
      INSERT INTO favicons VALUES (1);
      INSERT INTO favicon_bitmaps VALUES (1,x'${sharp.toString('hex')}',32);
    `])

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
