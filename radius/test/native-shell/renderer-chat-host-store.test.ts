import assert from 'node:assert/strict'
import test from 'node:test'

import { getBrowserShellConversationScopeId } from '../../src/shared/chat/conversation-scope.ts'
import { createEmptyChatConversationsState } from '../../src/renderer/features/chat/context/chat-conversations-state.ts'
import {
  RendererChatHostStore,
} from '../../src/renderer/features/chat/host/renderer-chat-host-store.ts'
import type { ProjectTabBindingEvent } from '../../src/renderer/features/tabs/runtime/project-tab-binding-service.ts'

function initialState() {
  return {
    ...createEmptyChatConversationsState(),
    activeBrowserTabId: 7,
    activeBrowserViewContext: {
      id: 'view-1',
      slotId: 'slot-1',
      focusedBrowserTabId: 7,
      visibleBrowserTabIds: [7],
    },
    activeConversationIdByBrowserViewId: { 'view-1': 'side-conversation' },
    modeByBrowserViewId: { 'view-1': 'docked' as const },
    modeByBrowserTabId: {},
    pendingSeedByBrowserTabId: {},
    pendingSeedMentionContextsByBrowserTabId: {},
    pendingSeedHtmlContentByBrowserTabId: {},
    pendingSeedImageAttachmentsByBrowserTabId: {},
    browserTabs: [],
    runtimeSelectionRevision: 0,
    conversationFaviconStatusById: {},
    conversationHoverPreviewTextById: {},
  }
}

test('chat host store starts once and publishes synchronous state updates outside React', () => {
  const projectListeners = new Set<(event: ProjectTabBindingEvent) => void>()
  const persisted: unknown[] = []
  const publishedIndexes: unknown[] = []
  const store = new RendererChatHostStore(
    initialState(),
    undefined,
    {
      subscribe: (listener) => {
        projectListeners.add(listener)
        return () => projectListeners.delete(listener)
      },
    },
    {
      getSnapshot: () => ({}),
      subscribe: () => () => {},
    },
    {
      persist: (state) => { persisted.push(state) },
      publishConversationIndex: async (entries) => { publishedIndexes.push(entries) },
    },
  )
  let notifications = 0
  store.subscribe(() => { notifications += 1 })

  assert.equal(store.start(), true)
  assert.equal(store.start(), false)
  assert.equal(projectListeners.size, 1)
  assert.equal(persisted.length, 1)

  const updated = store.setState((previous) => ({
    ...previous,
    activeBrowserTabId: 8,
  }))
  assert.equal(updated, true)
  assert.equal(store.getSnapshot().activeBrowserTabId, 8)
  assert.equal(notifications, 1)
  assert.equal(persisted.length, 2)
  assert.deepEqual(publishedIndexes, [])

  assert.equal(store.dispose(), true)
  assert.equal(projectListeners.size, 0)
  assert.equal(store.dispose(), false)
})

test('chat host store applies committed project binding events without changing sidechat ownership', () => {
  const state = initialState()
  const previousExtras = {
    profileId: 'profile-1',
    browsingSessionId: 'session-1',
  }
  const sourceScopeId = getBrowserShellConversationScopeId({
    browserTabId: 7,
    ...previousExtras,
  })
  state.tabExtrasById[7] = previousExtras
  state.activeConversationIdByBrowserTabId[7] = 'tab-conversation'
  state.conversationsByScopeId[sourceScopeId] = [{
    id: 'tab-conversation',
    label: 'New Chat',
    createdAt: 1,
    lastUsedAt: 1,
  }]
  const projectListeners = new Set<(event: ProjectTabBindingEvent) => void>()
  const store = new RendererChatHostStore(
    state,
    undefined,
    {
      subscribe: (listener) => {
        projectListeners.add(listener)
        return () => projectListeners.delete(listener)
      },
    },
    {
      getSnapshot: () => ({ 7: previousExtras }),
      subscribe: () => () => {},
    },
    {
      persist: () => {},
      publishConversationIndex: async () => {},
    },
  )
  store.start()
  const event: ProjectTabBindingEvent = {
    kind: 'attached',
    previousExtrasByTabId: { 7: previousExtras },
    tabIds: [7],
    workspace: {
      id: 'workspace-1',
      kind: 'worktree',
      label: 'Repo Worktree',
      rootPath: '/repo/.worktrees/repo-1',
      sourceProjectPath: '/repo',
    },
  }
  for (const listener of projectListeners) listener(event)

  const next = store.getSnapshot()
  const targetScopeId = getBrowserShellConversationScopeId({
    browserTabId: 7,
    projectPath: '/repo/.worktrees/repo-1',
  })
  assert.deepEqual(next.conversationsByScopeId[sourceScopeId], [])
  assert.equal(next.conversationsByScopeId[targetScopeId]?.[0]?.id, 'tab-conversation')
  assert.deepEqual(next.activeConversationIdByBrowserViewId, {
    'view-1': 'side-conversation',
  })
})
