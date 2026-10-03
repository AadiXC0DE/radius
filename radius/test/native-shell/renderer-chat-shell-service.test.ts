import assert from 'node:assert/strict'
import test from 'node:test'

import { buildChatPageUrl } from '../../src/shared/chat/chat-url.ts'
import { createEmptyChatConversationsState } from '../../src/renderer/features/chat/context/chat-conversations-state.ts'
import type { BrowserShellChatHostState } from '../../src/renderer/features/chat/host/browser-shell-chat-host-state.ts'
import {
  RendererChatShellService,
  shouldPreserveActiveStreamingChat,
} from '../../src/renderer/features/chat/host/renderer-chat-shell-service.ts'

class MutableSource<T> {
  private readonly listeners = new Set<() => void>()

  constructor(private snapshot: T) {}

  readonly getSnapshot = (): T => this.snapshot

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  set(snapshot: T): void {
    this.snapshot = snapshot
    for (const listener of this.listeners) listener()
  }
}

function chatState(overrides: Partial<BrowserShellChatHostState> = {}): BrowserShellChatHostState {
  return {
    ...createEmptyChatConversationsState(),
    activeBrowserTabId: 7,
    activeBrowserViewContext: {
      id: 'view-1',
      slotId: 'slot-1',
      focusedBrowserTabId: 7,
      visibleBrowserTabIds: [7],
    },
    pendingSeedByBrowserTabId: {},
    pendingSeedMentionContextsByBrowserTabId: {},
    pendingSeedHtmlContentByBrowserTabId: {},
    pendingSeedImageAttachmentsByBrowserTabId: {},
    browserTabs: [{
      tabId: 7,
      title: 'Example',
      url: 'https://example.com',
      active: true,
    }],
    runtimeSelectionRevision: 0,
    conversationFaviconStatusById: {},
    conversationHoverPreviewTextById: {},
    conversationsByScopeId: {
      'no-project:profile-1:session-1': [{
        id: 'conversation-1',
        label: 'Chat',
        createdAt: 1,
        lastUsedAt: 1,
      }],
    },
    projectsById: {},
    ...overrides,
  }
}

test('streaming-chat preservation follows fullscreen and active chat-page semantics', () => {
  assert.equal(shouldPreserveActiveStreamingChat({
    activeConversationId: 'conversation-1',
    activeTabUrl: buildChatPageUrl('conversation-1'),
    status: 'streaming',
  }), true)
  assert.equal(shouldPreserveActiveStreamingChat({
    activeConversationId: 'conversation-1',
    activeTabUrl: 'https://example.com',
    status: 'streaming',
  }), false)
  assert.equal(shouldPreserveActiveStreamingChat({
    activeConversationId: 'conversation-1',
    activeTabUrl: 'https://example.com',
    status: 'streaming',
  }), false)
  assert.equal(shouldPreserveActiveStreamingChat({
    activeConversationId: 'conversation-1',
    activeTabUrl: buildChatPageUrl('conversation-1'),
    status: 'idle',
  }), false)
})
