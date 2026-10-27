import test from 'node:test'
import assert from 'node:assert/strict'

import { scopeChatRequestArgs } from '../../src/renderer/features/radius-core-surfaces/host-api-dispatch.ts'

// The host stamps each chat request with the conversation the surface is bound
// to (derived from its own URL), so one surface can never read another
// conversation's raw turn stream. These tests pin that scoping rule.

const ownScope = { chatConversationId: 'conversation-own' }

test('subagent history is scoped to the owning chat surface', () => {
  assert.deepEqual(scopeChatRequestArgs('agent.getCodexSubagents', [{ conversationId: 'other', threadId: 'child' }], ownScope),
    [{ conversationId: 'conversation-own', threadId: 'child' }])
  assert.throws(() => scopeChatRequestArgs('agent.getCodexSubagents', [{}], { chatConversationId: null }))
})

test('non-chat paths pass their args through untouched', () => {
  const args = [{ projectPath: '/repo' }]
  assert.equal(scopeChatRequestArgs('projectGit.status', args, ownScope), args)
})

test('hydrateConversation is forced to the surface conversation, ignoring the caller', () => {
  const [scoped] = scopeChatRequestArgs(
    'chat.hydrateConversation',
    [{ conversationId: 'conversation-victim' }],
    ownScope,
  ) as [{ conversationId: string }]
  assert.equal(scoped.conversationId, 'conversation-own')
})

test('activeTurnForConversation keeps the caller session but rebinds the conversation', () => {
  const [scoped] = scopeChatRequestArgs(
    'chat.activeTurnForConversation',
    [{ conversationId: 'conversation-victim', sessionId: 'session-a' }],
    ownScope,
  ) as [{ conversationId: string; sessionId: string }]
  assert.equal(scoped.conversationId, 'conversation-own')
  assert.equal(scoped.sessionId, 'session-a')
})

test('resumeTurn carries the surface conversation alongside the turn cursor', () => {
  const [scoped] = scopeChatRequestArgs(
    'chat.resumeTurn',
    [{ turnId: 'turn-victim-1', afterSeq: 7 }],
    ownScope,
  ) as [{ turnId: string; afterSeq: number; conversationId: string }]
  assert.equal(scoped.turnId, 'turn-victim-1')
  assert.equal(scoped.afterSeq, 7)
  assert.equal(scoped.conversationId, 'conversation-own')
})

test('replyToPlan cannot target a conversation outside the surface', () => {
  const [scoped] = scopeChatRequestArgs(
    'agent.replyToPlan',
    [{ proposalId: 'plan-1', conversationId: 'conversation-other' }],
    ownScope,
  ) as [{ proposalId: string; conversationId: string }]
  assert.deepEqual(scoped, {
    proposalId: 'plan-1',
    conversationId: 'conversation-own',
  })
})

test('replyToPermission is bound to the surface conversation', () => {
  const [scoped] = scopeChatRequestArgs(
    'agent.replyToPermission',
    [{ requestId: 'request-1', permissionId: 'permission-1', conversationId: 'conversation-other' }],
    ownScope,
  ) as [{ requestId: string; permissionId: string; conversationId: string }]
  assert.deepEqual(scoped, {
    requestId: 'request-1',
    permissionId: 'permission-1',
    conversationId: 'conversation-own',
  })
})

test('a conversation-scoped chat path without a bound surface is rejected', () => {
  assert.throws(
    () => scopeChatRequestArgs('chat.resumeTurn', [{ turnId: 't' }], { chatConversationId: null }),
    /requires a bound conversation surface/,
  )
  assert.throws(
    () => scopeChatRequestArgs('chat.hydrateConversation', [{}], undefined),
    /requires a bound conversation surface/,
  )
})


test('async question resolution is forced to its owning surface conversation', () => {
  const [scoped] = scopeChatRequestArgs('agent.resolveQuestion', [{ conversationId: 'other', turnId: 'turn-1', itemId: 'q-1', resolution: 'dismissed' }], ownScope) as [{ conversationId: string; turnId: string; itemId: string }]
  assert.equal(scoped.conversationId, 'conversation-own')
  assert.equal(scoped.turnId, 'turn-1')
  assert.equal(scoped.itemId, 'q-1')
  assert.throws(() => scopeChatRequestArgs('agent.resolveQuestion', [{}], { chatConversationId: null }))
})
