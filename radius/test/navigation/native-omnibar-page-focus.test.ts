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

test('address bar publishes the focus lease and both chat surfaces honor it', () => {
  const addressBar = source('src/renderer/features/navigation/components/address-bar.tsx')
  const browserCellTopBar = source('src/renderer/features/shell/components/browser-cell-top-bar.tsx')
  const browserTopBar = source('src/renderer/features/shell/components/browser-top-bar.tsx')
  const frameContext = source('src/renderer/features/shell/contexts/browser-shell-frame-context.tsx')
  const newtab = source('src/renderer/internal-pages/newtab/NewTab.tsx')
  const chat = source('src/renderer/internal-pages/chat/main.tsx')
  const contract = source('src/shared/internal-pages/contracts/chat.ts')
  const nativeOverlay = source('native/macos-omnibar-overlay/src/omnibar_overlay_bridge.mm')

  assert.match(addressBar, /notifyPageOfNativeOmnibarFocus\(webContents, promptId, true\)/)
  assert.match(addressBar, /notifyPageOfNativeOmnibarFocus\(releasedOwner\.webContents, promptId, false\)/)
  assert.match(addressBar, /suspendPageForNativeOmnibar\(\)/)
  assert.match(addressBar, /element\.blur\(\)/)
  assert.match(addressBar, /currentElement\.focusGuest\?\.\(\)/)
  assert.match(browserCellTopBar, /getContentViewElement=\{frame\.getContentViewElement\}/)
  assert.match(browserTopBar, /getContentViewElement=\{getContentViewElement\}/)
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
