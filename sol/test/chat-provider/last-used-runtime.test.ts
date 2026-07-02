import test from 'node:test'
import assert from 'node:assert/strict'

import {
  chatHostReducer,
  type ChatHostReducerDeps,
} from '../../src/renderer/features/chat/host/browser-shell-chat-host-reducer.ts'
import type { BrowserShellChatHostState } from '../../src/renderer/features/chat/host/browser-shell-chat-host.tsx'
import {
  readLastUsedRuntimeSelection,
} from '../../src/renderer/features/chat/context/chat-conversations-state.ts'
import type {
  PiCodexIntelligenceLevel,
  PiCodexSpeed,
} from '../../src/shared/pi/codex-runtime-settings.ts'

const DEPS: ChatHostReducerDeps = {
  normalizeRuntimeProvider: (provider) => provider ?? 'claude-code',
  defaultModelForProvider: () => 'claude-code/opus-4-8',
  credentialSourceForRuntimeModel: () => undefined,
  defaultIntelligenceLevel: 'high' as PiCodexIntelligenceLevel,
  defaultSpeed: 'standard' as PiCodexSpeed,
  normalizeIntelligenceLevel: (level) => (level ?? 'high') as PiCodexIntelligenceLevel,
  normalizeSpeed: (speed) => (speed ?? 'standard') as PiCodexSpeed,
}

function stateWith(partial: Partial<BrowserShellChatHostState>): BrowserShellChatHostState {
  return {
    runtimeByConversationId: {},
    lastUsedRuntimeSelection: null,
    dismissedCurrentTabByConversationId: {},
    displayedCurrentTabByConversationId: {},
    ...partial,
  } as BrowserShellChatHostState
}

test('setRuntimeSelection records the last-used selection on a model patch', () => {
  const next = chatHostReducer(stateWith({}), {
    kind: 'setRuntimeSelection',
    conversationId: 'chat:1',
    patch: { provider: 'claude-code', model: 'claude-code/fable-5', intelligenceLevel: 'xhigh' },
  }, DEPS)

  assert.deepEqual(next.lastUsedRuntimeSelection, {
    provider: 'claude-code',
    model: 'claude-code/fable-5',
    intelligenceLevel: 'xhigh',
    speed: 'standard',
  })
  // Only the five recorded fields — never chatMode/permissionMode/executionMode.
  assert.equal('chatMode' in (next.lastUsedRuntimeSelection ?? {}), false)
})

test('setRuntimeSelection skips recording for non-selection patches', () => {
  const next = chatHostReducer(stateWith({}), {
    kind: 'setRuntimeSelection',
    conversationId: 'chat:1',
    patch: { agentExecutionMode: 'project' },
  }, DEPS)

  assert.equal(next.lastUsedRuntimeSelection, null)
})

test('setRuntimeSelection skips recording when recordLastUsed is false', () => {
  const previous = stateWith({
    lastUsedRuntimeSelection: { provider: 'claude-code', model: 'claude-code/fable-5' },
  })
  const next = chatHostReducer(previous, {
    kind: 'setRuntimeSelection',
    conversationId: 'chat:1',
    patch: { provider: 'claude-code', model: 'claude-code/opus-4-8' },
    recordLastUsed: false,
  }, DEPS)

  // The conversation is repaired but the remembered selection is untouched.
  assert.equal(next.runtimeByConversationId['chat:1']?.model, 'claude-code/opus-4-8')
  assert.deepEqual(next.lastUsedRuntimeSelection, {
    provider: 'claude-code',
    model: 'claude-code/fable-5',
  })
})

test('readLastUsedRuntimeSelection round-trips valid payloads and rejects garbage', () => {
  assert.deepEqual(
    readLastUsedRuntimeSelection({
      provider: 'claude-code',
      model: 'claude-code/fable-5',
      intelligenceLevel: 'xhigh',
      speed: 'standard',
      chatMode: 'plan',
      agentExecutionMode: 'project',
      unknownKey: 'x',
    }),
    {
      provider: 'claude-code',
      model: 'claude-code/fable-5',
      intelligenceLevel: 'xhigh',
      speed: 'standard',
    },
  )
  assert.equal(readLastUsedRuntimeSelection(null), null)
  assert.equal(readLastUsedRuntimeSelection('claude-code/fable-5'), null)
  assert.equal(readLastUsedRuntimeSelection([]), null)
  assert.equal(readLastUsedRuntimeSelection({ model: 42 }), null)
  assert.equal(readLastUsedRuntimeSelection({}), null)
})
