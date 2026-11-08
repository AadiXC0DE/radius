import assert from 'node:assert/strict'
import test from 'node:test'
import type { ChatMessage } from '@inspector/contracts'

import {
  getActiveTurnIndexFromMessages,
  resolveChatRequestActiveTurnIndex,
} from '../../src/renderer/features/chat/transport/chat-turn-index.ts'

function message(role: 'user' | 'assistant' | 'system', text: string): ChatMessage {
  return {
    id: `${role}-${text}`,
    role,
    parts: [{ type: 'text', text }],
  }
}

function steeringMessage(text: string): ChatMessage {
  return {
    ...message('user', text),
    metadata: { delivery: 'steer' },
  }
}

test('live Radius turns use the full local transcript turn index even when provider messages are truncated', () => {
  const fullLocalMessages = [
    message('user', 'first'),
    message('assistant', 'first response'),
    message('user', 'second'),
    message('assistant', 'second response'),
    message('user', 'third'),
  ]
  const optimizedProviderMessages = [
    message('system', 'summary of earlier local messages'),
    message('user', 'third'),
  ]

  assert.equal(getActiveTurnIndexFromMessages(fullLocalMessages), 2)
  assert.equal(getActiveTurnIndexFromMessages(optimizedProviderMessages), 0)
  assert.equal(resolveChatRequestActiveTurnIndex({
    id: 'chat-1',
    scopeId: 'scope-1',
    activeTurnIndex: 2,
    messages: optimizedProviderMessages,
  }), 2)
})

test('live Radius turns fall back to counting request messages for older callers', () => {
  assert.equal(resolveChatRequestActiveTurnIndex({
    id: 'chat-1',
    scopeId: 'scope-1',
    messages: [
      message('user', 'first'),
      message('assistant', 'first response'),
      message('user', 'second'),
    ],
  }), 1)
})

test('restored steering messages do not create new live turn indexes', () => {
  const restoredMessages = [
    message('user', 'what should I work on?'),
    message('assistant', 'I would stabilize the current branch.'),
    steeringMessage('be less specific'),
    message('assistant', 'A few priorities...'),
    message('user', 'how about now?'),
  ]

  assert.equal(getActiveTurnIndexFromMessages(restoredMessages), 1)
  assert.equal(resolveChatRequestActiveTurnIndex({
    id: 'chat-1',
    scopeId: 'scope-1',
    messages: restoredMessages,
  }), 1)
})

test('a main-stamped activeTurnIndex anchors the turn index for later messages', () => {
  const stamped: ChatMessage = { ...message('user', 'second'), metadata: { activeTurnIndex: 7, turnId: 'turn-7' } }
  assert.equal(getActiveTurnIndexFromMessages([message('user', 'first'), stamped]), 7)
  assert.equal(getActiveTurnIndexFromMessages([message('user', 'first'), stamped, message('assistant', 'reply'), message('user', 'third')]), 8)
  assert.equal(getActiveTurnIndexFromMessages([message('user', 'first'), stamped, steeringMessage('steer'), message('user', 'third')]), 8)
})
