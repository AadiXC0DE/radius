import assert from 'node:assert/strict'
import test from 'node:test'

import {
  findConversationForTab,
  scopeRootForConversation,
} from '../../src/renderer/features/chat/host/browser-shell-chat-host-selectors.ts'

test('findConversationForTab reads matching conversation without mutating selection', () => {
  const state = {
    conversationsByScopeId: {
      'browser-shell:project:/tmp/project': [
        {
          id: 'chat:one',
          label: 'One',
          createdAt: 1,
          lastUsedAt: 1,
        },
      ],
    },
    conversationHistoryByScopeId: {},
    dismissedCurrentTabByConversationId: {},
    displayedCurrentTabByConversationId: {},
    projectsById: {},
    activeConversationIdByBrowserTabId: {},
    tabExtrasById: {},
    activeBrowserTabId: null,
    activeBrowserViewContext: null,
    activeConversationIdByBrowserViewId: {},
    modeByBrowserViewId: {},
    modeByBrowserTabId: {},
    pendingSeedByBrowserTabId: {},
    pendingSeedMentionContextsByBrowserTabId: {},
    pendingSeedHtmlContentByBrowserTabId: {},
    pendingSeedImageAttachmentsByBrowserTabId: {},
    browserTabs: [],
    runtimeByConversationId: {},
    runtimeStatusByConversationId: {},
    runtimeSelectionRevision: 0,
    conversationFaviconStatusById: {},
    conversationHoverPreviewTextById: {},
  }

  const identity = findConversationForTab(
    state,
    {
      browserTabId: 7,
      conversationId: 'chat:one',
      projectPath: '/tmp/project',
    },
    undefined,
  )

  assert.equal(identity?.browserTabId, 7)
  assert.equal(identity?.conversation.id, 'chat:one')
  assert.deepEqual(state.activeConversationIdByBrowserTabId, {})
})

test('scopeRootForConversation prefers durable scratch workspace roots over tab ids', () => {
  const roots = scopeRootForConversation({
    conversationId: 'chat:one',
    browserTabId: 99,
    profileId: 'default',
    workspace: {
      kind: 'scratch',
      scratchId: 'scratch:chat:one',
      persistenceRootPath: 'browser-shell:scratch:default:conversation:chat:one',
    },
  })

  assert.equal(roots.persistenceRootPath, 'browser-shell:scratch:default:conversation:chat:one')
})

test('scopeRootForConversation keeps the legacy tab-id root when no durable root exists', () => {
  const roots = scopeRootForConversation({
    conversationId: 'chat:legacy',
    browserTabId: 7,
    profileId: 'default',
    workspace: {
      kind: 'scratch',
      scratchId: 'scratch:chat:legacy',
    },
  })

  assert.equal(roots.persistenceRootPath, 'browser-shell:scratch:default:tab-7:chat:legacy')
})
