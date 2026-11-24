import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CHAT_LAST_USED_PROJECT_LIMIT,
  chatLastUsedRuntimeCandidates,
  parseChatLastUsedRuntimeMemory,
  recordChatLastUsedRuntime,
  type ChatLastUsedRuntimeMemory,
} from '../../src/shared/chat/last-used-runtime.ts'
import {
  applyRuntimeProviderModelsFromSettingsPreferences,
  intelligenceOptionsForRuntimeModel,
  runtimeCatalogForProvider,
} from '../../src/renderer/features/chat/runtime/browser-shell-runtime-provider-data.ts'
import {
  newChatRuntimeDefaults,
  newChatRuntimeDefaultsFromSettings,
  resolveInitialRuntimeSelection,
} from '../../src/renderer/features/chat/runtime/browser-shell-runtime-selection.ts'
import { RendererChatRuntimeService } from '../../src/renderer/features/chat/host/renderer-chat-runtime-service.ts'

const CODEX = { model: 'codex-bridge/gpt-6-astra', credentialSource: 'codex-config', intelligenceLevel: 'ultra', speed: 'fast' }
const CLAUDE = { model: 'claude-code/fable-5-2', credentialSource: 'claude-native-config', intelligenceLevel: 'max', speed: 'standard' }
const CURSOR = { model: 'cursor/auto', credentialSource: 'cursor-api-key', intelligenceLevel: 'xhigh', speed: 'standard' }
const DECLARED = { model: 'claude-code/sonnet-5-5', intelligenceLevel: 'medium', permissions: 'bypass' }
const EMPTY: ChatLastUsedRuntimeMemory = { projects: {} }

function seed(declared: typeof DECLARED | null, picks: Parameters<typeof newChatRuntimeDefaults>[1], options = {}) {
  return resolveInitialRuntimeSelection(newChatRuntimeDefaults(declared, picks), { agentExecutionMode: 'project', ...options })
}

test('a pick is remembered per project, and outside projects separately', () => {
  let memory = recordChatLastUsedRuntime(EMPTY, null, CODEX)
  memory = recordChatLastUsedRuntime(memory, '/repo/app/', CLAUDE)
  memory = recordChatLastUsedRuntime(memory, '/repo/worktrees/feature', CURSOR)

  assert.deepEqual(memory.global, CODEX)
  assert.deepEqual(memory.projects['/repo/app'], CLAUDE)
  // Own project first, then the project a worktree came from, then chats outside projects.
  assert.deepEqual(chatLastUsedRuntimeCandidates(memory, { projectPath: '/repo/app' }), [CLAUDE, CODEX])
  assert.deepEqual(
    chatLastUsedRuntimeCandidates(memory, { projectPath: '/repo/worktrees/new', sourceProjectPath: '/repo/app' }),
    [CLAUDE, CODEX],
  )
  assert.deepEqual(
    chatLastUsedRuntimeCandidates(memory, { projectPath: '/repo/worktrees/feature', sourceProjectPath: '/repo/app' }),
    [CURSOR, CLAUDE, CODEX],
  )
  assert.deepEqual(chatLastUsedRuntimeCandidates(memory, null), [CODEX])
  // A project pick never becomes the pick for chats outside projects.
  assert.deepEqual(recordChatLastUsedRuntime(memory, '/repo/app', CURSOR).global, CODEX)
})

test('recording is idempotent, bounded, and rejects what cannot be routed', () => {
  const once = recordChatLastUsedRuntime(EMPTY, '/repo/app', CODEX)
  assert.equal(recordChatLastUsedRuntime(once, '/repo/app', { ...CODEX }), once)
  assert.equal(recordChatLastUsedRuntime(once, null, { model: 'no-provider-prefix' }), once)
  assert.equal(recordChatLastUsedRuntime(once, null, null), once)

  let memory = EMPTY
  for (let index = 0; index < CHAT_LAST_USED_PROJECT_LIMIT + 3; index += 1) {
    memory = recordChatLastUsedRuntime(memory, `/repo/${index}`, CODEX)
  }
  memory = recordChatLastUsedRuntime(memory, '/repo/3', CLAUDE)
  assert.equal(Object.keys(memory.projects).length, CHAT_LAST_USED_PROJECT_LIMIT)
  assert.equal(memory.projects['/repo/0'], undefined)
  assert.equal(Object.keys(memory.projects).at(-1), '/repo/3')

  // What main persisted is read back unchanged; junk reads as nothing remembered.
  assert.deepEqual(parseChatLastUsedRuntimeMemory(JSON.parse(JSON.stringify(memory))), memory)
  assert.deepEqual(parseChatLastUsedRuntimeMemory({ global: { model: 42 }, projects: ['x'] }), { projects: {} })
  assert.deepEqual(parseChatLastUsedRuntimeMemory('junk'), { projects: {} })
})

test('a remembered pick seeds a new chat on Codex, Claude and Cursor alike', () => {
  for (const pick of [CODEX, CLAUDE, CURSOR]) {
    const provider = pick.model.slice(0, pick.model.indexOf('/'))
    const selection = seed(DECLARED, [pick])
    assert.equal(selection.provider, provider, pick.model)
    assert.equal(selection.model, pick.model)
    assert.equal(selection.credentialSource, pick.credentialSource)
    assert.equal(selection.intelligenceLevel, pick.intelligenceLevel)
    assert.equal(selection.speed, pick.speed)
    // Permissions are a shared declared setting, never part of a model pick.
    assert.equal(selection.permissionMode, seed(DECLARED, []).permissionMode)
  }
})

test('effort, speed and sign-in from one provider never leak onto another', () => {
  // Codex effort and speed that Cursor and Claude models do not offer.
  for (const model of [CURSOR.model, CLAUDE.model]) {
    const selection = seed(DECLARED, [{ ...CODEX, model }])
    const supported = intelligenceOptionsForRuntimeModel(model).map((option) => option.id)
    assert.ok(supported.includes(selection.intelligenceLevel), `${model} effort ${selection.intelligenceLevel}`)
    assert.notEqual(selection.intelligenceLevel, 'ultra')
    assert.equal(selection.speed, 'standard')
    // The Codex sign-in is not offered for this model, so the provider's own source wins.
    assert.notEqual(selection.credentialSource, 'codex-config')
    assert.equal(selection.provider, model.slice(0, model.indexOf('/')))
  }
  // A pick with no effort or speed keeps the declared ones, clamped to the picked model.
  const bare = seed(DECLARED, [{ model: CODEX.model }])
  assert.equal(bare.model, CODEX.model)
  assert.equal(bare.intelligenceLevel, 'medium')
})

test('a pick whose model is gone falls through to the next pick, then the declared default', () => {
  const gone = { model: 'cursor/removed-from-account', intelligenceLevel: 'xhigh' }
  assert.equal(seed(DECLARED, [gone, CODEX]).model, CODEX.model)
  const declared = seed(DECLARED, [gone])
  assert.equal(declared.model, DECLARED.model)
  assert.equal(declared.intelligenceLevel, 'medium')
  // Nothing declared either: the default provider's catalog default.
  assert.equal(seed(null, [gone]).model, seed(null, []).model)
})

test('a Cursor model from the account list is honoured once that list is loaded', () => {
  const pick = { model: 'cursor/account-only-model', credentialSource: 'cursor-api-key' }
  assert.equal(seed(DECLARED, [pick]).model, DECLARED.model)

  const bundled = runtimeCatalogForProvider('cursor')
  assert.ok(bundled)
  const accountModel = { ...bundled.models[0], id: pick.model, label: 'Account Only' }
  applyRuntimeProviderModelsFromSettingsPreferences({
    agentHarnessRuntimeCatalogs: { cursor: { ...bundled, models: [...bundled.models, accountModel] } },
  })
  try {
    const selection = seed(DECLARED, [pick])
    assert.equal(selection.provider, 'cursor')
    assert.equal(selection.model, pick.model)
  } finally {
    applyRuntimeProviderModelsFromSettingsPreferences({})
  }
  assert.equal(seed(DECLARED, [pick]).model, DECLARED.model)
})

test('a signed-out provider does not strand a new chat on it', () => {
  const selection = seed(DECLARED, [CURSOR], {
    agentAuthStatuses: { cursor: { connected: false }, 'claude-code': { connected: true }, 'codex-bridge': { connected: false } },
  })
  assert.equal(selection.provider, 'claude-code')
  // Unknown status is optimistic: the pick stands until a provider reports signed out.
  assert.equal(seed(DECLARED, [CURSOR], { agentAuthStatuses: null }).provider, 'cursor')
})

function runtimeService(options: {
  memory: ChatLastUsedRuntimeMemory
  extras?: Record<number, Record<string, unknown>>
  tabs?: Array<{ tabId: number; url: string }>
  conversations?: Array<{ id: string; projectPath?: string; status?: 'inheriting' | 'conversation-scoped'; patch?: Record<string, unknown> }>
}) {
  const recorded: Array<{ projectPath: string | null; selection: unknown }> = []
  const conversations = options.conversations ?? []
  const extras: Record<number, Record<string, unknown>> = { ...options.extras }
  const listeners = new Set<() => void>()
  let settings = { declaredChatDefaults: DECLARED, chatLastUsedRuntime: options.memory }
  let statuses: Record<string, { connected: boolean }> | null = null
  const state = {
    browserTabs: options.tabs ?? [],
    conversationsByScopeId: {
      scope: conversations.map((conversation) => ({
        id: conversation.id,
        ...(conversation.projectPath
          ? { workspace: { kind: 'project', cwdPath: conversation.projectPath, projectId: `project:${conversation.projectPath}` } }
          : {}),
      })),
    },
    conversationHistoryByScopeId: {},
    projectsById: { 'project:/repo/worktrees/new': { sourceProjectPath: '/repo/app' } },
    activeConversationIdByBrowserTabId: {},
    runtimeByConversationId: Object.fromEntries(conversations.filter((c) => c.patch).map((c) => [c.id, c.patch])),
    runtimeStatusByConversationId: Object.fromEntries(conversations.map((c) => [c.id, c.status ?? 'inheriting'])),
  }
  const service = new RendererChatRuntimeService(
    { getSnapshot: () => state, dispatch: () => {} } as never,
    {
      getSnapshot: () => settings,
      subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
      recordChatRuntimeUse: (projectPath, selection) => { recorded.push({ projectPath, selection }) },
    },
    { getSnapshot: () => ({ statuses }), subscribe: () => () => {} } as never,
    {
      getExtras: (tabId: number) => extras[tabId],
      updateExtras: (tabId: number, patch: Record<string, unknown>) => { extras[tabId] = { ...extras[tabId], ...patch } },
    } as never,
  )
  return {
    service,
    recorded,
    extras,
    setAuthStatuses(next: Record<string, { connected: boolean }> | null) { statuses = next },
    /** What every window sees after main stores a pick. */
    remember(projectPath: string | null, pick: unknown) {
      settings = { ...settings, chatLastUsedRuntime: recordChatLastUsedRuntime(settings.chatLastUsedRuntime, projectPath, pick) }
      for (const listener of listeners) listener()
    },
  }
}

test('a new chat is seeded from its own project scope, in a tab or as a conversation', () => {
  let memory = recordChatLastUsedRuntime(EMPTY, null, CODEX)
  memory = recordChatLastUsedRuntime(memory, '/repo/app', CLAUDE)
  const { service } = runtimeService({
    memory,
    extras: {
      1: {},
      2: { projectPath: '/repo/app' },
      3: { projectPath: '/repo/worktrees/new', sourceProjectPath: '/repo/app' },
      4: { projectPath: '/repo/other' },
    },
  })

  assert.equal(service.getRuntimeSelectionForTab(1).model, CODEX.model)
  assert.equal(service.getRuntimeSelectionForTab(2).model, CLAUDE.model)
  assert.equal(service.getRuntimeSelectionForTab(3).model, CLAUDE.model, 'a new worktree starts like its source project')
  assert.equal(service.getRuntimeSelectionForTab(4).model, CODEX.model, 'a project with no pick falls back')
  // The host reports the seed to the draft's page so it never shows a default that can move.
  assert.equal(service.getDraftSeededRuntimeForTab(2)?.model, CLAUDE.model)
  assert.equal(service.getDraftSeededRuntimeForTab(1)?.model, CODEX.model)

  // A conversation is born with the pick itself and nothing that is not part of one.
  assert.deepEqual(service.getNewConversationSeed({ projectPath: '/repo/app' }), {
    provider: 'claude-code', ...CLAUDE,
  })
  assert.deepEqual(service.getNewConversationSeed(null), { provider: 'codex-bridge', ...CODEX })
  assert.equal(runtimeService({ memory: EMPTY }).service.getNewConversationSeed(null), null)
  assert.equal(runtimeService({ memory: EMPTY }).service.getDraftSeededRuntimeForTab(1), null)
})

test('a pick only seeds chats born after it: open chats keep what they had', () => {
  const f = runtimeService({
    memory: recordChatLastUsedRuntime(EMPTY, null, CODEX),
    extras: { 1: {}, 2: {}, 3: { projectPath: '/repo/app' }, 4: {}, 5: { activeConversationId: 'born-earlier' } },
    tabs: [
      { tabId: 1, url: 'radius://chat/' },
      { tabId: 2, url: 'radius://chat/' },
      { tabId: 3, url: 'radius://chat/' },
      { tabId: 4, url: 'https://example.test/' },
      { tabId: 5, url: 'radius://chat/?id=born-earlier' },
    ],
    conversations: [
      // Seeded at birth with the pick of that time.
      { id: 'born-earlier', patch: { provider: 'codex-bridge', ...CODEX } },
      { id: 'untouched-blank' },
      { id: 'has-messages', status: 'conversation-scoped',
        patch: { provider: 'cursor', model: CURSOR.model, intelligenceLevel: 'xhigh', speed: 'standard', agentExecutionMode: 'project' } },
    ],
  })
  f.service.start()
  const before = [1, 2, 3].map((tabId) => f.service.getRuntimeSelectionForTab(tabId))

  // The user picks Claude in another pane, then Cursor inside the project.
  f.remember(null, CLAUDE)
  f.remember('/repo/app', CURSOR)

  for (const [index, tabId] of [1, 2, 3].entries()) {
    const after = f.service.getRuntimeSelectionForTab(tabId)
    assert.equal(after.model, before[index].model, `open draft ${tabId} kept its model`)
    assert.equal(after.intelligenceLevel, before[index].intelligenceLevel)
    assert.equal(after.speed, before[index].speed)
    // Shared permissions are not pinned with the model.
    assert.equal('permissionMode' in (f.extras[tabId].startChatRuntime as object), false)
  }
  assert.equal(f.extras[4].startChatRuntime, undefined, 'a web tab is never given a chat selection')
  assert.equal(f.extras[5].startChatRuntime, undefined)
  assert.equal(f.service.getRuntimeSelection('born-earlier').model, CODEX.model)
  assert.equal(f.service.getRuntimeSelection('untouched-blank').model, DECLARED.model)
  assert.equal(f.service.getRuntimeSelection('has-messages').model, CURSOR.model)
  f.service.dispose()

  // Chats born now start on the new picks.
  assert.equal(f.service.getNewConversationSeed(null)?.model, CLAUDE.model)
  assert.equal(f.service.getNewConversationSeed({ projectPath: '/repo/app' })?.model, CURSOR.model)
})

test('a draft pinned for the user leaves a signed-out provider; one they chose does not', () => {
  const f = runtimeService({
    memory: recordChatLastUsedRuntime(EMPTY, null, CODEX),
    extras: { 1: {}, 2: {} },
    tabs: [{ tabId: 1, url: 'radius://chat/' }, { tabId: 2, url: 'radius://chat/' }],
  })
  f.service.start()
  // A pick elsewhere pins both untouched drafts to what they were showing.
  f.remember(null, CLAUDE)
  assert.equal(f.extras[1].startChatRuntimePinned, true)
  assert.equal(f.service.getRuntimeSelectionForTab(1).model, CODEX.model)
  // The user then chooses Codex in the second draft themselves.
  f.service.setStartRuntimeSelection(2, f.service.getRuntimeSelectionForTab(2))
  assert.equal(f.extras[2].startChatRuntimePinned, undefined)

  f.setAuthStatuses({ 'codex-bridge': { connected: false }, 'claude-code': { connected: true }, cursor: { connected: false } })
  assert.equal(f.service.getRuntimeSelectionForTab(1).provider, 'claude-code', 'a pinned draft follows the sign-out fallback')
  assert.equal((f.extras[1].startChatRuntime as { model: string }).model, CODEX.model, 'without rewriting what was pinned')
  assert.equal(f.service.getRuntimeSelectionForTab(2).provider, 'codex-bridge', 'an explicit choice waits for the user to reconnect')

  // Signing back in brings the pinned draft back to its model.
  f.setAuthStatuses({ 'codex-bridge': { connected: true }, 'claude-code': { connected: true }, cursor: { connected: false } })
  assert.equal(f.service.getRuntimeSelectionForTab(1).model, CODEX.model)
  f.service.dispose()
})

test('a pick is recorded against the chat\'s project, or outside projects', () => {
  const { service, recorded } = runtimeService({
    memory: EMPTY,
    extras: { 7: { projectPath: '/repo/app' }, 8: {} },
    conversations: [{ id: 'in-project', projectPath: '/repo/worktrees/new' }, { id: 'no-project' }],
  })
  const selection = { ...seed(DECLARED, [CURSOR]), revision: 9 }

  service.recordRuntimePick({ browserTabId: 7 }, selection)
  service.recordRuntimePick({ browserTabId: 8 }, selection)
  // The conversation's own workspace wins over the tab it happens to be shown in.
  service.recordRuntimePick({ conversationId: 'in-project', browserTabId: 8 }, selection)
  service.recordRuntimePick({ conversationId: 'no-project', browserTabId: 8 }, selection)

  assert.deepEqual(recorded.map((entry) => entry.projectPath), ['/repo/app', null, '/repo/worktrees/new', null])
  assert.deepEqual(recorded[0].selection, CURSOR)
})

test('settings carry the memory to the resolver', () => {
  const memory = recordChatLastUsedRuntime(recordChatLastUsedRuntime(EMPTY, null, CODEX), '/repo/app', CURSOR)
  const settings = { declaredChatDefaults: DECLARED, chatLastUsedRuntime: memory }
  assert.equal(newChatRuntimeDefaultsFromSettings(settings)?.model, CODEX.model)
  assert.equal(newChatRuntimeDefaultsFromSettings(settings, { projectPath: '/repo/app' })?.model, CURSOR.model)
  assert.equal(newChatRuntimeDefaultsFromSettings(settings)?.permissions, 'bypass')
  assert.equal(newChatRuntimeDefaultsFromSettings({ declaredChatDefaults: DECLARED })?.model, DECLARED.model)
})
