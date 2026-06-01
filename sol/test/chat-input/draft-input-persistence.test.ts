import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createDraftInputPersistence,
  type DraftInputPersistenceIdentity,
} from '../../src/renderer/features/chat/host/hooks/draft-input-persistence.ts'

function createTimerHarness() {
  let nextId = 1
  const callbacks = new Map<number, () => void>()

  return {
    setTimeoutFn(callback: () => void) {
      const id = nextId
      nextId += 1
      callbacks.set(id, callback)
      return id as unknown as ReturnType<typeof globalThis.setTimeout>
    },
    clearTimeoutFn(handle: ReturnType<typeof globalThis.setTimeout>) {
      callbacks.delete(Number(handle))
    },
    flushAll() {
      const pending = Array.from(callbacks.entries()).sort(([first], [second]) => first - second)
      callbacks.clear()
      for (const [, callback] of pending) {
        callback()
      }
    },
    pendingCount() {
      return callbacks.size
    },
  }
}

test('draft input persistence debounces repeated keystroke updates', () => {
  const timers = createTimerHarness()
  const persisted: Array<{ identity: DraftInputPersistenceIdentity; value: string }> = []
  const firstConversation = { scopeId: 'scope-1', conversationId: 'conversation-1' }
  const persistence = createDraftInputPersistence({
    persist: (identity, value) => persisted.push({ identity, value }),
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
  })

  persistence.setBaseline(firstConversation, '')
  persistence.schedule(firstConversation, 'h')
  persistence.schedule(firstConversation, 'he')
  persistence.schedule(firstConversation, 'hel')

  assert.equal(persisted.length, 0)
  assert.equal(timers.pendingCount(), 1)

  timers.flushAll()

  assert.deepEqual(persisted, [
    { identity: firstConversation, value: 'hel' },
  ])
})

test('draft input persistence flushes immediately on blur or send', () => {
  const timers = createTimerHarness()
  const persisted: Array<{ identity: DraftInputPersistenceIdentity; value: string }> = []
  const firstConversation = { scopeId: 'scope-1', conversationId: 'conversation-1' }
  const persistence = createDraftInputPersistence({
    persist: (identity, value) => persisted.push({ identity, value }),
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
  })

  persistence.setBaseline(firstConversation, '')
  persistence.schedule(firstConversation, 'hello')
  persistence.flush()
  persistence.flush()
  persistence.commit(firstConversation, '')

  assert.equal(timers.pendingCount(), 0)
  assert.deepEqual(persisted, [
    { identity: firstConversation, value: 'hello' },
    { identity: firstConversation, value: '' },
  ])
})

test('draft input persistence flushes the previous conversation before switching baselines', () => {
  const timers = createTimerHarness()
  const persisted: Array<{ identity: DraftInputPersistenceIdentity; value: string }> = []
  const firstConversation = { scopeId: 'scope-1', conversationId: 'conversation-1' }
  const secondConversation = { scopeId: 'scope-1', conversationId: 'conversation-2' }
  const persistence = createDraftInputPersistence({
    persist: (identity, value) => persisted.push({ identity, value }),
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
  })

  persistence.setBaseline(firstConversation, '')
  persistence.schedule(firstConversation, 'first draft')
  persistence.flush()
  persistence.setBaseline(secondConversation, 'saved second draft')
  persistence.schedule(secondConversation, 'updated second draft')
  timers.flushAll()

  assert.deepEqual(persisted, [
    { identity: firstConversation, value: 'first draft' },
    { identity: secondConversation, value: 'updated second draft' },
  ])
})
