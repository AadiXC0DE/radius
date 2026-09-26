import assert from 'node:assert/strict'
import test from 'node:test'

import type { BrowserShellAgentAuthStatuses } from '../../src/shared/agent-auth/contracts.ts'
import {
  chatHostReducer,
  type ChatHostAction,
} from '../../src/renderer/features/chat/host/browser-shell-chat-host-reducer.ts'
import {
  CHAT_HOST_REDUCER_DEPS,
  createInitialBrowserShellChatHostState,
  type BrowserShellChatHostState,
} from '../../src/renderer/features/chat/host/browser-shell-chat-host-state.ts'
import { RendererChatRuntimeService } from '../../src/renderer/features/chat/host/renderer-chat-runtime-service.ts'

class MutableSource<T> {
  private readonly listeners = new Set<() => void>()

  constructor(private snapshot: T) {}

  readonly getSnapshot = (): T => this.snapshot

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  publish(snapshot: T): void {
    this.snapshot = snapshot
    for (const listener of this.listeners) listener()
  }
}

test('runtime defaults and committed turn state are resolved outside React', () => {
  let state: BrowserShellChatHostState = {
    ...createInitialBrowserShellChatHostState(),
    conversationsByScopeId: {
      scope: [{
        id: 'chat:1',
        label: 'New Chat',
        createdAt: 1,
        lastUsedAt: 1,
      }],
    },
  }
  const stateSource = {
    getSnapshot: () => state,
    dispatch: (action: ChatHostAction) => {
      const next = chatHostReducer(state, action, CHAT_HOST_REDUCER_DEPS)
      const changed = next !== state
      state = next
      return changed
    },
  }
  const settings = new MutableSource({ declaredChatDefaults: { permissions: 'manual' as const } })
  const auth = new MutableSource({ statuses: null as BrowserShellAgentAuthStatuses | null })
  let authStartCount = 0
  const service = new RendererChatRuntimeService(stateSource, settings, {
    getSnapshot: auth.getSnapshot,
    subscribe: auth.subscribe,
    start: () => {
      authStartCount += 1
      return true
    },
  })

  assert.equal(service.start(), true)
  assert.equal(service.start(), false)
  assert.equal(authStartCount, 1)
  assert.equal(service.getRuntimeSelection('chat:1').permissionMode, 'ask')

  service.setRuntimeSelection('chat:1', { permissionMode: 'bypass' })
  assert.equal(state.runtimeByConversationId['chat:1']?.permissionMode, 'bypass')
  assert.equal(state.runtimeSelectionRevision, 1)

  const selection = service.getRuntimeSelection('chat:1')
  service.beginConversationTurn('scope', 'chat:1', selection, 100)
  assert.equal(state.runtimeStatusByConversationId['chat:1'], 'conversation-scoped')
  assert.equal(state.conversationsByScopeId.scope?.[0]?.lastMessageAt, 100)
  assert.equal(state.conversationsByScopeId.scope?.[0]?.lastUsedAt, 100)

  let revisions = 0
  const unsubscribe = service.subscribe(() => { revisions += 1 })
  settings.publish({ declaredChatDefaults: { permissions: 'full' as const } })
  auth.publish({ statuses: null })
  assert.equal(revisions, 2)
  unsubscribe()
  assert.equal(service.dispose(), true)
})
