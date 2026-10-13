import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function source(relativePath: string): string {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8')
}

test('sidebar toggle is main-owned and enters the attached Swift shell directly', () => {
  const shortcuts = source('src/shared/shortcuts/contracts.ts')
  const main = source('src/main/index.ts')
  const host = source('src/main/features/native-shell/native-browser-shell.ts')
  const bridge = source('src/main/features/native-shell/native-browser-shell-bridge.ts')
  const addon = source('native/macos-native-browser-shell/src/native_browser_shell_bridge.mm')
  const controller = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeBrowserShellController.swift',
  )

  assert.match(shortcuts, /id: 'sidebar\.toggle',[\s\S]*?target: 'main'/)
  assert.match(
    main,
    /'sidebar\.toggle': \(options\) => \{[\s\S]*?getNativeBrowserShellIdForWebContents\(sender\)[\s\S]*?requestNativeBrowserShellSidebarToggle\(sender\)[\s\S]*?return/,
  )
  assert.match(main, /dispatchBrowserShortcut\('sidebar\.toggle'/)
  assert.match(host, /export function requestNativeBrowserShellSidebarToggle/)
  assert.match(bridge, /requestSidebarToggle:/)
  assert.match(addon, /RadiusNativeTabsRequestSidebarToggle/)
  assert.match(addon, /requestNativeBrowserShellSidebarToggle/)
  assert.match(controller, /func requestSidebarToggleFromShortcut\(\) -> Bool/)
  assert.match(controller, /toggleSidebarCollapsed\(\)/)
  assert.match(controller, /emit\(\.setSidebarCollapsed\(collapsed: collapsed\)\)/)
})

test('App.tsx registers sidebar toggle only inside the explicit React fallback', () => {
  const app = source('src/renderer/app/App.tsx')
  const legacySidebarEntryPoints = source(
    'src/renderer/app/legacy-sidebar-entry-points.tsx',
  )

  assert.match(app, /import\('\.\/legacy-sidebar-entry-points'\)/)
  assert.match(
    app,
    /!isStandaloneWindow && isSidebar \? \([\s\S]*?<LegacySidebarEntryPoints/,
  )
  assert.doesNotMatch(app, /useNativeBrowserShell/)
  assert.doesNotMatch(app, /function LegacySidebarToggleShortcut/)
  assert.match(legacySidebarEntryPoints, /function LegacySidebarToggleShortcut/)
  assert.match(
    legacySidebarEntryPoints,
    /useBrowserShortcut\('sidebar\.toggle', onTrigger\)/,
  )
  assert.doesNotMatch(
    app,
    /useBrowserShortcut\('sidebar\.toggle', \(\) =>/,
  )
})
