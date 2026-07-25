import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '..', '..')

function source(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

const preloadSource = source('src/preload/lib/browser-shell.ts')

test('browserShell.nativeBrowser current-window tabs route through window.webContents', () => {
  assert.doesNotMatch(preloadSource, /NATIVE_BROWSER_TABS_/)
  assert.match(preloadSource, /contextBridge\.executeInMainWorld/)
  assert.match(preloadSource, /nativeBrowser current-window tabs require page-world window\.webContents/)
  assert.match(preloadSource, /const namespace = root\.webContents/)
  assert.match(preloadSource, /getTabsSnapshot: async \(\) => \{\s*return await invokeNativeBrowserCurrentWindow\('getTabsSnapshot'\)/)
  assert.match(preloadSource, /onTabsChanged:[\s\S]*invokeNativeBrowserCurrentWindow\('subscribeTabsChanged', undefined, callback\)/)
  assert.match(preloadSource, /case 'setActive':[\s\S]*setHighlighted\(handleForBrowserTabId\(tabId\), true\)/)
  assert.match(preloadSource, /case 'setPinned':[\s\S]*namespace\.setTabPinned/)
  assert.match(preloadSource, /case 'move':[\s\S]*namespace\.moveTabs/)
  assert.match(preloadSource, /case 'close':[\s\S]*namespace\.closeTabs/)
  assert.match(preloadSource, /case 'duplicate':[\s\S]*namespace\.duplicateTab/)
  assert.match(preloadSource, /case 'groupTabs':[\s\S]*namespace\.groupTabs/)
  assert.match(preloadSource, /case 'ungroupTabs':[\s\S]*namespace\.ungroupTabs/)
  assert.match(preloadSource, /case 'updateGroup':[\s\S]*namespace\.updateTabGroup/)
  assert.match(preloadSource, /case 'moveGroup':[\s\S]*namespace\.moveTabGroup/)
})

test('browserShell.nativeBrowser keeps non-current-window storage paths on IPC', () => {
  assert.match(preloadSource, /getSession:[\s\S]*NATIVE_BROWSER_SESSION_GET_CHANNEL/)
  assert.match(preloadSource, /getSavedGroups:[\s\S]*NATIVE_BROWSER_SAVED_GROUPS_GET_CHANNEL/)
  assert.match(preloadSource, /getCredentialSuggestions:[\s\S]*NATIVE_BROWSER_CREDENTIALS_GET_SUGGESTIONS_CHANNEL/)
})
