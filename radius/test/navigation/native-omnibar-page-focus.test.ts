import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { NativeOmnibarPageFocusLease } from '@renderer/features/navigation/lib/native-omnibar-page-focus'

const repoRoot = resolve(import.meta.dirname, '../..')

function source(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

test('native omnibar page focus lease ignores stale prompt cleanup', () => {
  const lease = new NativeOmnibarPageFocusLease()

  assert.equal(lease.update({ promptId: 'first', active: true }), true)
  assert.equal(lease.update({ promptId: 'second', active: true }), true)
  assert.equal(lease.update({ promptId: 'first', active: false }), true)
  assert.equal(lease.isActive(), true)
  assert.equal(lease.update({ promptId: 'second', active: false }), false)
})

test('window services publish the focus lease and both chat surfaces honor it', () => {
  const addressBar = source('src/renderer/features/navigation/components/address-bar.tsx')
  const controller = source(
    'src/renderer/features/navigation/services/renderer-omnibox-window-controller.ts',
  )
  const applicationController = source(
    'src/renderer/features/native-shell/native-browser-shell-application-controller.ts',
  )
  const lifecycle = source(
    'src/renderer/features/navigation/services/renderer-omnibox-session-lifecycle.ts',
  )
  const contentRuntime = source(
    'src/renderer/features/tabs/runtime/renderer-tab-content-runtime-service.ts',
  )
  const activeContentViewCommands = source(
    'src/renderer/features/tabs/runtime/renderer-active-contentview-command-service.ts',
  )
  const contentRuntimeHook = source(
    'src/renderer/features/tabs/hooks/use-contentview-runtime.ts',
  )
  const frameContext = source('src/renderer/features/shell/contexts/browser-shell-frame-context.tsx')
  const newtab = source('src/renderer/internal-pages/newtab/NewTab.tsx')
  const chat = source('src/renderer/internal-pages/chat/main.tsx')
  const contract = source('src/shared/internal-pages/contracts/chat.ts')
  const nativeOverlay = source('native/macos-omnibar-overlay/src/omnibar_overlay_bridge.mm')

  assert.doesNotMatch(addressBar, /notifyPageOfNativeOmnibarFocus/)
  assert.doesNotMatch(addressBar, /getContentViewElement:/)
  assert.doesNotMatch(addressBar, /nativeOmniboxActivation|native-application-owned/)
  assert.match(addressBar, /nativeOmniboxWindowController\.update\(nativeOmniboxSurfaceOwner/)
  assert.match(applicationController, /this\.environment\.omnibox\.update\(this\.omniboxSurfaceOwner/)
  assert.match(controller, /notifyPageFocusChanged: \(webContents, promptId, active\)/)
  assert.match(controller, /getOmniboxContentViewElement\(tabId\)/)
  assert.match(controller, /onPageFocusSuspended:/)
  assert.match(controller, /onPageFocusRestored:/)
  assert.match(lifecycle, /suspendedContentView\?\.blur\(\)/)
  assert.match(lifecycle, /currentElement\.focusGuest\?\.\(\)/)
  assert.match(contentRuntime, /getOmniboxContentViewElement/)
  assert.match(contentRuntimeHook, /rendererContentViewRegistryService\.forOwner\(tabContentRuntimeOwner\)/)
  assert.match(contentRuntimeHook, /activeContentViewCommands: \{\s*buildHandlers: buildNewtabCommands,/)
  assert.doesNotMatch(contentRuntimeHook, /activeContentViewCommandCleanupRef/)
  assert.doesNotMatch(contentRuntimeHook, /bindNewtabCommandListeners/)
  assert.match(activeContentViewCommands, /subscribeActiveChange/)
  assert.match(activeContentViewCommands, /boundWebContentsId === activeTabId/)
  assert.match(activeContentViewCommands, /bindActiveContentViewCommandListeners/)
  assert.match(contentRuntimeHook, /omnibox: \{\s*navigate: loadAddress,/)
  assert.match(contentRuntime, /this\.contentViews\.getActive\(\)/)
  assert.match(frameContext, /getContentViewElement: \(\) => ContentViewElement \| null/)
  assert.match(newtab, /omnibarFocusLeaseRef\.current\.isActive\(\)/)
  assert.match(newtab, /pendingInputFocusRef\.current = true/)
  assert.match(newtab, /wasActive && pendingInputFocusRef\.current/)
  assert.match(newtab, /'newtab:omnibar-focus-changed'/)
  assert.match(chat, /omnibarFocusLeaseRef\.current\.isActive\(\)/)
  assert.match(chat, /pendingChatInputFocusRef\.current = true/)
  assert.match(chat, /wasActive && pendingChatInputFocusRef\.current/)
  assert.match(chat, /'newtab:omnibar-focus-changed'/)
  assert.match(contract, /'newtab:omnibar-focus-changed'/)
  assert.match(nativeOverlay, /NSEventMaskKeyDown/)
  assert.match(nativeOverlay, /@selector\(paste:\)/)
  assert.match(nativeOverlay, /sendAction:action to:editor/)
})
