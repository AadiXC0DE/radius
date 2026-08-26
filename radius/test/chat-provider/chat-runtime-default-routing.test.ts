import assert from 'node:assert/strict'
import test from 'node:test'

import { shouldPersistChatRuntimeDefault } from '../../src/shared/internal-pages/chat-runtime-default-routing.ts'

test('a start surface without a conversation id updates shared defaults', () => {
  assert.equal(shouldPersistChatRuntimeDefault(null, true), true)
  assert.equal(shouldPersistChatRuntimeDefault(null, false), true)
})

test('a message-free conversation with an id still updates shared defaults', () => {
  assert.equal(shouldPersistChatRuntimeDefault('chat:new', true), true)
})

test('an established conversation keeps runtime changes scoped', () => {
  assert.equal(shouldPersistChatRuntimeDefault('chat:started', false), false)
})
