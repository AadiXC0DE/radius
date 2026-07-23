import assert from 'node:assert/strict'
import test from 'node:test'

import type {
  BrowserShellChatBackgroundTask,
  BrowserShellChatBackgroundTasksGetResponse,
  BrowserShellChatBackgroundTasksSnapshot,
} from '../../src/shared/chat/contracts.ts'
import { createChatBackgroundTasksRegistry } from '../../src/renderer/features/chat/hooks/use-chat-background-tasks.ts'

function task(taskId: string): BrowserShellChatBackgroundTask {
  return {
    taskId,
    provider: 'claude-code',
    description: taskId,
    isSubagent: false,
    startedAt: 1,
  }
}

test('background-task store hydrates from the bridge while it has a subscriber', async () => {
  let listener: ((snapshot: BrowserShellChatBackgroundTasksSnapshot) => void) | null = null
  let unsubscribed = false
  const registry = createChatBackgroundTasksRegistry({
    getTasks: async (conversationId): Promise<BrowserShellChatBackgroundTasksGetResponse> => ({
      ok: true,
      conversationId,
      tasks: [task('hydrated')],
    }),
    subscribe: (next) => {
      listener = next
      return () => { unsubscribed = true }
    },
  })
  const store = registry.getStore('conversation-1')
  const unsubscribe = store.subscribe(() => {})

  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(store.getSnapshot().tasks.map(({ taskId }) => taskId), ['hydrated'])
  assert.ok(listener)

  unsubscribe()
  assert.equal(unsubscribed, true)
})

test('a live task snapshot wins over a stale hydration response', async () => {
  let resolveGet: ((response: BrowserShellChatBackgroundTasksGetResponse) => void) | null = null
  let listener: ((snapshot: BrowserShellChatBackgroundTasksSnapshot) => void) | null = null
  const registry = createChatBackgroundTasksRegistry({
    getTasks: (conversationId) => new Promise((resolve) => {
      resolveGet = resolve
      assert.equal(conversationId, 'conversation-2')
    }),
    subscribe: (next) => {
      listener = next
      return () => {}
    },
  })
  const store = registry.getStore('conversation-2')
  const unsubscribe = store.subscribe(() => {})

  assert.ok(listener)
  listener({ conversationId: 'conversation-2', tasks: [task('live')] })
  assert.ok(resolveGet)
  resolveGet({ ok: true, conversationId: 'conversation-2', tasks: [task('stale')] })
  await new Promise((resolve) => setImmediate(resolve))

  assert.deepEqual(store.getSnapshot().tasks.map(({ taskId }) => taskId), ['live'])
  unsubscribe()
})

test('a conversation store ignores snapshots for other conversations', () => {
  let listener: ((snapshot: BrowserShellChatBackgroundTasksSnapshot) => void) | null = null
  const registry = createChatBackgroundTasksRegistry({
    getTasks: async (conversationId) => ({ ok: true, conversationId, tasks: [] }),
    subscribe: (next) => {
      listener = next
      return () => {}
    },
  })
  const store = registry.getStore('conversation-3')
  const unsubscribe = store.subscribe(() => {})

  assert.ok(listener)
  listener({ conversationId: 'other-conversation', tasks: [task('wrong')] })
  assert.deepEqual(store.getSnapshot().tasks, [])
  unsubscribe()
})
