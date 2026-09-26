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
    activeConversationIdByBrowserViewId: { 'view-1': 'conversation-1' },
    modeByBrowserViewId: { 'view-1': 'docked' },
    modeByBrowserTabId: {},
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
    mode: 'closed',
    status: 'streaming',
  }), true)
  assert.equal(shouldPreserveActiveStreamingChat({
    activeConversationId: 'conversation-1',
    activeTabUrl: 'https://example.com',
    mode: 'fullscreen',
    status: 'streaming',
  }), true)
  assert.equal(shouldPreserveActiveStreamingChat({
    activeConversationId: 'conversation-1',
    activeTabUrl: 'https://example.com',
    mode: 'docked',
    status: 'streaming',
  }), false)
  assert.equal(shouldPreserveActiveStreamingChat({
    activeConversationId: 'conversation-1',
    activeTabUrl: buildChatPageUrl('conversation-1'),
    mode: 'fullscreen',
    status: 'idle',
  }), false)
})

test('chat shell service derives state and routes panel commands outside React', async () => {
  const state = new MutableSource(chatState())
  const extras = new MutableSource({
    7: { profileId: 'profile-1', browsingSessionId: 'session-1' },
  })
  const openDockedCalls: unknown[][] = []
  const newChatCalls: unknown[][] = []
  const clearedPendingSeedTabIds: number[] = []
  const stoppedSessions: unknown[][] = []
  let closeCalls = 0
  const service = new RendererChatShellService(state, extras, {
    clearPendingSeedForBrowserTab: (browserTabId) => {
      clearedPendingSeedTabIds.push(browserTabId)
      return true
    },
    close: () => {
      closeCalls += 1
      return true
    },
    createConversationForBrowserView: (...args) => {
      newChatCalls.push(args)
      return {
        browserTabId: 7,
        scopeId: 'no-project:profile-1:session-1',
        conversation: {
          id: 'conversation-2',
          label: 'New Chat',
          createdAt: 2,
          lastUsedAt: 2,
        },
      }
    },
    openDocked: (...args) => {
      openDockedCalls.push(args)
      return null
    },
    selectConversationForTab: () => null,
  }, async (...args) => {
    stoppedSessions.push(args)
  })
  const snapshots: ReturnType<typeof service.getSnapshot>[] = []
  const unsubscribe = service.subscribe(() => snapshots.push(service.getSnapshot()))

  assert.deepEqual(service.getSnapshot(), {
    mode: 'docked',
    activeBrowserTabId: 7,
    activeBrowserViewId: 'view-1',
    activeBrowserViewContext: state.getSnapshot().activeBrowserViewContext,
    activeConversationId: 'conversation-1',
    surfaceId: 'sidechat:view-1',
    preserveActiveStreamingChat: false,
    projectsById: {},
    revision: 1,
  })
  assert.deepEqual(service.getFinderTargetState(), {
    conversationsByScopeId: state.getSnapshot().conversationsByScopeId,
    conversationHistoryByScopeId: {},
    projectsById: {},
    tabExtrasById: extras.getSnapshot(),
  })

  service.openDocked(undefined, 7, state.getSnapshot().activeBrowserViewContext)
  assert.equal(openDockedCalls.length, 1)
  assert.equal(service.close(), true)
  assert.equal(closeCalls, 1)
  assert.equal(await service.executePanelCommand('close', {
    surfaceId: 'sidechat:view-1',
    browserViewId: 'view-1',
    conversationId: 'conversation-1',
  }, {
    tabs: [],
    splitTabWithTab: async () => {},
    splitTabWithUrl: async () => null,
  }), true)
  assert.equal(closeCalls, 2)
  assert.equal(await service.executePanelCommand('close', {
    surfaceId: 'sidechat:stale-view',
    browserViewId: 'stale-view',
    conversationId: 'conversation-1',
  }, {
    tabs: [],
    splitTabWithTab: async () => {},
    splitTabWithUrl: async () => null,
  }), false)
  assert.equal(await service.executePanelCommand('new-chat', {
    surfaceId: 'sidechat:view-1',
    browserViewId: 'view-1',
    conversationId: 'conversation-1',
  }, {
    tabs: [],
    splitTabWithTab: async () => {},
    splitTabWithUrl: async () => null,
  }), true)
  assert.deepEqual(stoppedSessions, [[
    'no-project:profile-1:session-1',
    'conversation-1',
    undefined,
  ]])
  assert.deepEqual(clearedPendingSeedTabIds, [7])
  assert.equal(newChatCalls.length, 1)
  assert.equal(newChatCalls[0]?.[0]?.label, 'New Chat')
  assert.equal(newChatCalls[0]?.[2], 'docked')

  state.set(chatState({
    modeByBrowserViewId: { 'view-1': 'fullscreen' },
    conversationFaviconStatusById: { 'conversation-1': 'streaming' },
    projectsById: {
      project: {
        id: 'project',
        rootPath: '/repo',
        label: 'Repo',
        createdAt: 1,
        lastUsedAt: 1,
      },
    },
  }))
  assert.equal(service.getSnapshot().mode, 'fullscreen')
  assert.equal(service.getSnapshot().preserveActiveStreamingChat, true)
  assert.equal(service.getSnapshot().projectsById.project?.label, 'Repo')

  service.openDocked()
  assert.equal(openDockedCalls.length, 2)
  assert.equal(service.getSnapshot().mode, 'fullscreen')
  assert.equal(snapshots.length, 1)

  unsubscribe()
  service.dispose()
})
