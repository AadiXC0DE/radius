import assert from 'node:assert/strict'
import test from 'node:test'
import type { ChatMessage } from '@inspector/contracts'
import type { BrowserShellChatTurnStartRequest } from '../../src/shared/chat/contracts.ts'
import {
  activeTurnIndexFromStampedMessages,
  countNonSteerUserMessages,
  proposedActiveTurnIndex,
  resolveAssignedActiveTurnIndex,
  resolveReplaceActiveTurnIndex,
  stampTurnOnLatestUserMessage,
} from '../../src/main/lib/chat/chat-turn-index-assignment.ts'

function user(text: string, metadata?: Record<string, unknown>): ChatMessage {
  return { id: `user-${text}`, role: 'user', parts: [{ type: 'text', text }], ...(metadata ? { metadata } : {}) } as ChatMessage
}

test('a proposal above every issued index is kept as-is', () => {
  assert.equal(resolveAssignedActiveTurnIndex({ requested: 3, maxExisting: 2, replaceActive: false }), 3)
  assert.equal(resolveAssignedActiveTurnIndex({ requested: 0, maxExisting: -1, replaceActive: false }), 0)
})

test('a proposal that collides with an agent-initiated turn moves past it', () => {
  // user turns 0..5, background follow-up took 6, renderer proposes 6 again
  assert.equal(resolveAssignedActiveTurnIndex({ requested: 6, maxExisting: 6, replaceActive: false }), 7)
  assert.equal(resolveAssignedActiveTurnIndex({ requested: 4, maxExisting: 9, replaceActive: false }), 10)
})

test('an explicit replacement keeps the index it replaces', () => {
  assert.equal(resolveAssignedActiveTurnIndex({ requested: 6, maxExisting: 6, replaceActive: true }), 6)
})

test('the latest non-steer user message is stamped with the assigned turn', () => {
  const request = {
    requestId: 'req', conversationId: 'conv',
    request: { messages: [user('one'), { ...user('steer'), metadata: { delivery: 'steer' } }, user('two')], activeTurnIndex: 1 },
    context: {},
  } as unknown as BrowserShellChatTurnStartRequest
  const stamped = stampTurnOnLatestUserMessage(request, 'turn-7', 7)
  const messages = stamped.request.messages as ChatMessage[]
  assert.deepEqual(messages[2].metadata, { turnId: 'turn-7', activeTurnIndex: 7 })
  assert.equal(messages[1].metadata?.activeTurnIndex, undefined, 'steer messages are not turn anchors')
  assert.equal(stamped.request.activeTurnIndex, 7)
  assert.notEqual(stamped, request, 'returns a new request object')
  assert.equal(stampTurnOnLatestUserMessage(stamped, 'turn-7', 7), stamped, 'idempotent once stamped')
})

test('stamped indexes anchor the ordinal for later unstamped messages', () => {
  const messages = [user('a'), user('b', { activeTurnIndex: 7 }), user('c')]
  assert.equal(activeTurnIndexFromStampedMessages(messages), 8)
  assert.equal(activeTurnIndexFromStampedMessages([user('a'), user('b')]), 1)
})

test('history messages receive the same stamp as the request messages', () => {
  const history = [user('one'), user('two')]
  const request = {
    requestId: 'req', conversationId: 'conv',
    request: { messages: [user('two')], historyMessages: history, activeTurnIndex: 1 },
    context: {},
  } as unknown as BrowserShellChatTurnStartRequest
  const stamped = stampTurnOnLatestUserMessage(request, 'turn-9', 9)
  const stampedHistory = stamped.request.historyMessages as ChatMessage[]
  assert.deepEqual(stampedHistory[1].metadata, { turnId: 'turn-9', activeTurnIndex: 9 })
  assert.equal(stampedHistory[0].metadata, undefined)
  assert.deepEqual((stamped.request.messages as ChatMessage[])[0].metadata, { turnId: 'turn-9', activeTurnIndex: 9 })
})

test('a retry of a stamped message proposes its stamped index, a fresh message proposes the renderer count', () => {
  const retry = {
    requestId: 'req', conversationId: 'conv',
    request: { messages: [user('one'), user('two', { activeTurnIndex: 7, turnId: 'turn-7' })], activeTurnIndex: 1, restartPolicy: 'replace-active' },
    context: {},
  } as unknown as BrowserShellChatTurnStartRequest
  assert.equal(proposedActiveTurnIndex(retry), 7)
  const fresh = { ...retry, request: { messages: [user('one', { activeTurnIndex: 7 }), user('three')], activeTurnIndex: 8 } } as unknown as BrowserShellChatTurnStartRequest
  assert.equal(proposedActiveTurnIndex(fresh), 8)
})

test('an unstamped replace-active retry of the latest turn resolves to the journal, an edit of an earlier turn keeps its position', () => {
  // user turns 0..4, background turn 5, user turn 6 (unstamped); renderer counts 5 and re-sends all 6 user messages
  assert.equal(resolveReplaceActiveTurnIndex({ stamped: undefined, requested: 5, latestUserTurnIndex: 6, userMessageCount: 6, userTurnCount: 6 }), 6)
  // editing turn 0 of saved turns 0, 1, 2 truncates the list to one message: replace from 0, not 2
  assert.equal(resolveReplaceActiveTurnIndex({ stamped: undefined, requested: 0, latestUserTurnIndex: 2, userMessageCount: 1, userTurnCount: 3 }), 0)
  assert.equal(resolveReplaceActiveTurnIndex({ stamped: 7, requested: 5, latestUserTurnIndex: 6, userMessageCount: 1, userTurnCount: 6 }), 7, 'a stamp wins')
  assert.equal(resolveReplaceActiveTurnIndex({ stamped: undefined, requested: 3, latestUserTurnIndex: null, userMessageCount: 4, userTurnCount: 0 }), 3, 'no journal rows keeps the proposal')
  assert.equal(resolveReplaceActiveTurnIndex({ stamped: undefined, requested: 6, latestUserTurnIndex: 4, userMessageCount: 5, userTurnCount: 5 }), 6, 'a higher proposal is kept')
})

test('compacted requests count full history while excluding steering and assistant messages', () => {
  const historyMessages = [
    user('one'),
    { ...user('reply'), role: 'assistant' },
    user('steer', { delivery: 'steer' }),
    user('two'),
  ]
  const request = {
    request: { messages: [user('two')], historyMessages },
  } as unknown as BrowserShellChatTurnStartRequest

  assert.equal(countNonSteerUserMessages(request), 2)
  assert.equal(countNonSteerUserMessages({ ...request, request: { ...request.request, historyMessages: undefined } }), 1)
  assert.equal(countNonSteerUserMessages({ ...request, request: { ...request.request, historyMessages: [] } }), 0)
})

test('a compacted edit still replaces the earlier turn when its full history is truncated', () => {
  const request = {
    request: { messages: [user('two edited')], historyMessages: [user('one'), user('two edited')] },
  } as unknown as BrowserShellChatTurnStartRequest

  assert.equal(resolveReplaceActiveTurnIndex({
    stamped: undefined,
    requested: 1,
    latestUserTurnIndex: 6,
    userMessageCount: countNonSteerUserMessages(request),
    userTurnCount: 6,
  }), 1)
})
