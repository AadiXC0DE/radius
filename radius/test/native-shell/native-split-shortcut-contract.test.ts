import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function source(relativePath: string): string {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8')
}

test('split shortcut is main-owned and prefers the attached AppKit control', () => {
  const shortcuts = source('src/shared/shortcuts/contracts.ts')
  const main = source('src/main/index.ts')
  const host = source('src/main/features/native-shell/native-browser-shell.ts')
  const bridge = source('src/main/features/native-shell/native-browser-shell-bridge.ts')
  const addon = source('native/macos-native-browser-shell/src/native_browser_shell_bridge.mm')
  const swiftBridge = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeTabsCBridge.swift',
  )
  const controller = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeBrowserShellController.swift',
  )
  const control = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeNavigationChrome.swift',
  )

  assert.match(shortcuts, /id: 'tabs\.split',[\s\S]*?target: 'main'/)
  assert.match(
    main,
    /'tabs\.split': \(options\) => \{[\s\S]*?requestNativeBrowserShellSplitMenu\(window\.webContents\)[\s\S]*?dispatchBrowserShortcut\('tabs\.split'/,
  )
  assert.match(host, /export function requestNativeBrowserShellSplitMenu/)
  assert.match(bridge, /requestNativeBrowserShellSplitMenu/)
  assert.match(bridge, /requestSplitMenu:/)
  assert.match(addon, /RadiusNativeTabsRequestSplitMenu/)
  assert.match(addon, /requestNativeBrowserShellSplitMenu/)
  assert.match(swiftBridge, /@_cdecl\("RadiusNativeTabsRequestSplitMenu"\)/)
  assert.match(controller, /func requestSplitMenuFromShortcut\(\) -> Bool/)
  assert.match(controller, /activePaneToolbarTargetCellId/)
  assert.match(controller, /splitPaneNavigationKey\(cellId: cellId, tabId: tabId\)/)
  assert.match(control, /func openMenuFromShortcut\(\) -> Bool/)
  assert.match(control, /onOpenMenu\?\(button\)/)
})

test('React split shortcut remains available only as the explicit fallback', () => {
  const main = source('src/main/index.ts')
  const tabsContext = source('src/renderer/features/tabs/context/tabs-context.tsx')

  assert.match(main, /if \(requestNativeBrowserShellSplitMenu\(window\.webContents\)\) return/)
  assert.match(main, /dispatchBrowserShortcut\('tabs\.split'/)
  assert.match(
    tabsContext,
    /useBrowserShortcut\('tabs\.split',[\s\S]*?OPEN_ACTIVE_SPLIT_MENU_EVENT/,
  )
})
