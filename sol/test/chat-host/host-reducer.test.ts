import test from 'node:test'
import assert from 'node:assert/strict'

import {
  chatHostReducer,
  dismissedCurrentTabKey,
  type ChatHostReducerDeps,
} from '../../src/renderer/features/chat/host/browser-shell-chat-host-reducer.ts'
import type { BrowserShellChatHostState } from '../../src/renderer/features/chat/host/browser-shell-chat-host'

const deps: ChatHostReducerDeps = {
  normalizeRuntimeProvider: (provider) => {
    if (provider === 'pi') {
      return provider
    }
    return 'pi'
  },
  defaultModelForProvider: (provider) => {
    void provider
    if (provider === 'pi') return 'pi-default'
    return 'pi-default'
  },
  defaultIntelligenceLevel: 'xhigh',
  defaultSpeed: 'standard',
  normalizeIntelligenceLevel: (level) => (
    level === 'low' || level === 'medium' || level === 'high' || level === 'xhigh' ? level : 'xhigh'
  ),
  normalizeSpeed: (speed) => (speed === 'fast' || speed === 'standard' ? speed : 'standard'),
}

function makeBaseState(): BrowserShellChatHostState {
  return {
    conversationsByScopeId: {},
    conversationHistoryByScopeId: {},
    activeConversationIdByBrowserTabId: {},
    tabExtrasById: {},
    activeBrowserTabId: null,
    activeBrowserViewContext: null,
    activeConversationIdByBrowserViewId: {},
    modeByBrowserViewId: {},
    modeByBrowserTabId: {},
    pendingSeedByBrowserTabId: {},
    browserTabs: [],
    runtimeByConversationId: {},
    dismissedCurrentTabByConversationId: {},
    displayedCurrentTabByConversationId: {},
  } as unknown as BrowserShellChatHostState
}

test('dismissCurrentTab adds the conversation id and is idempotent', () => {
  const initial = makeBaseState()
  const next = chatHostReducer(initial, { kind: 'dismissCurrentTab', conversationId: 'c1' }, deps)
  assert.deepEqual(next.dismissedCurrentTabByConversationId, { c1: true })
  assert.notEqual(next, initial)

  const second = chatHostReducer(next, { kind: 'dismissCurrentTab', conversationId: 'c1' }, deps)
  assert.equal(second, next, 'idempotent dismiss returns same reference')
})

test('dismissCurrentTab can dismiss a single visible tab card', () => {
  const initial = makeBaseState()
  const next = chatHostReducer(initial, { kind: 'dismissCurrentTab', conversationId: 'c1', browserTabId: 7 }, deps)
  assert.deepEqual(next.dismissedCurrentTabByConversationId, { [dismissedCurrentTabKey('c1', 7)]: true })

  const secondTab = chatHostReducer(next, { kind: 'dismissCurrentTab', conversationId: 'c1', browserTabId: 8 }, deps)
  assert.deepEqual(secondTab.dismissedCurrentTabByConversationId, {
    [dismissedCurrentTabKey('c1', 7)]: true,
    [dismissedCurrentTabKey('c1', 8)]: true,
  })

  const restoredOne = chatHostReducer(secondTab, { kind: 'restoreCurrentTab', conversationId: 'c1', browserTabId: 7 }, deps)
  assert.deepEqual(restoredOne.dismissedCurrentTabByConversationId, { [dismissedCurrentTabKey('c1', 8)]: true })
})

test('restoreCurrentTab removes the conversation id and is idempotent', () => {
  const dismissedGroup = chatHostReducer(
    makeBaseState(),
    { kind: 'dismissCurrentTab', conversationId: 'c1' },
    deps,
  )
  const dismissed = chatHostReducer(
    dismissedGroup,
    { kind: 'dismissCurrentTab', conversationId: 'c1', browserTabId: 7 },
    deps,
  )
  const restored = chatHostReducer(
    dismissed,
    { kind: 'restoreCurrentTab', conversationId: 'c1' },
    deps,
  )
  assert.deepEqual(restored.dismissedCurrentTabByConversationId, {})
  assert.notEqual(restored, dismissed)

  const noop = chatHostReducer(
    restored,
    { kind: 'restoreCurrentTab', conversationId: 'c1' },
    deps,
  )
  assert.equal(noop, restored, 'restoring already-absent conversation returns same reference')
})

test('setDisplayedCurrentTab writes a snapshot when fresh', () => {
  const initial = makeBaseState()
  const next = chatHostReducer(
    initial,
    {
      kind: 'setDisplayedCurrentTab',
      conversationId: 'c1',
      snapshot: { url: 'https://a', title: 'A' },
    },
    deps,
  )
  assert.deepEqual(next.displayedCurrentTabByConversationId, {
    c1: { url: 'https://a', title: 'A' },
  })
})

test('setDisplayedCurrentTab preserves the displayed browser tab id', () => {
  const initial = makeBaseState()
  const next = chatHostReducer(
    initial,
    {
      kind: 'setDisplayedCurrentTab',
      conversationId: 'c1',
      snapshot: { url: 'https://a', title: 'A', tabId: '7' },
    },
    deps,
  )
  assert.deepEqual(next.displayedCurrentTabByConversationId, {
    c1: { url: 'https://a', title: 'A', tabId: '7' },
  })
})

test('setDisplayedCurrentTab no-ops when the snapshot is identical', () => {
  const seeded = chatHostReducer(
    makeBaseState(),
    {
      kind: 'setDisplayedCurrentTab',
      conversationId: 'c1',
      snapshot: { url: 'https://a', title: 'A' },
    },
    deps,
  )
  const same = chatHostReducer(
    seeded,
    {
      kind: 'setDisplayedCurrentTab',
      conversationId: 'c1',
      snapshot: { url: 'https://a', title: 'A' },
    },
    deps,
  )
  assert.equal(same, seeded)
})

test('setDisplayedCurrentTab deletes when snapshot is null', () => {
  const seeded = chatHostReducer(
    makeBaseState(),
    {
      kind: 'setDisplayedCurrentTab',
      conversationId: 'c1',
      snapshot: { url: 'https://a', title: 'A' },
    },
    deps,
  )
  const cleared = chatHostReducer(
    seeded,
    { kind: 'setDisplayedCurrentTab', conversationId: 'c1', snapshot: null },
    deps,
  )
  assert.deepEqual(cleared.displayedCurrentTabByConversationId, {})

  const stillCleared = chatHostReducer(
    cleared,
    { kind: 'setDisplayedCurrentTab', conversationId: 'c1', snapshot: null },
    deps,
  )
  assert.equal(stillCleared, cleared, 'clearing absent conversation returns same reference')
})

test('setRuntimeSelection normalizes an unknown provider to the default', () => {
  const next = chatHostReducer(
    makeBaseState(),
    {
      kind: 'setRuntimeSelection',
      conversationId: 'c1',
      patch: { provider: 'no-such-provider' as never, model: 'whatever' },
    },
    deps,
  )
  assert.equal(next.runtimeByConversationId.c1.provider, 'pi')
  assert.equal(
    next.runtimeByConversationId.c1.model,
    'whatever',
    'caller-provided model wins over the default',
  )
})

test('setRuntimeSelection leaves model unset when no model is supplied', () => {
  const next = chatHostReducer(
    makeBaseState(),
    {
      kind: 'setRuntimeSelection',
      conversationId: 'c1',
      patch: { provider: 'pi' },
    },
    deps,
  )
  assert.equal(next.runtimeByConversationId.c1.provider, 'pi')
  assert.equal(next.runtimeByConversationId.c1.model, undefined)
  assert.equal(next.runtimeByConversationId.c1.intelligenceLevel, 'xhigh')
  assert.equal(next.runtimeByConversationId.c1.speed, 'standard')
  assert.equal(next.runtimeByConversationId.c1.chatMode, 'agent')
})

test('setRuntimeSelection preserves existing model when patch has no model', () => {
  const seeded = chatHostReducer(
    makeBaseState(),
    {
      kind: 'setRuntimeSelection',
      conversationId: 'c1',
      patch: { provider: 'pi', model: 'openai-codex/gpt-5.5' },
    },
    deps,
  )
  const updated = chatHostReducer(
    seeded,
    {
      kind: 'setRuntimeSelection',
      conversationId: 'c1',
      patch: { agentExecutionMode: 'project' },
    },
    deps,
  )
  assert.equal(updated.runtimeByConversationId.c1.model, 'openai-codex/gpt-5.5')
  assert.equal(updated.runtimeByConversationId.c1.provider, 'pi')
  assert.equal(updated.runtimeByConversationId.c1.intelligenceLevel, 'xhigh')
  assert.equal(updated.runtimeByConversationId.c1.speed, 'standard')
})

test('setRuntimeSelection persists intelligence and speed settings', () => {
  const next = chatHostReducer(
    makeBaseState(),
    {
      kind: 'setRuntimeSelection',
      conversationId: 'c1',
      patch: {
        provider: 'pi',
        model: 'openai-codex/gpt-5.5',
        intelligenceLevel: 'low',
        speed: 'fast',
      },
    },
    deps,
  )
  assert.equal(next.runtimeByConversationId.c1.intelligenceLevel, 'low')
  assert.equal(next.runtimeByConversationId.c1.speed, 'fast')
})

test('setRuntimeSelection persists permission mode settings', () => {
  const next = chatHostReducer(
    makeBaseState(),
    {
      kind: 'setRuntimeSelection',
      conversationId: 'c1',
      patch: {
        provider: 'pi',
        model: 'openai-codex/gpt-5.5',
        permissionMode: 'ask',
      },
    },
    deps,
  )
  assert.equal(next.runtimeByConversationId.c1.permissionMode, 'ask')
})

test('setRuntimeSelection keeps plan mode for the default Pi provider', () => {
  const next = chatHostReducer(
    makeBaseState(),
    {
      kind: 'setRuntimeSelection',
      conversationId: 'c1',
      patch: { chatMode: 'plan' },
    },
    deps,
  )

  assert.equal(next.runtimeByConversationId.c1.provider, 'pi')
  assert.equal(next.runtimeByConversationId.c1.model, undefined)
  assert.equal(next.runtimeByConversationId.c1.chatMode, 'plan')
})

test('reducer keeps unrelated state slices untouched', () => {
  const initial = makeBaseState()
  initial.runtimeByConversationId = { other: { provider: 'pi', model: 'openai-codex/gpt-5.5' } }
  const next = chatHostReducer(
    initial,
    { kind: 'dismissCurrentTab', conversationId: 'c1' },
    deps,
  )
  assert.equal(next.runtimeByConversationId, initial.runtimeByConversationId)
  assert.equal(next.activeBrowserTabId, initial.activeBrowserTabId)
})
