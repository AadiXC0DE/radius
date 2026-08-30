import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { sanitizeNativeBrowserShellState } from '../../src/shared/native-shell/sanitize.ts'

const repoRoot = resolve(import.meta.dirname, '../..')

function source(relativePath: string): string {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8')
}

test('native browser shell state rejects invalid tab identities and caps untrusted strings', () => {
  const state = sanitizeNativeBrowserShellState({
    shellId: 's'.repeat(300),
    profileName: 'p'.repeat(200),
    accentColor: '#123456-with-extra-data',
    activeTabId: -4,
    activeUrl: 'u'.repeat(20_000),
    canGoBack: 1,
    canGoForward: 0,
    loading: 'yes',
    tabs: [
      { tabId: -1, title: 'invalid' },
      {
        tabId: 42,
        title: 't'.repeat(1_200),
        url: 'https://example.com',
        active: true,
        pinned: false,
        loading: true,
      },
    ],
  })

  assert.equal(state.shellId.length, 256)
  assert.equal(state.profileName.length, 160)
  assert.equal(state.accentColor.length, 16)
  assert.equal(state.activeTabId, null)
  assert.equal(state.activeUrl.length, 16_384)
  assert.equal(state.canGoBack, true)
  assert.equal(state.canGoForward, false)
  assert.equal(state.loading, true)
  assert.equal(state.tabs.length, 1)
  assert.equal(state.tabs[0]?.tabId, 42)
  assert.equal(state.tabs[0]?.title.length, 1_000)
})

test('native shell prefers standalone viewports and retains a compatibility viewport', () => {
  const component = source('src/renderer/features/native-shell/native-browser-shell.tsx')
  const app = source('src/renderer/app/App.tsx')
  const preload = source('src/preload/lib/browser-shell.ts')

  assert.match(component, /window\.webContents\.createViewport|namespace\.createViewport/)
  assert.match(component, /viewport\.bind\(activeWebContents\)/)
  assert.match(component, /<contentview/)
  assert.match(component, /legacyViewport\.bindWebContents\(activeWebContents\)/)
  assert.match(app, /VITE_RADIUS_NATIVE_SHELL === '1'/)
  assert.match(app, /onUnavailable=\{handleNativeShellUnavailable\}/)
  assert.match(preload, /showNativeBrowserShell/)
  assert.match(preload, /focusNativeBrowserShellAddress/)
  assert.match(preload, /onNativeBrowserShellIntent/)
})

test('main process scopes native shell updates and intents to the owning renderer', () => {
  const main = source('src/main/features/native-shell/native-browser-shell.ts')

  assert.match(main, /const owners = new Map<string, NativeBrowserShellOwner>\(\)/)
  assert.match(main, /existingOwner\.sender\.id !== sender\.id/)
  assert.match(main, /owners\.get\(state\.shellId\)\?\.sender === event\.sender/)
  assert.match(main, /owners\.get\(shellId\)\?\.sender !== event\.sender/)
  assert.match(main, /bridge\.focusAddress\(shellId\)/)
  assert.match(main, /sender\.once\('destroyed', onDestroyed\)/)
})

test('native AppKit shell exposes browser navigation and tab controls', () => {
  const native = source(
    'native/macos-native-browser-shell/src/native_browser_shell_bridge.mm',
  )

  assert.match(native, /@selector\(newTab:\)/)
  assert.match(native, /@selector\(goBack:\)/)
  assert.match(native, /@selector\(goForward:\)/)
  assert.match(native, /@selector\(reload:\)/)
  assert.match(native, /@selector\(navigate:\)/)
  assert.match(native, /@selector\(activateTab:\)/)
  assert.match(native, /@selector\(closeTab:\)/)
  assert.match(native, /FocusNativeBrowserShellAddress/)
  assert.match(native, /mouseDownCanMoveWindow/)
  assert.match(native, /NSAccessibilityToolbarRole/)
  assert.match(native, /accessibilityChildren/)
  assert.match(native, /NSVisualEffectMaterialSidebar/)
})
