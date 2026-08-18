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

test('bookmarks bar exposes bookmark and folder context actions', async () => {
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
  const folderMenuSource = await readFile(
    new URL('../../src/main/features/bookmarks/bookmark-folder-menu.ts', import.meta.url),
    'utf8',
  )
  const nativeDialogSource = await readFile(
    new URL(
      '../../native/macos-worktree-delete-dialog/src/worktree_delete_dialog_bridge.mm',
      import.meta.url,
    ),
    'utf8',
  )

  assert.match(bookmarksBarSource, /showBookmarkContextMenu/)
  assert.match(bookmarksBarSource, /setRenaming\(\{ item, value: itemTitle\(item\) \}\)/)
  assert.match(bookmarksBarSource, /if \(item\.type !== 'bookmark'\) return/)
  assert.match(bookmarksBarSource, /showBookmarkAddressDialog\(\{ url: item\.url \}\)/)
  assert.match(bookmarksBarSource, /move-to-other-bookmarks/)
  assert.match(bookmarksBarSource, /showBookmarkNewFolderDialog\(\)/)
  assert.match(bookmarksBarSource, /parentId: ROOT_BOOKMARKS_BAR_ID/)
  assert.match(bookmarksBarSource, /onOpenUrl\('chrome:\/\/bookmarks'\)/)
  assert.doesNotMatch(bookmarksBarSource, /<dialog/)
  assert.match(bookmarksBarSource, /bookmarksNamespace\.remove\(item\.id\)/)
  assert.match(bookmarksBarSource, /showBookmarkFolderMenu/)
  assert.match(bookmarksBarSource, /ensureSavedPageFaviconDataUri\([\s\S]*item\.url,[\s\S]*faviconSource,[\s\S]*16/)
  assert.match(bookmarksBarSource, /faviconUrl,/)
  assert.match(bookmarksBarSource, /browser-bookmarks-bar__folder-chevron/)
  assert.match(folderMenuSource, /submenu: children\.length > 0/)
  assert.match(folderMenuSource, /nativeImage\.createFromDataURL/)
  assert.match(folderMenuSource, /label: 'Manage Bookmarks\.\.\.'/)
  assert.match(bookmarkMenuSource, /label: 'Rename\.\.\.'/)
  assert.match(bookmarkMenuSource, /label: 'Edit Address\.\.\.'/)
  assert.match(bookmarkMenuSource, /kind === 'bookmark'/)
  assert.match(bookmarkMenuSource, /label: 'Move To'/)
  assert.match(bookmarkMenuSource, /label: 'Other Bookmarks'/)
  assert.match(bookmarkMenuSource, /label: 'New Folder\.\.\.'/)
  assert.match(bookmarkMenuSource, /label: 'Delete'/)
  assert.match(bookmarkMenuSource, /label: 'Manage Bookmarks\.\.\.'/)
  assert.match(mainBookmarksSource, /BOOKMARKS_BAR_CONTEXT_MENU_SHOW_CHANNEL/)
  assert.match(mainBookmarksSource, /dialogStyle: 'bookmark-address'/)
  assert.match(mainBookmarksSource, /title: 'New Folder'/)
  assert.match(mainBookmarksSource, /placeholder: 'Enter a title\.\.\.'/)
  assert.match(nativeDialogSource, /BuildBookmarkAddressCard/)
  assert.match(nativeDialogSource, /BSBookmarkAddressCancelButton/)
  assert.match(nativeDialogSource, /NSString\* shortcut = @"esc"/)
  assert.match(nativeDialogSource, /session\.dismissesOnOutsideClick = NO/)
  assert.match(nativeDialogSource, /ColorRGB\(74, 149, 255\)/)
  assert.match(bookmarkMenuSource, /label: 'Show Bookmarks Bar'/)
  assert.match(bookmarkMenuSource, /label: 'On New Tab Only'/)
  assert.match(bookmarkMenuSource, /label: 'New Folder\.\.\.'/)
  assert.match(bookmarkMenuSource, /label: 'Manage Bookmarks\.\.\.'/)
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
  assert.match(bookmarksBarSource, /result\.action === 'new-folder'/)
  assert.match(bookmarksBarSource, /result\.action === 'manage-bookmarks'/)
  assert.match(bookmarksBarSource, /updateSettingsPreferences\(\{\s*bookmarkBarVisibility: result\.visibility,/)
})
