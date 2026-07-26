import assert from 'node:assert/strict'
import test from 'node:test'

import type { BrowserShellChatTurnStartRequest } from '../../src/shared/chat/contracts.ts'
import {
  PlanContinuationRuntimeGate,
  requestWithPlanContinuationRuntime,
} from '../../src/main/lib/chat/plan-continuation-runtime.ts'

function startRequest(
  provider: BrowserShellChatTurnStartRequest['context']['runtime']['provider'],
  model: string,
  chatMode: BrowserShellChatTurnStartRequest['context']['runtime']['chatMode'],
  userText = '',
): BrowserShellChatTurnStartRequest {
  return {
    requestId: 'request-2',
    conversationId: 'conversation-1',
    sessionId: 'session-1',
    context: {
      identity: {
        browserTabId: 1,
        conversationId: 'conversation-1',
        sessionId: 'session-1',
        scopeId: 'scope-1',
        persistenceRootPath: '/tmp/persist',
      },
      runtime: {
        provider,
        model,
        intelligenceLevel: 'medium',
        speed: 'standard',
        agentExecutionMode: 'project',
        chatMode,
      },
      openBrowserTabs: [],
    },
    request: {
      scopeId: 'scope-1',
      messages: userText
        ? [{ id: 'user-message', role: 'user', parts: [{ type: 'text', text: userText }] }]
        : [],
    },
  }
}

test('accepted Codex plans force a stale next-turn Plan request into Agent mode', () => {
  const request = startRequest('codex-bridge', 'codex-bridge/gpt-5.5', 'plan')
  const continued = requestWithPlanContinuationRuntime(request, {
    provider: 'codex-bridge',
    chatMode: 'agent',
  })

  assert.notEqual(continued, request)
  assert.equal(continued.context.runtime.chatMode, 'agent')
  assert.equal(request.context.runtime.chatMode, 'plan')
})

test('a plan continuation never changes a turn after the user switches harnesses', () => {
  const request = startRequest('claude-code', 'claude-code/opus', 'plan')
  const continued = requestWithPlanContinuationRuntime(request, {
    provider: 'codex-bridge',
    chatMode: 'agent',
  })

  assert.equal(continued, request)
})

test('a recorded plan continuation is scoped to its conversation and consumed once', () => {
  const gate = new PlanContinuationRuntimeGate()
  gate.record('conversation-1', {
    provider: 'codex-bridge',
    chatMode: 'agent',
    expectedUserText: 'Implement the approved plan.',
  })

  const otherConversation = {
    ...startRequest('codex-bridge', 'codex-bridge/gpt-5.5', 'plan'),
    conversationId: 'conversation-2',
  }
  assert.equal(gate.consume(otherConversation).request.context.runtime.chatMode, 'plan')

  const intervening = gate.consume(startRequest(
    'codex-bridge',
    'codex-bridge/gpt-5.5',
    'plan',
    'One more question before implementation.',
  ))
  assert.equal(intervening.request.context.runtime.chatMode, 'plan')
  assert.equal(intervening.continuation, undefined)

  const first = gate.consume(startRequest(
    'codex-bridge',
    'codex-bridge/gpt-5.5',
    'plan',
    'Implement the approved plan.',
  ))
  assert.equal(first.request.context.runtime.chatMode, 'agent')
  assert.equal(first.continuation?.chatMode, 'agent')

  const second = gate.consume(startRequest(
    'codex-bridge',
    'codex-bridge/gpt-5.5',
    'plan',
    'Implement the approved plan.',
  ))
  assert.equal(second.request.context.runtime.chatMode, 'plan')
  assert.equal(second.continuation, undefined)
})
