import assert from 'node:assert/strict'
import test from 'node:test'
import { RendererChatConversationService } from '../../src/renderer/features/chat/host/renderer-chat-conversation-service'
import { RendererChatContextService } from '../../src/renderer/features/chat/host/renderer-chat-context-service'
import { createInitialBrowserShellChatHostState } from '../../src/renderer/features/chat/host/browser-shell-chat-host-state'
import { RendererChatRuntimeService } from '../../src/renderer/features/chat/host/renderer-chat-runtime-service'
import { chatHostReducer } from '../../src/renderer/features/chat/host/browser-shell-chat-host-reducer'
import { CHAT_HOST_REDUCER_DEPS } from '../../src/renderer/features/chat/host/browser-shell-chat-host-state'
import { RendererChatTabRoutingService } from '../../src/renderer/features/tabs/runtime/renderer-chat-tab-routing-service'
import { openPageChatSplit } from '../../src/renderer/features/chat/open-page-chat-split'
import { projectIdForRootPath } from '../../src/renderer/features/chat/lib/chat-project-domain'
import { setChatDeliveryReporter } from '../../src/shared/observability/chat-delivery-diagnostics'
import type { BrowserShellTabExtras } from '../../src/renderer/features/tabs/state/tab-extras-store'
import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source'
import type { BrowserShellChatContext } from '../../src/renderer/features/chat/host/renderer-chat-context-service'

function fixture(sourceExtras: BrowserShellTabExtras = {}) {
  let state = createInitialBrowserShellChatHostState()
  const byId: Record<number, BrowserShellTabExtras> = { 7: { profileId: 'profile', ...sourceExtras } }
  // Use the real conversation/context services, with only storage and native tab operations substituted.
  const extras = { getSnapshot: () => byId, getExtras: (id: number) => byId[id],
    updateExtras: (id: number, patch: Partial<BrowserShellTabExtras>) => (byId[id] = { ...byId[id], ...patch }),
    removeExtras: (id: number) => { delete byId[id] } }
  const conversations = new RendererChatConversationService({ getSnapshot: () => state,
    setState: update => { const next = typeof update === 'function' ? update(state) : update;
      const changed = next !== state; state = next; return changed } }, extras)
  const runtime = new RendererChatRuntimeService({ getSnapshot: () => state, dispatch: action => {
    const next = chatHostReducer(state, action, CHAT_HOST_REDUCER_DEPS); state = next; return true
  } }, { getSnapshot: () => ({ declaredChatDefaults: null }), subscribe: () => () => {} },
  { getSnapshot: () => ({ statuses: null }), subscribe: () => () => {} }, extras)
  const contexts = new RendererChatContextService({ getSnapshot: () => state }, extras, runtime)
  const sent: BrowserShellChatContext[] = []
  const snapshot = { activeTabId: 7,
    tabs: [{ tabId: 7, url: 'https://example.test', title: 'Source' }],
    tabGroups: [{ id: 'group', kind: 'project-chat', projectId: projectIdForRootPath('/repo/worktree'),
      workspaceKind: 'worktree', name: 'Worktree', tabIds: [7], createdAt: 1, collapsed: false }],
    splitTabWithUrl: async (_url: string, _direction: string, options: { onTabCreated?: (id: number) => void }) => {
      options.onTabCreated?.(9); return 9
    },
    addTab: async () => 9, splitTabWithTab: async () => {}, setActiveTab: async () => {},
    replaceAddressInPlace: async (url: string) => url, loadAddress: async (url: string) => url,
  } as unknown as NativeBrowserShellTabsSourceSnapshot
  const routing = new RendererChatTabRoutingService(
    { getSnapshot: () => ({ currentProfile: { id: 'profile' } }) } as ConstructorParameters<typeof RendererChatTabRoutingService>[0],
    conversations, runtime, contexts,
    { available: () => false, subscribeOpenChatFromHistory: () => () => {}, subscribeStartChat: () => () => {} },
    { enqueueMessage: context => { sent.push(context) }, generateTitle: async () => {}, publishContext: () => {} },
    id => state.projectsById[id])
  routing.bind({}, { getSnapshot: () => snapshot })
  return { extras, conversations, contexts, runtime, routing, snapshot, sent, byId, state: () => state,
    openPage: () => openPageChatSplit(snapshot, extras, () => 'new-page-chat', conversations, id => state.projectsById[id], runtime.getRuntimeSelectionForTab) }
}

test('page chat inherits a restored worktree group despite missing or stale tab metadata and an empty cache', async () => {
  for (const projectPath of [undefined, '/wrong/project']) {
    const h = fixture({ projectPath, workspaceId: 'wrong-id', sourceProjectPath: '/wrong/source' })
    assert.deepEqual(h.state().projectsById, {})
    const source = structuredClone(h.byId[7])
    const id = (await h.openPage())!
    const identity = h.conversations.getSelectedConversationForTab({ browserTabId: id })!
    const context = h.contexts.resolveChatContext(identity)!
    assert.equal(context.identity.cwdPath, '/repo/worktree')
    assert.equal(context.identity.projectPath, '/repo/worktree')
    assert.equal(context.identity.workspaceKind, 'worktree')
    assert.equal(context.identity.workspaceId, undefined, 'do not copy identity from another project')
    assert.equal(context.identity.sourceProjectPath, undefined)
    assert.deepEqual(h.byId[7], source)
  }
})

test('cold conversation creation preserves complete worktree identity from matching tab metadata', async () => {
  const h = fixture({ projectPath: '/repo/worktree', workspaceKind: 'worktree',
    workspaceId: 'worktree-1', sourceProjectPath: '/repo', worktreeStatus: 'creating' })
  await h.openPage()
  assert.equal(h.byId[9].workspaceId, 'worktree-1')
  assert.equal(h.byId[9].sourceProjectPath, '/repo')
  assert.equal(h.byId[9].workspaceKind, 'worktree')
  assert.equal(h.byId[9].worktreeStatus, 'creating')
})

test('first send from a fresh split uses the group worktree before enqueue, even when tab extras point elsewhere', async () => {
  const h = fixture({ projectPath: '/wrong/project' })
  await h.routing.startChatInCurrentTab({ browserTabId: 7,
    initialMessage: { clientMessageId: 'first', text: 'test', displayText: 'test' } })
  assert.equal(h.sent.length, 1)
  assert.equal(h.sent[0].identity.projectPath, '/repo/worktree')
  assert.equal(h.sent[0].identity.cwdPath, '/repo/worktree')
  assert.equal(h.sent[0].identity.workspaceKind, 'worktree')
})

test('new-tab and split chat routes resolve group-only workspace context', async () => {
  for (const method of ['openChatInNewTab', 'openChatSplit'] as const) {
    const h = fixture()
    assert.equal(await h.routing[method](), 9)
    const identity = h.conversations.getSelectedConversationForTab({ browserTabId: 9 })!
    assert.equal(h.contexts.resolveChatContext(identity)?.identity.cwdPath, '/repo/worktree')
    assert.equal(h.byId[9].workspaceKind, 'worktree')
  }
})

test('moving or reopening an existing conversation keeps its own cwd', async () => {
  for (const method of ['openChatInNewTab', 'openChatSplit'] as const) {
    const h = fixture()
    h.conversations.createConversationWithId({ browserTabId: 7, conversationId: 'existing',
      projectPath: '/original/worktree', workspaceKind: 'worktree', workspaceId: 'original' })
    await h.routing[method]({ chatId: 'existing' })
    assert.equal(h.byId[9].projectPath, '/original/worktree')
    assert.equal(h.byId[9].workspaceId, 'original')
  }
})

test('an unresolved attached group reports a bounded issue and does not create or send a scratch chat', async () => {
  const events: unknown[] = []
  const restore = setChatDeliveryReporter((stage, context) => events.push({ stage, context }))
  try {
    for (const projectId of [undefined, 'invalid']) {
      const h = fixture({ projectPath: '/private/old' })
      h.snapshot.tabGroups[0].projectId = projectId
      await assert.rejects(h.openPage(), /workspace could not be resolved/)
      await assert.rejects(h.routing.startChatInCurrentTab({ browserTabId: 7 }), /workspace could not be resolved/)
      assert.deepEqual(h.state().conversationsByScopeId, {})
      assert.deepEqual(h.sent, [])
    }
    assert.equal(events.length, 4)
    assert.ok(!JSON.stringify(events).includes('/private/'))
  } finally { restore() }
})

test('a workspace binding regression is reported before the first message can be queued', async () => {
  const h = fixture()
  const stages: string[] = []
  const restore = setChatDeliveryReporter(stage => stages.push(stage))
  const create = h.conversations.createConversation
  Object.assign(h.conversations, { createConversation: (request: Parameters<typeof create>[0]) => {
    const identity = create(request)
    identity.conversation.workspace = { kind: 'scratch', scratchId: 'regression' }
    return identity
  } })
  try {
    assert.equal(await h.routing.startChatInCurrentTab({ browserTabId: 7,
      initialMessage: { clientMessageId: 'blocked', text: 'private prompt', displayText: 'private prompt' } }), null)
    assert.ok(stages.includes('workspace.binding_mismatch'))
    assert.deepEqual(h.sent, [])
  } finally { restore() }
})

test('a rejected native split reports its phase without leaking the native error or creating a conversation', async () => {
  const h = fixture()
  const events: unknown[] = []
  const restore = setChatDeliveryReporter((stage, context) => events.push({ stage, context }))
  h.snapshot.splitTabWithUrl = async () => { throw new Error('/private/native-error') }
  try {
    await assert.rejects(h.openPage(), /native-error/)
    assert.deepEqual(h.state().conversationsByScopeId, {})
    assert.match(JSON.stringify(events), /workspace.split_failed/)
    assert.match(JSON.stringify(events), /native-create-failed/)
    assert.ok(!JSON.stringify(events).includes('/private'))
  } finally { restore() }
})


test('split draft runtime survives conversation binding and the first queued send independently', async () => {
  const selection = { provider: 'codex-bridge', model: 'codex-bridge/gpt-5.4', credentialSource: 'codex-config', intelligenceLevel: 'xhigh',
    speed: 'fast', agentExecutionMode: 'project', permissionMode: 'ask', chatMode: 'agent' } as const
  for (const pageContext of [false, true]) {
    const h = fixture({ startChatRuntime: selection })
    const source = structuredClone(h.byId[7])
    const targetId = pageContext ? (await h.openPage())! : 7
    if (pageContext) {
      assert.deepEqual(h.byId[targetId].startChatRuntime, selection)
      const identity = h.conversations.getSelectedConversationForTab({ browserTabId: targetId })!
      assert.deepEqual(h.contexts.resolveChatContext(identity)!.runtime, selection)
      h.snapshot.tabs.push({ tabId: targetId, url: 'radius://chat/?id=new-page-chat', title: 'New Chat' })
    }
    await h.routing.startChatInCurrentTab({ browserTabId: targetId,
      initialMessage: { clientMessageId: `runtime-${pageContext}`, text: 'test', displayText: 'test' } })
    assert.equal(h.sent.length, 1)
    const actual = h.sent[0].runtime
    for (const key of ['provider','model','intelligenceLevel','speed'] as const) assert.equal(actual[key], selection[key])
    if (pageContext) {
      h.runtime.setRuntimeSelection(h.sent[0].identity.conversationId, { intelligenceLevel: 'low', speed: 'standard' })
      assert.deepEqual(h.byId[7], source)
    }
  }
})
