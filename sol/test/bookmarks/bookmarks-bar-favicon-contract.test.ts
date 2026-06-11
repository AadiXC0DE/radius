import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

test('bookmarks bar resolves favicons through saved page favicon storage', async () => {
  const bookmarksBarSource = await readFile(
    new URL('../../src/renderer/features/bookmarks/components/bookmarks-bar.tsx', import.meta.url),
    'utf8',
  )
  const browserTopBarSource = await readFile(
    new URL('../../src/renderer/features/shell/components/browser-top-bar.tsx', import.meta.url),
    'utf8',
  )

  assert.match(bookmarksBarSource, /ensureSavedPageFaviconDataUri\(pageUrl, faviconSource\)/)
  assert.match(bookmarksBarSource, /getRenderableFaviconSrc\(bookmark\.url\)/)
  assert.match(browserTopBarSource, /faviconSource=\{webContents\}/)
})

test('bookmarks bar exposes link-only context actions', async () => {
  const bookmarksBarSource = await readFile(
    new URL('../../src/renderer/features/bookmarks/components/bookmarks-bar.tsx', import.meta.url),
    'utf8',
  )
  const mainBookmarksSource = await readFile(
    new URL('../../src/main/features/bookmarks/bookmarks.ts', import.meta.url),
    'utf8',
  )

  assert.match(bookmarksBarSource, /showBookmarkContextMenu/)
  assert.match(bookmarksBarSource, /setRenaming\(\{ bookmark, value: bookmarkTitle\(bookmark\) \}\)/)
  assert.match(bookmarksBarSource, /setAddressDialog\(\{ bookmark, value: bookmark\.url \}\)/)
  assert.match(bookmarksBarSource, /bookmarksNamespace\?\.remove\(bookmark\.id\)/)
  assert.match(mainBookmarksSource, /label: 'Rename\.\.\.'/)
  assert.match(mainBookmarksSource, /label: 'Edit Address\.\.\.'/)
  assert.match(mainBookmarksSource, /label: 'Delete'/)
  assert.doesNotMatch(mainBookmarksSource, /Move To/)
  assert.doesNotMatch(mainBookmarksSource, /Manage Bookmarks/)
})
