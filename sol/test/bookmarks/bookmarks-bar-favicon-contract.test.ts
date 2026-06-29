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
  const bookmarkMenuSource = await readFile(
    new URL('../../src/main/features/bookmarks/bookmark-overflow-menu.ts', import.meta.url),
    'utf8',
  )

  assert.match(bookmarksBarSource, /showBookmarkContextMenu/)
  assert.match(bookmarksBarSource, /setRenaming\(\{ bookmark, value: bookmarkTitle\(bookmark\) \}\)/)
  assert.match(bookmarksBarSource, /setAddressDialog\(\{ bookmark, value: bookmark\.url \}\)/)
  assert.match(bookmarksBarSource, /bookmarksNamespace\?\.remove\(bookmark\.id\)/)
  assert.match(bookmarkMenuSource, /label: 'Rename\.\.\.'/)
  assert.match(bookmarkMenuSource, /label: 'Edit Address\.\.\.'/)
  assert.match(bookmarkMenuSource, /label: 'Delete'/)
  assert.doesNotMatch(bookmarkMenuSource, /Move To/)
  assert.doesNotMatch(bookmarkMenuSource, /Manage Bookmarks/)
  assert.match(mainBookmarksSource, /BOOKMARKS_BAR_CONTEXT_MENU_SHOW_CHANNEL/)
  assert.match(bookmarkMenuSource, /label: 'Show Bookmarks Bar'/)
  assert.match(bookmarkMenuSource, /label: 'On New Tab Only'/)
})

test('bookmarks bar visibility is driven by settings and bar context menu', async () => {
  const bookmarksBarSource = await readFile(
    new URL('../../src/renderer/features/bookmarks/components/bookmarks-bar.tsx', import.meta.url),
    'utf8',
  )
  const cellTopBarSource = await readFile(
    new URL('../../src/renderer/features/shell/components/browser-cell-top-bar.tsx', import.meta.url),
    'utf8',
  )
  const browserTopBarSource = await readFile(
    new URL('../../src/renderer/features/shell/components/browser-top-bar.tsx', import.meta.url),
    'utf8',
  )
  const preferencesStoreSource = await readFile(
    new URL('../../src/main/features/settings/settings-preferences-store.ts', import.meta.url),
    'utf8',
  )
  const settingsSnapshotSource = await readFile(
    new URL('../../src/main/features/settings/settings-snapshot-builder.ts', import.meta.url),
    'utf8',
  )

  assert.match(preferencesStoreSource, /bookmarkBarVisibility: 'newtab'/)
  assert.match(
    settingsSnapshotSource,
    /case 'tabs':[\s\S]*rows: \[[\s\S]*infoRow\('bookmark-bar-visibility', 'Show Bookmarks Bar'/,
  )
  assert.doesNotMatch(
    settingsSnapshotSource,
    /case 'tabs':[\s\S]{0,1400}sectionHeader\('tabs-bookmarks-header', 'Bookmarks'\)/,
  )
  assert.match(cellTopBarSource, /const bookmarkBarVisibility = useBookmarkBarVisibilityPreference\(\)/)
  assert.match(cellTopBarSource, /bookmarkBarVisibility === 'always'/)
  assert.match(cellTopBarSource, /bookmarkBarVisibility === 'newtab' && showNewtabBookmarks/)
  assert.match(cellTopBarSource, /bookmarkBarVisibility=\{bookmarkBarVisibility\}/)
  assert.match(browserTopBarSource, /visibility=\{bookmarkBarVisibility\}/)
  assert.match(bookmarksBarSource, /showBookmarkBarContextMenu/)
  assert.match(bookmarksBarSource, /updateSettingsPreferences\(\{\s*bookmarkBarVisibility: result\.visibility,/)
})
