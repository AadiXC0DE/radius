import assert from 'node:assert/strict'
import test from 'node:test'

import type { BrowserShellRuntimeSelection } from '../../src/shared/chat/contracts.ts'
import { createInitialBrowserShellChatHostState } from '../../src/renderer/features/chat/host/browser-shell-chat-host-state.ts'
import { RendererChatContextService } from '../../src/renderer/features/chat/host/renderer-chat-context-service.ts'

const runtime: BrowserShellRuntimeSelection = {
  provider: 'pi',
  model: 'gpt-5.4',
  intelligenceLevel: 'high',
  speed: 'standard',
  agentExecutionMode: 'no-project-browsing',
  permissionMode: 'ask',
  chatMode: 'agent',
}

test('chat context resolves chat-page identity and visible page context outside React', () => {
  const conversation = {
    id: 'chat:side',
    label: 'Side chat',
    createdAt: 1,
    lastUsedAt: 2,
    workspace: {
      kind: 'scratch' as const,
      persistenceRootPath: '/tmp/chat-side',
    },
  }
  const browserViewContext = {
    id: 'view-1',
    slotId: 'slot-1',
    focusedBrowserTabId: 8,
    visibleBrowserTabIds: [7, 8],
  }
  const state = {
    ...createInitialBrowserShellChatHostState(),
    activeBrowserTabId: 8,
    activeBrowserViewContext: browserViewContext,
    conversationsByScopeId: { scope: [conversation] },
    browserTabs: [
      { tabId: 7, title: 'Chat', url: 'radius://chat/?id=chat%3Aside', active: false },
      { tabId: 8, title: 'Reference', url: 'https://example.com/reference', active: true },
    ],
  }
  const service = new RendererChatContextService(
    { getSnapshot: () => state },
    { getExtras: () => ({ profileId: 'profile-1', browsingSessionId: 'session-1' }) },
    { getRuntimeSelection: () => runtime },
  )

  const context = service.resolveChatContext({
    browserTabId: 8,
    scopeId: 'scope',
    conversation,
    browserViewContext,
  })

  assert.equal(context?.surfaceMode, 'chat-page')
  assert.equal(context?.identity.persistenceRootPath, '/tmp/chat-side')
  assert.equal(context?.currentBrowserTab?.tabId, '8')
  assert.deepEqual(context?.visibleBrowserTabs?.map((tab) => tab.tabId), ['7', '8'])
  assert.deepEqual(context?.openBrowserTabs.map((tab) => tab.tabId), ['7', '8'])
  assert.deepEqual(context?.runtime, runtime)
})

test('dismissed chat page context does not remove explicit open-tab context', () => {
  const conversation = {
    id: 'chat:dismissed',
    label: 'Dismissed',
    createdAt: 1,
    lastUsedAt: 2,
  }
  const state = {
    ...createInitialBrowserShellChatHostState(),
    activeBrowserTabId: 9,
    conversationsByScopeId: { scope: [conversation] },
    dismissedCurrentTabByConversationId: { [conversation.id]: true as const },
    browserTabs: [
      { tabId: 9, title: 'Reference', url: 'https://example.com', active: true },
    ],
  }
  const service = new RendererChatContextService(
    { getSnapshot: () => state },
    { getExtras: () => undefined },
    { getRuntimeSelection: () => runtime },
  )

  const context = service.resolveChatContext({
    browserTabId: 9,
    scopeId: 'scope',
    conversation,
  })

  assert.equal(context?.surfaceMode, 'chat-page')
  assert.equal(context?.currentBrowserTab, undefined)
  assert.equal(context?.visibleBrowserTabs, undefined)
  assert.deepEqual(context?.openBrowserTabs.map((tab) => tab.tabId), ['9'])
})

test('sticky page cards retain native identity while the harness follows the live redirect', () => {
  const conversation = { id: 'chat:redirect', label: 'Redirect', createdAt: 1, lastUsedAt: 2 }
  const state = {
    ...createInitialBrowserShellChatHostState(),
    browserTabs: [{ tabId: 8, browserTabId: 108, title: 'Live', url: 'https://example.test/redirected', active: true }],
    displayedCurrentTabByConversationId: {
      [conversation.id]: { tabId: '8', title: 'Sticky', url: 'https://example.test/' },
    },
  }
  const service = new RendererChatContextService(
    { getSnapshot: () => state },
    { getExtras: () => undefined },
    { getRuntimeSelection: () => runtime },
  )
  const context = service.resolveChatContext({ browserTabId: 8, scopeId: 'scope', conversation })
  assert.equal(context?.currentBrowserTab?.url, 'https://example.test/')
  assert.equal(context?.currentBrowserTab?.browserTabId, '108')
  assert.equal(context?.browserUrl, 'https://example.test/redirected')
})
