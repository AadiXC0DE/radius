import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { parseNativeBrowserShellIntent } from '../../src/shared/native-shell/intents.ts'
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
    sidebarCollapsed: true,
    activeTabId: -4,
    activeUrl: 'u'.repeat(20_000),
    activeAddressDisplayValue: 'New Chat',
    activeAddressEditValue: '',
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
        audible: true,
        muted: false,
        favicons: ['https://example.com/favicon.ico'],
      },
    ],
    tabGroups: [{
      id: 'group-1',
      name: 'Research',
      tabIds: [42, -1],
      collapsed: true,
      pinned: false,
    }],
    splitLayout: {
      slots: [{
        id: 'slot-1',
        root: {
          kind: 'split',
          id: 'split-1',
          axis: 'horizontal',
          children: [
            { kind: 'leaf', id: 'cell-1', tabId: 42 },
            { kind: 'leaf', id: '', tabId: -2 },
          ],
        },
      }],
      activeSlotId: 'slot-1',
      focusedCellId: 'cell-1',
    },
    metrics: { sidebarWidth: 9999, rowHeight: 2 },
    motion: { springDampingRatio: 99, reducedMotion: true },
  })

  assert.equal(state.shellId.length, 256)
  assert.equal(state.profileName.length, 160)
  assert.equal(state.accentColor.length, 16)
  assert.equal(state.sidebarCollapsed, true)
  assert.equal(state.activeTabId, null)
  assert.equal(state.activeUrl.length, 16_384)
  assert.equal(state.activeAddressDisplayValue, 'New Chat')
  assert.equal(state.activeAddressEditValue, '')
  assert.equal(state.canGoBack, true)
  assert.equal(state.canGoForward, false)
  assert.equal(state.loading, true)
  assert.equal(state.tabs.length, 1)
  assert.equal(state.tabs[0]?.tabId, 42)
  assert.equal(state.tabs[0]?.title.length, 1_000)
  assert.equal(state.tabs[0]?.audible, true)
  assert.deepEqual(state.tabs[0]?.favicons, ['https://example.com/favicon.ico'])
  assert.deepEqual(state.tabGroups[0]?.tabIds, [42])
  assert.equal(state.splitLayout.slots[0]?.root.kind, 'split')
  assert.equal(state.metrics.sidebarWidth, 600)
  assert.equal(state.metrics.rowHeight, 20)
  assert.equal(state.motion.springDampingRatio, 2)
  assert.equal(state.motion.reducedMotion, true)
})

test('native shell prefers standalone viewports and retains a compatibility viewport', () => {
  const component = source('src/renderer/features/native-shell/native-browser-shell.tsx')
  const app = source('src/renderer/app/App.tsx')
  const preload = source('src/preload/lib/browser-shell.ts')

  assert.match(component, /window\.webContents\.createViewport|namespace\.createViewport/)
  assert.match(component, /viewport\.bind\(activeWebContents\)/)
  assert.match(component, /<contentview/)
  assert.match(component, /legacyViewport\.bindWebContents\(activeWebContents\)/)
  assert.match(component, /tabGroups: tabGroups\.map/)
  assert.match(component, /splitLayout: \{/)
  assert.match(component, /readCssPixels\('--sidebar-row-height'/)
  assert.match(component, /prefers-reduced-motion/)
  assert.match(component, /activeAddressDisplayValue: internalAddress \? activeTitle : activeUrl/)
  assert.match(component, /activeAddressEditValue: internalAddress \? '' : activeUrl/)
  assert.match(component, /useFindInPageSession\(/)
  assert.match(component, /browser-shell:keybinding-event/)
  assert.match(component, /WEBSITE_KEYBINDING_EVENT/)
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

test('native shell intent parser admits only known tab, group, reorder, and resize operations', () => {
  assert.deepEqual(parseNativeBrowserShellIntent(JSON.stringify({
    shellId: 'shell-1',
    action: 'tab-command',
    tabId: 42,
    command: 'duplicate',
  })), {
    shellId: 'shell-1',
    action: 'tab-command',
    tabId: 42,
    command: 'duplicate',
  })
  assert.deepEqual(parseNativeBrowserShellIntent(JSON.stringify({
    shellId: 'shell-1',
    action: 'resize-sidebar',
    width: 280,
  })), {
    shellId: 'shell-1',
    action: 'resize-sidebar',
    width: 280,
  })
  assert.equal(parseNativeBrowserShellIntent(JSON.stringify({
    shellId: 'shell-1',
    action: 'tab-command',
    tabId: 42,
    command: 'delete-everything',
  })), null)
  assert.equal(parseNativeBrowserShellIntent(JSON.stringify({
    shellId: 'shell-1',
    action: 'resize-sidebar',
    width: 9_999,
  })), null)
})

test('native AppKit shell is backed by the Swift motion and layout library', () => {
  const packageManifest = source(
    'native/macos-native-browser-shell/src/swift/Package.swift',
  )
  const controller = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeBrowserShellController.swift',
  )
  const motion = source(
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusTabMotion.swift',
  )
  const nativeBridge = source(
    'native/macos-native-browser-shell/src/native_browser_shell_bridge.mm',
  )

  assert.match(packageManifest, /github\.com\/b3ll\/Motion/)
  assert.match(controller, /NSVisualEffectView/)
  assert.match(controller, /RadiusTabLayoutEngine\.presentationItems/)
  assert.match(controller, /prefers-reduced-motion|reducedMotion/)
  assert.match(controller, /reorder-tab/)
  assert.match(controller, /group-command/)
  assert.match(controller, /Rename Tab Group/)
  assert.match(controller, /window\.setAccessibilityChildren/)
  assert.match(controller, /accessibilityLabel\(\) -> String\? \{ "Open tabs" \}/)
  assert.match(motion, /SpringAnimation<CGRect>/)
  assert.match(motion, /animation\.velocity = velocity/)
  assert.match(nativeBridge, /RadiusNativeTabsCreate/)
  assert.match(nativeBridge, /RadiusNativeTabsFocusAddress/)
})
