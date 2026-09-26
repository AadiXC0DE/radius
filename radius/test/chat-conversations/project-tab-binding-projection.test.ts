import assert from 'node:assert/strict'
import test from 'node:test'

import { getBrowserShellConversationScopeId } from '../../src/shared/chat/conversation-scope.ts'
import { createEmptyChatConversationsState } from '../../src/renderer/features/chat/context/chat-conversations-state.ts'
import {
  applyProjectTabBindingEventToChatHostState,
  type ChatHostReducerDeps,
} from '../../src/renderer/features/chat/host/browser-shell-chat-host-reducer.ts'
import type { BrowserShellChatHostState } from '../../src/renderer/features/chat/host/browser-shell-chat-host-state.ts'

const REDUCER_DEPS: ChatHostReducerDeps = {
  normalizeRuntimeProvider: (provider) => provider ?? 'openai-codex',
  defaultModelForProvider: () => 'gpt-5',
  defaultIntelligenceLevel: 'medium',
  defaultSpeed: 'standard',
  credentialSourceForRuntimeModel: () => undefined,
  normalizeIntelligenceLevel: () => 'medium',
  normalizeSpeed: () => 'standard',
}

function hostState(): BrowserShellChatHostState {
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
    modeByBrowserViewId: { 'view-1': 'docked' },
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

test('project attachment migrates only the tab-bound conversation and preserves sidechat binding', () => {
  const state = hostState()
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

  const next = applyProjectTabBindingEventToChatHostState(state, {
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
  }, REDUCER_DEPS, 10)

  const targetScopeId = getBrowserShellConversationScopeId({
    browserTabId: 7,
    projectPath: '/repo/.worktrees/repo-1',
  })
  assert.deepEqual(next.conversationsByScopeId[sourceScopeId], [])
  assert.equal(next.conversationsByScopeId[targetScopeId]?.[0]?.id, 'tab-conversation')
  assert.equal(next.conversationsByScopeId[targetScopeId]?.[0]?.workspace?.kind, 'project')
  assert.equal(next.tabExtrasById[7]?.workspaceId, 'workspace-1')
  assert.equal(next.runtimeByConversationId['tab-conversation']?.agentExecutionMode, 'project')
  assert.deepEqual(next.activeConversationIdByBrowserViewId, { 'view-1': 'side-conversation' })
})

test('worktree rename updates project and tab labels without moving conversation scopes', () => {
  const state = hostState()
  const scopeId = getBrowserShellConversationScopeId({ browserTabId: 7, projectPath: '/repo' })
  state.projectsById['project:%2Frepo'] = {
    id: 'project:%2Frepo',
    rootPath: '/repo',
    label: 'Old',
    kind: 'worktree',
    workspaceId: 'workspace-1',
    createdAt: 1,
    lastUsedAt: 1,
  }
  state.tabExtrasById[7] = { projectPath: '/repo', projectLabel: 'Old' }
  state.conversationsByScopeId[scopeId] = [{
    id: 'conversation-1',
    label: 'Chat',
    createdAt: 1,
    lastUsedAt: 1,
  }]

  const next = applyProjectTabBindingEventToChatHostState(state, {
    kind: 'renamed',
    previousExtrasByTabId: { 7: state.tabExtrasById[7] },
    tabIds: [7],
    workspace: {
      id: 'workspace-1',
      kind: 'worktree',
      label: 'Renamed',
      rootPath: '/repo',
    },
  }, REDUCER_DEPS, 10)

  assert.equal(next.projectsById['project:%2Frepo']?.label, 'Renamed')
  assert.equal(next.tabExtrasById[7]?.projectLabel, 'Renamed')
  assert.strictEqual(next.conversationsByScopeId[scopeId], state.conversationsByScopeId[scopeId])
  assert.deepEqual(next.activeConversationIdByBrowserViewId, state.activeConversationIdByBrowserViewId)
})
