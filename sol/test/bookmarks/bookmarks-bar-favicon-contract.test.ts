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
