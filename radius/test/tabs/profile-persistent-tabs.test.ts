import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { buildBrowserWindowOptions } from '../../src/main/windows/browser-window-options.ts'

const radiusRoot = resolve(import.meta.dirname, '../..')

function readRadiusSource(relativePath: string): string {
  return readFileSync(resolve(radiusRoot, relativePath), 'utf8')
}

test('Radius opts normal browser windows into Electron profile-persistent tabs', () => {
  const windowOptions = readRadiusSource('src/main/windows/browser-window-options.ts')

  assert.match(windowOptions, /profilePersistentTabs\?: boolean/)
  assert.match(windowOptions, /!isPagePopup \? \{ profilePersistentTabs: true \} : \{\}/)
})

test('normal windows configure the persistent restore partition without an initial snapshot', () => {
  const options = buildBrowserWindowOptions(
    undefined,
    '/tmp/radius-host-preload.js',
    '/tmp/radius-content-preload.js',
    true,
    'top-of-window',
    [],
    null,
    'persist:radius-content',
  ) as Record<string, unknown>

  assert.equal(options['profilePersistentTabs'], true)
  assert.deepEqual(options['browserTabSessionOptions'], {
    allowPopups: true,
    allowChromeHistory: true,
    allowChromeSettings: true,
    allowChromeWebUI: true,
    preloadPath: '/tmp/radius-content-preload.js',
    webPreferences: 'enableBlinkFeatures=WebBluetooth,AIPromptAPI,plugins=yes',
    maxTabs: 1,
    partition: 'persist:radius-content',
  })
  assert.equal(options['browserTabSessionWindow'], undefined)

  const popupOptions = buildBrowserWindowOptions(
    undefined,
    '/tmp/radius-host-preload.js',
    '/tmp/radius-content-preload.js',
    true,
    'top-of-window',
    [],
    null,
    'persist:radius-content',
    'page-popup',
  ) as Record<string, unknown>

  assert.equal(popupOptions['profilePersistentTabs'], undefined)
  assert.deepEqual(popupOptions['browserTabSessionOptions'], {
    allowPopups: true,
    allowChromeHistory: true,
    allowChromeSettings: true,
    allowChromeWebUI: true,
    preloadPath: '/tmp/radius-content-preload.js',
    webPreferences: 'enableBlinkFeatures=WebBluetooth,AIPromptAPI,plugins=yes',
    maxTabs: 1,
    partition: 'persist:radius-content',
  })
})

test('Radius projects project identity and tab extras through native WebContents metadata', () => {
  const metadataSync = readRadiusSource('src/renderer/features/tabs/runtime/renderer-tab-metadata-sync-service.ts')
  const tabExtras = readRadiusSource('src/renderer/features/tabs/state/tab-extras-store.ts')

  assert.match(metadataSync, /resolveBrowserShellTabExtrasSync/)
  assert.match(metadataSync, /handle\.setMetadata\?\.\(metadata\)/)
  assert.match(tabExtras, /electronPersistentTab/)
  assert.match(tabExtras, /kind: 'project'/)
  assert.match(tabExtras, /kind: 'group'/)
  assert.match(tabExtras, /kind: pinned \? 'pinned' : 'none'/)
})

test('the deferred sidebar context exposes project attachment actions', () => {
  const tabsContext = readRadiusSource('src/renderer/features/tabs/context/tabs-context.tsx')

  assert.match(
    tabsContext,
    /type TabsBarContextProps = Pick<[\s\S]*?\| 'attachProjectToBrowserTabAndGroup'/,
  )
  assert.match(
    tabsContext,
    /attachProjectToBrowserTabAndGroup: \(\.\.\.args\) =>[\s\S]*?currentActions\(\)\.attachProjectToBrowserTabAndGroup\(\.\.\.args\)/,
  )
})
