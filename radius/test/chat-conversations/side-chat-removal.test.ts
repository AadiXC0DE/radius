import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { BROWSER_SHORTCUTS, normalizeAcceleratorForCompare } from '../../src/shared/shortcuts/contracts.ts'
import { NATIVE_BROWSER_SHELL_PROTOCOL_VERSION } from '../../src/shared/native-shell/contracts.ts'
import { parseNativeBrowserShellIntent } from '../../src/shared/native-shell/intents.ts'
import { sanitizeNativeBrowserShellState } from '../../src/shared/native-shell/sanitize.ts'
import { isBrowserFocusIntent } from '../../src/shared/tabs/browser-focus-intent.ts'
import { createInitialBrowserShellChatHostState } from '../../src/renderer/features/chat/host/browser-shell-chat-host-state.ts'
import { chatPageSurfaceBinding, RendererChatConversationService } from '../../src/renderer/features/chat/host/renderer-chat-conversation-service.ts'

test('side chat is removed and Command+Shift+E belongs only to the page-chat split', () => {
  const splitAccelerator = normalizeAcceleratorForCompare('CommandOrControl+Shift+E', 'darwin')
  assert.equal(BROWSER_SHORTCUTS.some(shortcut => /side-panel/.test(shortcut.id)), false)
  assert.deepEqual(BROWSER_SHORTCUTS.filter(shortcut => shortcut.accelerator &&
    normalizeAcceleratorForCompare(shortcut.accelerator, 'darwin') === splitAccelerator).map(shortcut => shortcut.id), ['chat.split-with-page'])
  assert.ok(BROWSER_SHORTCUTS.some(shortcut => shortcut.id === 'chat.focus-composer'))
})

test('retired native panel actions and focus targets cannot be revived by stale messages', () => {
  for (const action of ['open-chat-panel', 'chat-panel-command']) {
    assert.equal(parseNativeBrowserShellIntent(JSON.stringify({
      protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
      commandId: 'retired-command', sourceRevision: 1,
      sourceNativeRevision: 1, sourceNativeLayoutRevision: 1,
      shellId: 'owned-test', action, tabId: 1, cellId: null,
      command: 'new-chat', surfaceId: 'sidechat:view', browserViewId: 'view', conversationId: 'chat',
    })), null)
  }
  assert.equal(isBrowserFocusIntent({ requestId: 1, targetTabId: 1, target: 'sidechat' }), false)
  assert.equal(isBrowserFocusIntent({ requestId: 1, targetTabId: 1, target: 'chat-composer' }), true)
})

test('native state discards legacy panel geometry without hiding the browser', () => {
  const state = sanitizeNativeBrowserShellState({
    shellId: 'owned-test', chatPanel: { mode: 'docked', surfaceId: 'sidechat:view' },
  })
  assert.equal('chatPanel' in state, false)
  assert.equal(state.browserContentHidden, false)
})

test('chat-page bindings remain available without side-chat mode or view bindings', () => {
  const state = createInitialBrowserShellChatHostState()
  assert.equal('activeConversationIdByBrowserViewId' in state, false)
  assert.equal('modeByBrowserViewId' in state, false)
  assert.equal('modeByBrowserTabId' in state, false)
  assert.deepEqual(chatPageSurfaceBinding(7, 'conversation'), {
    surfaceId: 'chat-page:7', surfaceKind: 'chat-page', browserTabId: 7, conversationId: 'conversation',
  })
  assert.equal('openDocked' in new RendererChatConversationService(), false)
})

test('dedicated side-chat panels and detached runtime are deleted', () => {
  const root = resolve(import.meta.dirname, '../..')
  for (const path of [
    'src/renderer/features/chat/components/chat-side-panel.tsx',
    'src/renderer/features/chat/components/legacy-chat-side-panel.tsx',
    'src/renderer/features/chat/context/chat-panel-context.tsx',
    'src/renderer/features/chat/host/renderer-native-sidechat-surface-service.ts',
    'native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeChatPanel.swift',
  ]) assert.equal(existsSync(resolve(root, path)), false, path)
})
