import assert from 'node:assert/strict'
import test from 'node:test'

import { buildChatPageUrl } from '../../src/shared/chat/chat-url.ts'
import { createEmptyChatConversationsState } from '../../src/renderer/features/chat/context/chat-conversations-state.ts'
import {
  RendererChatConversationService,
} from '../../src/renderer/features/chat/host/renderer-chat-conversation-service.ts'
import type { BrowserShellChatHostState } from '../../src/renderer/features/chat/host/browser-shell-chat-host-state.ts'
import type {
  RendererChatHostStateUpdate,
} from '../../src/renderer/features/chat/host/renderer-chat-host-store.ts'
import type {
  BrowserShellTabExtras,
} from '../../src/renderer/features/tabs/state/tab-extras-store.ts'

class MutableChatState {
  constructor(private snapshot: BrowserShellChatHostState) {}

  readonly getSnapshot = (): BrowserShellChatHostState => this.snapshot

  readonly setState = (update: RendererChatHostStateUpdate): boolean => {
    const next = typeof update === 'function' ? update(this.snapshot) : update
    if (next === this.snapshot) return false
    this.snapshot = next
    return true
  }
}

class MutableTabExtras {
  constructor(private snapshot: Record<number, BrowserShellTabExtras | undefined>) {}

  readonly getSnapshot = (): Record<number, BrowserShellTabExtras | undefined> => this.snapshot

  readonly getExtras = (tabId: number): BrowserShellTabExtras | undefined => this.snapshot[tabId]

  readonly updateExtras = (
    tabId: number,
    patch: Partial<BrowserShellTabExtras>,
  ): BrowserShellTabExtras => {
    const next = { ...this.snapshot[tabId], ...patch }
    this.snapshot = { ...this.snapshot, [tabId]: next }
    return next
  }

  readonly removeExtras = (tabId: number): void => {
    const { [tabId]: _removed, ...rest } = this.snapshot
    void _removed
    this.snapshot = rest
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
    activeConversationIdByBrowserViewId: {},
    modeByBrowserViewId: {},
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
    ...overrides,
  }
}

test('docked chat materializes and binds a conversation without a React owner', () => {
  const state = new MutableChatState(chatState())
  const extras = new MutableTabExtras({
    7: {
      profileId: 'profile-1',
      browsingSessionId: 'session-1',
      persistenceRootPath: '/tmp/chat-7',
    },
  })
  const service = new RendererChatConversationService(
    state,
    extras,
    () => 100,
    () => 'chat:generated',
  )

  const identity = service.openDocked('  explain this page  ', 7)

  assert.equal(identity?.browserTabId, 7)
  assert.equal(identity?.conversation.id, 'chat:generated')
  assert.equal(identity?.conversation.label, 'New Chat')
  assert.equal(identity?.conversation.workspace?.kind, 'scratch')
  assert.equal(identity?.conversation.workspace?.persistenceRootPath, '/tmp/chat-7')
  assert.equal(state.getSnapshot().activeConversationIdByBrowserViewId['view-1'], 'chat:generated')
  assert.equal(state.getSnapshot().modeByBrowserViewId['view-1'], 'docked')
  assert.equal(state.getSnapshot().modeByBrowserTabId[7], 'docked')
  assert.equal(state.getSnapshot().pendingSeedByBrowserTabId[7], 'explain this page')
  assert.equal(extras.getExtras(7)?.activeConversationId, undefined)
})

test('sidechat opened from a chat page binds to the visible browser page', () => {
  const state = new MutableChatState(chatState({
    activeBrowserTabId: 11,
    activeBrowserViewContext: {
      id: 'split-view',
      slotId: 'split-slot',
      focusedBrowserTabId: 11,
      visibleBrowserTabIds: [11, 12],
    },
    browserTabs: [
      {
        tabId: 11,
        title: 'Chat page',
        url: buildChatPageUrl('chat:page'),
        active: true,
      },
      {
        tabId: 12,
        title: 'Reference',
        url: 'https://example.com/reference',
        active: false,
      },
    ],
  }))
  const extras = new MutableTabExtras({
    11: { profileId: 'profile-1' },
    12: { profileId: 'profile-1', projectPath: '/repo', projectLabel: 'Repo' },
  })
  const service = new RendererChatConversationService(
    state,
    extras,
    () => 200,
    () => 'chat:side',
  )

  const identity = service.openDocked(undefined, 11, state.getSnapshot().activeBrowserViewContext)

  assert.equal(identity?.browserTabId, 12)
  assert.equal(identity?.conversation.id, 'chat:side')
  assert.equal(identity?.conversation.workspace?.kind, 'project')
  assert.equal(state.getSnapshot().activeConversationIdByBrowserViewId['split-view'], 'chat:side')
  assert.equal(state.getSnapshot().modeByBrowserTabId[12], 'docked')
})

test('panel opening reuses the view conversation but never aliases its chat page', () => {
  const existingConversation = {
    id: 'chat:existing',
    label: 'Existing',
    createdAt: 1,
    lastUsedAt: 2,
  }
  const state = new MutableChatState(chatState({
    activeConversationIdByBrowserViewId: { 'view-1': 'chat:existing' },
    conversationsByScopeId: {
      'no-project:profile-1:conversation': [existingConversation],
    },
  }))
  const extras = new MutableTabExtras({ 7: { profileId: 'profile-1' } })
  const service = new RendererChatConversationService(
    state,
    extras,
    () => 300,
    () => 'chat:new',
  )

  const reused = service.openFullscreen(undefined, 7)
  assert.equal(reused?.conversation.id, 'chat:existing')
  assert.equal(state.getSnapshot().modeByBrowserViewId['view-1'], 'fullscreen')

  state.setState((previous) => ({
    ...previous,
    browserTabs: [{
      tabId: 7,
      title: 'Existing chat page',
      url: buildChatPageUrl('chat:existing'),
      active: true,
    }],
  }))
  const separate = service.openDocked(undefined, 7)
  assert.equal(separate?.conversation.id, 'chat:new')
  assert.equal(state.getSnapshot().activeConversationIdByBrowserViewId['view-1'], 'chat:new')
})

test('panel opening is a no-op without a live browser target', () => {
  const state = new MutableChatState(chatState({
    activeBrowserTabId: null,
    activeBrowserViewContext: null,
    browserTabs: [],
  }))
  const service = new RendererChatConversationService(
    state,
    new MutableTabExtras({}),
    () => 400,
    () => 'chat:unused',
  )

  assert.equal(service.openDocked(), null)
  assert.deepEqual(state.getSnapshot().conversationsByScopeId, {})
})

test('closing the active panel clears its view and tab modes outside React', () => {
  const state = new MutableChatState(chatState({
    modeByBrowserViewId: { 'view-1': 'docked' },
    modeByBrowserTabId: { 7: 'docked' },
    pendingSeedByBrowserTabId: { 7: 'pending' },
    pendingSeedMentionContextsByBrowserTabId: { 7: [{ kind: 'file', path: '/tmp/a' }] },
    pendingSeedHtmlContentByBrowserTabId: { 7: '<p>pending</p>' },
    pendingSeedImageAttachmentsByBrowserTabId: { 7: [] },
  }))
  const service = new RendererChatConversationService(
    state,
    new MutableTabExtras({ 7: { profileId: 'profile-1' } }),
  )

  assert.equal(service.close(), true)
  assert.equal(state.getSnapshot().modeByBrowserViewId['view-1'], 'closed')
  assert.equal(state.getSnapshot().modeByBrowserTabId[7], 'closed')
  assert.equal(state.getSnapshot().pendingSeedByBrowserTabId[7], null)
  assert.deepEqual(state.getSnapshot().pendingSeedMentionContextsByBrowserTabId[7], [])
  assert.equal(state.getSnapshot().pendingSeedHtmlContentByBrowserTabId[7], undefined)
  assert.deepEqual(state.getSnapshot().pendingSeedImageAttachmentsByBrowserTabId[7], [])
  assert.equal(service.close(), false)
})

test('conversation presentation and draft mutations are owned outside React', () => {
  const conversation = {
    id: 'chat:existing',
    label: 'New Chat',
    labelSource: 'default' as const,
    createdAt: 10,
    lastUsedAt: 10,
    inputState: {
      inputValue: 'before',
      inputHtmlValue: '<p>before</p>',
    },
  }
  const state = new MutableChatState(chatState({
    conversationsByScopeId: { scope: [conversation] },
  }))
  const service = new RendererChatConversationService(
    state,
    new MutableTabExtras({ 7: { profileId: 'profile-1' } }),
    () => 500,
  )

  assert.equal(service.setConversationFaviconStatus(conversation.id, 'streaming'), true)
  assert.equal(state.getSnapshot().conversationFaviconStatusById[conversation.id], 'streaming')
  assert.equal(service.setConversationFaviconStatus(conversation.id, 'streaming'), false)

  assert.equal(service.setConversationHoverPreviewText(conversation.id, '  main  '), true)
  assert.equal(state.getSnapshot().conversationHoverPreviewTextById[conversation.id], 'main')

  assert.equal(service.updateConversationLabel('scope', conversation.id, '  Native title  ', {
    source: 'harness',
    replacePolicy: 'if-generic',
  }), true)
  assert.equal(state.getSnapshot().conversationsByScopeId.scope?.[0]?.label, 'Native title')
  assert.equal(state.getSnapshot().conversationsByScopeId.scope?.[0]?.labelSource, 'harness')

  assert.equal(service.markConversationMessageActivity('scope', conversation.id), true)
  assert.equal(state.getSnapshot().conversationsByScopeId.scope?.[0]?.lastMessageAt, 500)
  assert.equal(state.getSnapshot().conversationsByScopeId.scope?.[0]?.lastUsedAt, 500)

  assert.equal(service.updateConversationInputState('scope', conversation.id, {
    inputValue: 'after',
    inputHtmlValue: undefined,
  }), true)
  assert.deepEqual(state.getSnapshot().conversationsByScopeId.scope?.[0]?.inputState, {
    inputValue: 'after',
  })

  assert.equal(service.setConversationFaviconStatus(conversation.id, null), true)
  assert.equal(service.setConversationHoverPreviewText(conversation.id, null), true)
  assert.equal(state.getSnapshot().conversationFaviconStatusById[conversation.id], undefined)
  assert.equal(state.getSnapshot().conversationHoverPreviewTextById[conversation.id], undefined)
})

test('browser context sync and tab cleanup are owned outside React', () => {
  const state = new MutableChatState(chatState({
    activeConversationIdByBrowserTabId: { 7: 'chat:existing' },
    modeByBrowserTabId: { 7: 'docked' },
    pendingSeedByBrowserTabId: { 7: 'draft' },
    pendingSeedMentionContextsByBrowserTabId: { 7: [] },
    pendingSeedHtmlContentByBrowserTabId: { 7: '<p>draft</p>' },
    pendingSeedImageAttachmentsByBrowserTabId: { 7: [] },
  }))
  const extras = new MutableTabExtras({ 7: { profileId: 'profile-1' } })
  const service = new RendererChatConversationService(state, extras, () => 600)

  assert.equal(service.syncBrowserTabs([
    { tabId: 7, title: 'One', url: 'https://example.com', active: true },
    { tabId: 8, title: 'Two', url: 'https://example.com/two', active: false },
  ]), true)
  assert.equal(service.setActiveBrowserViewContext({
    id: 'view-2',
    slotId: 'slot-2',
    focusedBrowserTabId: 7,
    visibleBrowserTabIds: [7, 8],
  }), true)
  assert.equal(service.setActiveBrowserTabContext({
    browserTabId: 7,
    profileId: 'profile-1',
    projectPath: '/repo',
    projectLabel: 'Repo',
  }), true)
  assert.equal(service.setPendingSeedForBrowserTab(7, '  explain  ', [], '<p>explain</p>'), true)
  assert.equal(state.getSnapshot().pendingSeedByBrowserTabId[7], 'explain')
  assert.equal(state.getSnapshot().tabExtrasById[7]?.projectPath, '/repo')

  assert.equal(service.removeBrowserTab(7), true)
  assert.equal(extras.getExtras(7), undefined)
  assert.equal(state.getSnapshot().activeConversationIdByBrowserTabId[7], undefined)
  assert.equal(state.getSnapshot().pendingSeedByBrowserTabId[7], undefined)
  assert.deepEqual(state.getSnapshot().activeBrowserViewContext?.visibleBrowserTabIds, [8])
  assert.equal(state.getSnapshot().activeBrowserViewContext?.focusedBrowserTabId, 8)
})
